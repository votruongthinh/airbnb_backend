import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Content, GoogleGenAI } from '@google/genai';
import {
  GEMINI_MODEL,
  MOCK_PAYMENT_EXPIRE_MINUTES,
} from 'src/common/constant/app.constant';
import {
  buildActiveBookingHoldWhere,
  calculatePeakOccupiedRooms,
} from 'src/common/helpers/booking-query';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { BookingsService } from '../bookings/bookings.service';
import { FavoriteService } from '../favorite/favorite.service';
import { RoomService } from '../room/room.service';
import { VipService } from '../vip/vip.service';
import { VouchersService } from '../vouchers/vouchers.service';
import { ChatDto } from './dto/chat.dto';
import {
  findByUnaccented,
  ambiguousRoomsReply,
  classifyByRules,
  GeminiTimeoutError,
  withTimeout,
  freeNightsReply,
  compareReply,
  DATE_ONLY,
  formatDate,
  formatPrice,
  isOwnKey,
  shouldTryFallback,
  MONTH_ONLY,
  myBookingsReply,
  myFavoritesReply,
  myRefundsReply,
  myVipReply,
  myVouchersReply,
  nextDay,
  nightsBetween,
  normalizeMessage,
  parseJsonObject,
  ratingStats,
  SearchQuery,
  PRIORITY,
  addAttributeFilters,
  RecentRoom,
  recentRoomsContext,
  relaxedReply,
  ReplyOptions,
  RoomItem,
  roomDetailLines,
  roomsReply,
  roomTitle,
  SoftFilter,
  todayInVietnam,
  toPositiveInt,
  toRecentRoom,
  toText,
  toTextList,
  toUnaccented,
  toVietnamDate,
  wrapUserMessage,
} from './ai-chat.format';
import {
  ACTION_REPLY,
  ASK_COMPARE_ROOMS,
  ASK_DATE,
  ASK_PERSONAL_TOPIC,
  ASK_ROOM_NAME,
  ASK_ROOM_OR_PLACE,
  ASK_SEARCH_CRITERIA,
  ASK_STAY_DATES,
  BOOKING_STATUS_LABELS,
  BUSY_MESSAGE,
  CHILD_NOTE,
  ESTIMATE_NOTE,
  FOOTER,
  GREETING_REPLY,
  INTENT_SCHEMA,
  OUT_OF_SCOPE_REPLY,
  PERSONAL_ERROR,
  PERSONAL_TOPICS,
  POLICY_FALLBACK,
  POLICY_REPLIES,
  SYSTEM_INSTRUCTION,
} from './ai-chat.prompt';

export const GEMINI_CLIENT = 'GEMINI_CLIENT';
export type GeminiClient = Pick<GoogleGenAI, 'models'>;

// Mỗi lần gọi Gemini tối đa 12 giây: 2 lần (chính + dự phòng) vẫn dưới timeout 30 giây của app Flutter.
export const GEMINI_TIMEOUT_MS = 12_000;
const SEARCH_PAGE_SIZE = 5;
// Lấy rộng hơn khi gợi ý gần đúng để sắp xếp theo độ gần với yêu cầu rồi mới cắt còn 5.
const RELAXED_PAGE_SIZE = 20;
const MAX_PLACES = 3;
const MAX_COMPARE = 3;
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 10 * 60 * 1000;

type Data = Record<string, unknown>;
type ChatReply = { reply: string; rooms: RoomItem[] };
type SearchTarget = { roomName?: string; place?: string };
type Stay = { checkIn?: string; checkOut?: string; nights?: number };
type RoomLookup =
  | { status: 'found'; room: RoomItem }
  | { status: 'missing' }
  | { status: 'ambiguous'; candidates: RoomItem[] };

const textReply = (reply: string): ChatReply => ({ reply, rooms: [] });

@Injectable()
export class AiChatService {
  private readonly logger = new Logger(AiChatService.name);
  // shortcut: lưu trong RAM, reset khi restart và chỉ đúng với 1 instance; chuyển sang @nestjs/throttler hoặc Redis khi scale.
  private readonly requestLog = new Map<number, number[]>();
  // shortcut: phòng vừa hiển thị cho từng user, lưu RAM như requestLog. Server tự lưu, không tin danh sách do app gửi lên.
  private readonly recentRooms = new Map<number, RecentRoom[]>();

  constructor(
    @Inject(GEMINI_CLIENT) private readonly ai: GeminiClient | null,
    private readonly roomService: RoomService,
    private readonly prisma: PrismaService,
    private readonly bookingsService: BookingsService,
    private readonly vipService: VipService,
    private readonly vouchersService: VouchersService,
    private readonly favoriteService: FavoriteService,
  ) {}

  async chat(userId: number, dto: ChatDto): Promise<ChatReply> {
    const lastMessage = dto.messages[dto.messages.length - 1];
    if (lastMessage?.role !== 'user') {
      throw new BadRequestException('Tin nhắn cuối phải là của người dùng.');
    }
    this.checkRateLimit(userId);

    // Chỉ gửi tin của user: tin "model" do client gửi lên có thể bị giả mạo.
    const texts = dto.messages
      .filter((message) => message.role === 'user')
      .map((message) => normalizeMessage(message.text));
    if (!texts[texts.length - 1]) return textReply(ASK_SEARCH_CRITERIA);

    // Cuộc trò chuyện mới (1 tin) thì quên danh sách phòng của cuộc trước.
    if (texts.length === 1) this.recentRooms.delete(userId);
    const recent = this.recentRooms.get(userId) ?? [];

    // Gemini (hoặc luật) chỉ trích JSON; mọi câu trả lời do server ghép từ mẫu cố định và dữ liệu DB.
    const result = await this.answer(
      userId,
      await this.understand(texts, recent),
      recent,
    );
    if (result.rooms.length) {
      this.recentRooms.set(userId, result.rooms.map(toRecentRoom));
    }
    return result;
  }

  // Câu đơn giản khớp luật chắc chắn thì trả lời luôn (nhanh, đỡ quota); còn lại hỏi Gemini;
  // Gemini lỗi hoặc thiếu key thì thử luật rộng hơn trước khi báo "đang bận".
  private async understand(texts: string[], recent: RecentRoom[]) {
    const last = texts[texts.length - 1];
    const ruled = classifyByRules(last, 'strict');
    if (ruled) {
      this.logger.debug(`Trả lời bằng luật: ${String(ruled.intent)}`);
      return ruled;
    }

    try {
      if (!this.ai) throw new ServiceUnavailableException(BUSY_MESSAGE);
      const contents: Content[] = texts.filter(Boolean).map((text) => ({
        role: 'user',
        parts: [{ text: wrapUserMessage(text) }],
      }));
      if (recent.length) {
        contents.splice(contents.length - 1, 0, {
          role: 'model',
          parts: [{ text: recentRoomsContext(recent) }],
        });
      }
      // Gemini không biết ngày hiện tại; thiếu dòng này thì "hôm nay", "ngày mai" không đổi được sang ngày.
      const instruction = `${SYSTEM_INSTRUCTION}\n- Hôm nay là ${todayInVietnam()} (giờ Việt Nam).`;
      return parseJsonObject(
        (await this.generateJson(contents, instruction, INTENT_SCHEMA)).text,
      );
    } catch (error) {
      const fallback =
        error instanceof ServiceUnavailableException
          ? classifyByRules(last, 'loose')
          : null;
      if (!fallback) throw error;
      this.logger.warn(
        `Gemini không khả dụng, trả lời bằng luật dự phòng: ${String(fallback.intent)}`,
      );
      return fallback;
    }
  }

  // Gọi Gemini có timeout, model dự phòng, không log nội dung.
  private async generateJson(
    contents: Content[],
    systemInstruction: string,
    responseJsonSchema: Record<string, unknown>,
  ) {
    if (!this.ai) throw new ServiceUnavailableException(BUSY_MESSAGE);
    const fallback = (process.env.GEMINI_FALLBACK_MODEL ?? '').trim();
    const models =
      fallback && fallback !== GEMINI_MODEL
        ? [GEMINI_MODEL, fallback]
        : [GEMINI_MODEL];

    for (const [index, model] of models.entries()) {
      try {
        const response = await withTimeout(
          (abortSignal) =>
            this.ai!.models.generateContent({
              model,
              contents,
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseJsonSchema,
                abortSignal,
              },
            }),
          GEMINI_TIMEOUT_MS,
        );
        this.logger.log(`Gemini model used: ${model}`);
        return response;
      } catch (error) {
        // Không log nội dung chat, chỉ log model và mã lỗi để chẩn đoán.
        const status =
          error instanceof GeminiTimeoutError
            ? 'timeout'
            : ((error as { status?: number })?.status ?? 'unknown');
        const nextModel = models[index + 1];
        if (nextModel && shouldTryFallback(error)) {
          this.logger.warn(
            `Gemini model ${model} lỗi ${status} (hết quota, quá tải hoặc quá thời gian), chuyển sang ${nextModel}`,
          );
          continue;
        }
        this.logger.warn(
          `Gemini request failed (model: ${model}, status: ${status})`,
        );
        throw new ServiceUnavailableException(BUSY_MESSAGE);
      }
    }
    throw new ServiceUnavailableException(BUSY_MESSAGE);
  }

  // Dữ liệu do Gemini sinh ra: chỉ nhận đúng kiểu, bỏ qua trường lạ.
  private async answer(
    userId: number,
    data: Data,
    recent: RecentRoom[],
  ): Promise<ChatReply> {
    try {
      switch (data.intent) {
        case 'chao_hoi':
          return textReply(GREETING_REPLY);
        case 'hanh_dong':
          return textReply(ACTION_REPLY);
        case 'chinh_sach':
          return textReply(
            isOwnKey(POLICY_REPLIES, data.chu_de)
              ? POLICY_REPLIES[data.chu_de]
              : POLICY_FALLBACK,
          );
        case 'du_lieu_ca_nhan':
          return textReply(await this.personal(userId, data));
        case 'chi_tiet_phong':
          return await this.roomDetail(data, recent);
        case 'so_sanh_phong':
          return await this.compare(data, recent);
        case 'lich_trong':
          return await this.freeNights(data, recent);
        case 'tim_phong':
        case 'kiem_tra_phong_trong':
          return await this.searchPlaces(data, recent);
        default:
          return textReply(OUT_OF_SCOPE_REPLY);
      }
    } catch (error) {
      // Lỗi kiểm tra điều kiện tìm (ngày sai...) là thông báo tiếng Việt của chính server.
      if (error instanceof BadRequestException) {
        return textReply(`${error.message}. Bạn kiểm tra lại giúp mình nhé.`);
      }
      throw error;
    }
  }

  // Lỗi nghiệp vụ từ service khác (ví dụ 404 người dùng không tồn tại) thành câu trả lời trong chat; lỗi hệ thống vẫn ném lên.
  private async personal(userId: number, data: Data) {
    try {
      return await this.personalData(userId, data);
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      this.logger.warn(
        `Không lấy được dữ liệu cá nhân (status: ${error.getStatus()})`,
      );
      return PERSONAL_ERROR;
    }
  }

  // Chỉ đọc dữ liệu của chính người đang hỏi: userId lấy từ JWT, Gemini không chọn được user khác.
  private async personalData(userId: number, data: Data) {
    const topic = PERSONAL_TOPICS.find((item) => item === data.loai_du_lieu);
    switch (topic) {
      case 'don_dat_phong': {
        const status = isOwnKey(BOOKING_STATUS_LABELS, data.trang_thai_don)
          ? data.trang_thai_don
          : undefined;
        const result = await this.bookingsService.getMyBookings(userId, {
          page: 1,
          pageSize: SEARCH_PAGE_SIZE,
          ...(status ? { trang_thai: status } : {}),
        });
        return myBookingsReply(result.items, result.totalItem);
      }
      case 'hoan_tien': {
        // Hoàn tiền phát sinh khi hủy đơn đã thanh toán.
        const result = await this.bookingsService.getMyBookings(userId, {
          page: 1,
          pageSize: 20,
          trang_thai: 'cancelled',
        });
        return myRefundsReply(result.items);
      }
      case 'voucher': {
        const result = await this.vouchersService.getMyVoucherWallet(
          userId,
          'AVAILABLE',
        );
        return myVouchersReply(result.items);
      }
      case 'hang_vip': {
        const result = await this.vipService.getMyVipStatus(userId);
        return myVipReply(result.item);
      }
      case 'yeu_thich': {
        const favorites = await this.favoriteService.findAllFavorite(userId);
        return myFavoritesReply(favorites);
      }
      default:
        return ASK_PERSONAL_TOPIC;
    }
  }

  // Ưu tiên phòng trùng tên (không dấu); chỉ 1 phòng khớp thì dùng phòng đó; nhiều phòng khớp mà không trùng hẳn thì không tự chọn.
  private async findRoomByName(name: string): Promise<RoomLookup> {
    const { items } = await this.findRooms({
      page: 1,
      pageSize: SEARCH_PAGE_SIZE,
      ten_phong: name,
    });
    const key = toUnaccented(name);
    const exact = items.find((item) => toUnaccented(roomTitle(item)) === key);
    if (exact) return { status: 'found', room: exact };
    if (items.length === 1) return { status: 'found', room: items[0] };
    if (!items.length) return { status: 'missing' };
    return { status: 'ambiguous', candidates: items };
  }

  // Câu trả lời khi không xác định được đúng 1 phòng; danh sách ứng viên thành thẻ phòng để chọn "phòng thứ N".
  private lookupReply(name: string, lookup: RoomLookup): ChatReply {
    return lookup.status === 'ambiguous'
      ? {
          reply: ambiguousRoomsReply(name, lookup.candidates),
          rooms: lookup.candidates,
        }
      : textReply(notFoundRoom(name));
  }

  private async roomDetail(data: Data, recent: RecentRoom[]) {
    const roomName = referencedRoomName(data, recent);
    if (!roomName) return textReply(ASK_ROOM_NAME);
    const stay = readStay(data);
    if (typeof stay === 'string') return textReply(stay);

    const lookup = await this.findRoomByName(roomName);
    if (lookup.status !== 'found') return this.lookupReply(roomName, lookup);
    const room = lookup.room;

    const lines = roomDetailLines(room);
    const isHotel = Boolean(
      (room.LoaiHinhKinhDoanh as { ho_tro_loai_phong?: boolean } | undefined)
        ?.ho_tro_loai_phong,
    );
    const activeRoomTypes = Array.isArray(room.LoaiPhong)
      ? (room.LoaiPhong as Array<{
          id: number;
          ten_loai_phong: string;
          gia_tien: unknown;
          so_khach_toi_da: number;
          so_luong_phong: number;
        }>)
      : [];

    if (isHotel && activeRoomTypes.length > 0) {
      const summary = activeRoomTypes
        .slice(0, 5)
        .map(
          (rt) =>
            `${rt.ten_loai_phong} (${formatPrice(Number(rt.gia_tien))}/đêm, tối đa ${rt.so_khach_toi_da} khách)`,
        )
        .join('; ');
      lines.push(`• Các hạng phòng: ${summary}.`);
    }

    if (stay.checkIn && stay.checkOut) {
      const range = `nhận phòng ${formatDate(stay.checkIn)}, trả phòng ${formatDate(stay.checkOut)}`;
      if (isHotel) {
        const availability = await this.roomService.getRoomAvailability(
          Number(room.id),
          { checkIn: stay.checkIn, checkOut: stay.checkOut },
        );
        const openTypes = (availability.roomTypesAvailability ?? []).filter(
          (rt) => rt.remaining_rooms > 0,
        );
        if (openTypes.length > 0) {
          const openText = openTypes
            .slice(0, 4)
            .map(
              (rt) =>
                `${rt.ten_loai_phong} (còn ${rt.remaining_rooms} phòng, ${formatPrice(rt.gia_tien)}/đêm)`,
            )
            .join('; ');
          lines.push(`• Còn phòng (${range}): ${openText}.`);
          if (stay.nights) {
            const minPrice = Math.min(...openTypes.map((rt) => rt.gia_tien));
            lines.push(
              `• Tạm tính ${stay.nights} đêm từ: ${formatPrice(minPrice * stay.nights)} (1 phòng). ${ESTIMATE_NOTE}`,
            );
          }
        } else {
          lines.push(`• Tất cả hạng phòng đã kín lịch (${range}).`);
        }
      } else {
        const available = await this.findRooms({
          page: 1,
          pageSize: RELAXED_PAGE_SIZE,
          ten_phong: roomName,
          checkIn: stay.checkIn,
          checkOut: stay.checkOut,
        });
        const free = available.items.some((item) => item.id === room.id);
        lines.push(
          free ? `• Còn trống (${range}).` : `• Đã kín lịch (${range}).`,
        );
        if (stay.nights) {
          lines.push(
            `• Tạm tính ${stay.nights} đêm: ${formatPrice(Number(room.gia_tien) * stay.nights)}. ${ESTIMATE_NOTE}`,
          );
        }
      }
    }
    return {
      reply: [`Thông tin phòng "${roomTitle(room)}":`, ...lines, FOOTER].join(
        '\n',
      ),
      rooms: [room],
    };
  }

  private async compare(data: Data, recent: RecentRoom[]) {
    const fromList = (Array.isArray(data.cac_phong_so) ? data.cac_phong_so : [])
      .map((index) => recent[(toPositiveInt(index) ?? 0) - 1]?.ten_phong)
      .filter((name): name is string => Boolean(name));
    const names = [
      ...fromList,
      ...toTextList(data.cac_phong, MAX_COMPARE),
      referencedRoomName(data, recent),
    ].filter((name): name is string => Boolean(name));
    const unique = names
      .filter(
        (name, index) =>
          names.findIndex(
            (other) => toUnaccented(other) === toUnaccented(name),
          ) === index,
      )
      .slice(0, MAX_COMPARE);
    if (unique.length < 2) return textReply(ASK_COMPARE_ROOMS);

    const lookups = await Promise.all(
      unique.map((name) => this.findRoomByName(name)),
    );
    const missing = unique.filter(
      (_, index) => lookups[index].status === 'missing',
    );
    if (missing.length) {
      return textReply(
        `Không tìm thấy phòng: ${missing.map((name) => `"${name}"`).join(', ')}. Bạn kiểm tra lại tên phòng nhé.`,
      );
    }
    const ambiguousIndex = lookups.findIndex(
      (lookup) => lookup.status === 'ambiguous',
    );
    if (ambiguousIndex >= 0) {
      return this.lookupReply(unique[ambiguousIndex], lookups[ambiguousIndex]);
    }
    const found = lookups.map((lookup) =>
      lookup.status === 'found' ? lookup.room : {},
    );
    if (new Set(found.map((room) => Number(room.id))).size < found.length) {
      return textReply(ASK_COMPARE_ROOMS);
    }
    return { reply: compareReply(found), rooms: found };
  }

  // Tính các đêm còn trống trong tháng từ đơn đặt phòng đang hiệu lực (cùng điều kiện với bộ lọc phòng trống).
  private async freeNights(data: Data, recent: RecentRoom[]) {
    const roomName = referencedRoomName(data, recent);
    if (!roomName) return textReply(ASK_ROOM_NAME);

    const today = todayInVietnam();
    const monthText = toText(data.thang);
    const dateText = toText(data.ngay_nhan);
    const month =
      monthText && MONTH_ONLY.test(monthText)
        ? monthText
        : dateText && DATE_ONLY.test(dateText)
          ? dateText.slice(0, 7)
          : today.slice(0, 7);
    const monthStart = `${month}-01`;
    const [year, monthNumber] = month.split('-').map(Number);
    const monthEnd = new Date(Date.UTC(year, monthNumber, 1))
      .toISOString()
      .slice(0, 10);
    if (monthEnd <= today) {
      return textReply(
        `Tháng ${formatDate(month)} đã qua. Bạn chọn tháng này hoặc các tháng sau nhé.`,
      );
    }
    const start = monthStart < today ? today : monthStart;

    const lookup = await this.findRoomByName(roomName);
    if (lookup.status !== 'found') return this.lookupReply(roomName, lookup);
    const room = lookup.room;

    const isHotel = Boolean(
      (room.LoaiHinhKinhDoanh as { ho_tro_loai_phong?: boolean } | undefined)
        ?.ho_tro_loai_phong,
    );
    const activeTypes = isHotel
      ? await this.prisma.loaiPhong.findMany({
          where: {
            ma_phong: Number(room.id),
            isDeleted: false,
            trang_thai: 'ACTIVE',
          },
          select: { id: true, so_luong_phong: true },
        })
      : [];

    const nights: string[] = [];
    for (let day = start; day < monthEnd; day = nextDay(day)) nights.push(day);

    const bookingWhere = {
      ma_phong: Number(room.id),
      isDeleted: false,
      AND: [
        buildActiveBookingHoldWhere(new Date(), MOCK_PAYMENT_EXPIRE_MINUTES),
        { ngay_den: { lt: new Date(`${monthEnd}T12:00:00+07:00`) } },
        { ngay_di: { gt: new Date(`${start}T14:00:00+07:00`) } },
      ],
    };

    const booked = new Set<string>();
    if (isHotel) {
      const hotelBookings = await this.prisma.datPhong.findMany({
        where: bookingWhere,
        select: {
          ngay_den: true,
          ngay_di: true,
          loai_phong_id: true,
          so_luong_phong_dat: true,
        },
      });
      if (activeTypes.length === 0) {
        nights.forEach((day) => booked.add(day));
      } else {
        for (const day of nights) {
          const nightStart = new Date(`${day}T14:00:00+07:00`);
          const nightEnd = new Date(`${nextDay(day)}T12:00:00+07:00`);
          const anyTypeOpen = activeTypes.some((rt) => {
            const typeHolds = hotelBookings.filter(
              (b) => b.loai_phong_id === rt.id,
            );
            const occupied = calculatePeakOccupiedRooms(
              typeHolds,
              nightStart,
              nightEnd,
            );
            return occupied < rt.so_luong_phong;
          });
          if (!anyTypeOpen) {
            booked.add(day);
          }
        }
      }
    } else {
      const bookings = await this.prisma.datPhong.findMany({
        where: bookingWhere,
        select: {
          ngay_den: true,
          ngay_di: true,
        },
      });
      for (const booking of bookings) {
        const end = toVietnamDate(booking.ngay_di);
        for (
          let day = toVietnamDate(booking.ngay_den);
          day < end;
          day = nextDay(day)
        ) {
          booked.add(day);
        }
      }
    }

    return {
      reply: freeNightsReply(
        room,
        month,
        nights.filter((day) => !booked.has(day)),
        nights.filter((day) => booked.has(day)),
        start !== monthStart,
      ),
      rooms: [room],
    };
  }

  // Hỏi nhiều địa điểm: tìm riêng từng nơi rồi ghép kết quả.
  private async searchPlaces(data: Data, recent: RecentRoom[]) {
    const places = [
      toText(data.dia_diem),
      ...toTextList(data.dia_diem_khac, MAX_PLACES),
    ]
      .filter((place): place is string => Boolean(place))
      .filter(
        (place, index, all) =>
          all.findIndex(
            (other) => toUnaccented(other) === toUnaccented(place),
          ) === index,
      )
      .slice(0, MAX_PLACES);
    if (places.length < 2 || referencedRoomName(data, recent)) {
      return this.search(data, recent);
    }
    const parts: ChatReply[] = [];
    for (const place of places) {
      parts.push(
        await this.search(
          { ...data, dia_diem: place, dia_diem_khac: [] },
          recent,
        ),
      );
    }
    return {
      reply: [...new Set(parts.map((part) => part.reply))].join('\n\n'),
      rooms: parts.flatMap((part) => part.rooms).slice(0, 10),
    };
  }

  private async search(data: Data, recent: RecentRoom[]): Promise<ChatReply> {
    const checkAvailability = data.intent === 'kiem_tra_phong_trong';
    const query: SearchQuery = { page: 1, pageSize: SEARCH_PAGE_SIZE };
    const criteria: string[] = [];
    const softFilters: SoftFilter<SearchQuery>[] = [];
    const target: SearchTarget = {};
    const notes: string[] = [];
    const addSoft = (filter: SoftFilter<SearchQuery>) => {
      softFilters.push(filter);
      criteria.push(filter.label);
    };

    const stay = readStay(data);
    if (typeof stay === 'string') return textReply(stay);

    const roomName = referencedRoomName(data, recent);
    const place = toText(data.dia_diem);
    const landmark = toText(data.dia_danh);
    if (roomName) {
      query.ten_phong = roomName;
      target.roomName = roomName;
      criteria.push(`"${roomName}"`);
    } else if (place || landmark) {
      const locations = await this.prisma.viTri.findMany({
        where: { isDeleted: false },
        select: { ten_vi_tri: true, tinh_thanh: true },
      });
      const names = [
        ...new Set(locations.flatMap((l) => [l.ten_vi_tri, l.tinh_thanh])),
      ];
      const available = [...new Set(locations.map((l) => l.ten_vi_tri))]
        .slice(0, 10)
        .join(', ');
      const match = findByUnaccented(names, place ?? landmark!);
      if (!match) {
        return textReply(
          place
            ? `Stayly hiện chưa có chỗ ở tại "${place}". Các địa điểm đang có: ${available}.`
            : `Mình chưa xác định được vị trí "${landmark}". Bạn cho mình biết tỉnh hoặc thành phố (ví dụ: ${available}) nhé.`,
        );
      }
      // ten_phong tìm theo cả tên phòng, ten_vi_tri và tinh_thanh.
      query.ten_phong = match;
      target.place = match;
      criteria.push(match);
      // DB chưa có tọa độ địa danh nên không lọc được theo khoảng cách; nói rõ thay vì giả vờ đã lọc.
      if (landmark && toUnaccented(landmark) !== toUnaccented(match)) {
        notes.push(
          `Lưu ý: mình chưa lọc được theo khoảng cách tới "${landmark}", đây là các phòng ở ${match}.`,
        );
      }
    }

    const typeText = toText(data.loai_hinh);
    if (typeText) {
      const types = await this.prisma.loaiHinhKinhDoanh.findMany({
        where: { isDeleted: false },
        select: { id: true, ten_loai: true },
      });
      const match = findByUnaccented(
        types.map((t) => t.ten_loai),
        typeText,
      );
      const type = types.find((t) => t.ten_loai === match);
      if (!type) {
        return textReply(
          `Stayly hiện chưa có loại hình "${typeText}". Các loại hình đang có: ${types.map((t) => t.ten_loai).join(', ')}.`,
        );
      }
      query.loai_hinh_id = type.id;
      addSoft({
        label: type.ten_loai,
        priority: PRIORITY.type,
        remove: (q) => delete q.loai_hinh_id,
        actual: (room) =>
          (room.LoaiHinhKinhDoanh as { ten_loai?: string } | undefined)
            ?.ten_loai,
      });
    }

    const { children, needsDates } = addAttributeFilters(
      data,
      stay.nights,
      query,
      addSoft,
      criteria,
    );
    if (needsDates) return textReply(ASK_STAY_DATES);

    if (checkAvailability && !query.ten_phong && !query.loai_hinh_id) {
      return textReply(ASK_ROOM_OR_PLACE);
    }
    if (checkAvailability && !stay.checkIn) return textReply(ASK_DATE);
    if (!criteria.length && !stay.checkIn) {
      return textReply(ASK_SEARCH_CRITERIA);
    }

    if (stay.checkIn && stay.checkOut) {
      query.checkIn = stay.checkIn;
      query.checkOut = stay.checkOut;
      criteria.push(
        `nhận phòng ${formatDate(stay.checkIn)}, trả phòng ${formatDate(stay.checkOut)}`,
      );
    }

    const dropOrder = [...softFilters].sort((a, b) => a.priority - b.priority);
    const reply = await this.searchRooms(query, criteria, dropOrder, target, {
      hasDates: Boolean(query.checkIn),
      nights: stay.nights,
    });
    if (children && reply.rooms.length) notes.push(CHILD_NOTE);
    if (notes.length) reply.reply += `\n${notes.join('\n')}`;
    return reply;
  }

  private async searchRooms(
    query: SearchQuery,
    criteria: string[],
    softFilters: SoftFilter<SearchQuery>[],
    target: SearchTarget,
    options: ReplyOptions,
  ): Promise<ChatReply> {
    const withCriteria = (body: string, rooms: RoomItem[] = []) => ({
      reply: `Mình tìm theo: ${criteria.join(', ')}.\n${body}`,
      rooms,
    });

    const exact = await this.findRooms(query);
    if (exact.items.length) {
      return withCriteria(
        roomsReply(exact.items, exact.totalItem, options),
        exact.items,
      );
    }

    // Không có phòng khớp đủ: nới từng điều kiện phụ, rồi nới tất cả, để gợi ý phòng gần nhất.
    const attempts = softFilters.map((filter) => [filter]);
    if (softFilters.length > 1) attempts.push(softFilters);
    for (const dropped of attempts) {
      const relaxed = { ...query, pageSize: RELAXED_PAGE_SIZE };
      dropped.forEach((filter) => filter.remove(relaxed));
      const { items } = await this.findRooms(relaxed);
      if (!items.length) continue;

      const distance = dropped.length === 1 ? dropped[0].distance : undefined;
      const rooms = (
        distance ? [...items].sort((a, b) => distance(a) - distance(b)) : items
      ).slice(0, SEARCH_PAGE_SIZE);
      return withCriteria(relaxedReply(rooms, dropped, options), rooms);
    }

    if (options.hasDates) {
      // Phòng có tồn tại nhưng không còn trống thì nói "kín lịch", không nói "không có phòng".
      const core = await this.findRooms({
        page: 1,
        pageSize: SEARCH_PAGE_SIZE,
        ten_phong: query.ten_phong,
      });
      if (core.items.length) {
        return target.roomName
          ? withCriteria(
              `Phòng "${target.roomName}" đã kín lịch trong khoảng ngày này. Bạn thử chọn ngày khác nhé.`,
              core.items,
            )
          : withCriteria(
              `Các phòng ${target.place ? `ở ${target.place}` : 'trên Stayly'} đều đã kín lịch trong khoảng ngày này. Bạn thử chọn ngày khác nhé.`,
            );
      }
    }

    return withCriteria(
      target.roomName
        ? notFoundRoom(target.roomName)
        : target.place
          ? `Hiện Stayly chưa có phòng nào ở ${target.place}. Bạn thử địa điểm khác nhé.`
          : 'Hiện Stayly chưa có phòng phù hợp. Bạn thử đổi điều kiện tìm kiếm nhé.',
    );
  }

  private async findRooms({ minRating, ...query }: SearchQuery) {
    // Chỉ log bộ lọc tìm kiếm (không log nội dung chat) để chẩn đoán Gemini trích sai.
    this.logger.debug(
      `search_rooms query: ${JSON.stringify({ ...query, minRating })}`,
    );
    if (!minRating) {
      const result = await this.roomService.findAllRooms(query);
      return {
        items: (result.items ?? []) as RoomItem[],
        totalItem: result.totalItem,
      };
    }
    // shortcut: backend chưa có bộ lọc sao nên lấy toàn bộ phòng khớp điều kiện rồi lọc; dữ liệu lớn thì cần lọc trong truy vấn.
    const result = await this.roomService.findAllRooms({
      ...query,
      page: undefined,
      pageSize: undefined,
      sort: query.sort ?? 'rating_desc',
    });
    const matched = ((result.items ?? []) as RoomItem[]).filter(
      (room) => (ratingStats(room).average ?? 0) >= minRating,
    );
    return {
      items: matched.slice(0, query.pageSize ?? SEARCH_PAGE_SIZE),
      totalItem: matched.length,
    };
  }

  private checkRateLimit(userId: number) {
    const now = Date.now();
    const recent = (this.requestLog.get(userId) ?? []).filter(
      (time) => now - time < RATE_WINDOW_MS,
    );
    if (recent.length >= RATE_LIMIT) {
      throw new HttpException(
        'Bạn đã hỏi quá nhiều trong thời gian ngắn, vui lòng thử lại sau ít phút.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.requestLog.set(userId, recent);
  }
}

const notFoundRoom = (name: string) =>
  `Không tìm thấy phòng "${name}" trên Stayly. Bạn kiểm tra lại tên phòng nhé.`;

function referencedRoomName(data: Data, recent: RecentRoom[]) {
  const referenced = recent[(toPositiveInt(data.phong_so) ?? 0) - 1];
  return referenced?.ten_phong ?? toText(data.ten_phong);
}

// Trả về chuỗi lỗi để báo người dùng, hoặc thông tin lưu trú đã chuẩn hóa.
function readStay(data: Data): Stay | string {
  const checkIn = toText(data.ngay_nhan);
  if (!checkIn) return {};
  const today = todayInVietnam();
  if (DATE_ONLY.test(checkIn) && checkIn < today) {
    return `Ngày nhận phòng ${formatDate(checkIn)} đã qua. Bạn chọn từ hôm nay (${formatDate(today)}) trở đi nhé.`;
  }
  // buildRoomWhere cần đủ hai ngày; hỏi một ngày ("hôm nay") thì hiểu là ở một đêm.
  const checkOut = toText(data.ngay_tra) ?? nextDay(checkIn);
  return { checkIn, checkOut, nights: nightsBetween(checkIn, checkOut) };
}
