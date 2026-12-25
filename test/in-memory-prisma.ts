type RecordMap = Record<string, any>;

const matchesValue = (actual: any, condition: any): boolean => {
  if (condition === undefined) return true;
  // Field vắng mặt trong bản ghi giả = NULL ở MySQL thật.
  if (condition === null) return actual === null || actual === undefined;
  if (
    condition === null ||
    typeof condition !== 'object' ||
    condition instanceof Date
  ) {
    if (actual instanceof Date && condition instanceof Date) {
      return actual.getTime() === condition.getTime();
    }
    return actual === condition;
  }

  if ('not' in condition) {
    return !matchesValue(actual, condition.not);
  }
  if ('in' in condition && Array.isArray(condition.in)) {
    return condition.in.includes(actual);
  }
  if ('contains' in condition) {
    return String(actual ?? '')
      .toLowerCase()
      .includes(String(condition.contains ?? '').toLowerCase());
  }
  if ('gt' in condition) {
    if (actual == null) return false;
    const a = actual instanceof Date ? actual.getTime() : Number(actual);
    const b =
      condition.gt instanceof Date
        ? condition.gt.getTime()
        : Number(condition.gt);
    if (!(a > b)) return false;
  }
  if ('gte' in condition) {
    if (actual == null) return false;
    const a = actual instanceof Date ? actual.getTime() : Number(actual);
    const b =
      condition.gte instanceof Date
        ? condition.gte.getTime()
        : Number(condition.gte);
    if (!(a >= b)) return false;
  }
  if ('lt' in condition) {
    if (actual == null) return false;
    const a = actual instanceof Date ? actual.getTime() : Number(actual);
    const b =
      condition.lt instanceof Date
        ? condition.lt.getTime()
        : Number(condition.lt);
    if (!(a < b)) return false;
  }
  if ('lte' in condition) {
    if (actual == null) return false;
    const a = actual instanceof Date ? actual.getTime() : Number(actual);
    const b =
      condition.lte instanceof Date
        ? condition.lte.getTime()
        : Number(condition.lte);
    if (!(a <= b)) return false;
  }
  return true;
};

const pickFields = (
  row: any,
  select?: RecordMap,
  include?: RecordMap,
  resolveRel?: (r: any, key: string, spec: any) => any,
) => {
  if (!row) return row;
  if (select) {
    const out: RecordMap = {};
    for (const [key, spec] of Object.entries(select)) {
      if (!spec) continue;
      if (resolveRel && typeof spec === 'object') {
        const rel = resolveRel(row, key, spec);
        if (rel !== undefined) {
          out[key] = rel;
          continue;
        }
      }
      out[key] = row[key];
    }
    return out;
  }

  const out: RecordMap = { ...row };
  if (include && resolveRel) {
    for (const [key, spec] of Object.entries(include)) {
      if (!spec) continue;
      const rel = resolveRel(row, key, spec === true ? {} : spec);
      if (rel !== undefined) {
        out[key] = rel;
      }
    }
  }
  return out;
};

const applyOrderBy = (items: any[], orderBy?: any): any[] => {
  if (!orderBy) return items;
  const specs = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...items].sort((a, b) => {
    for (const spec of specs) {
      for (const [field, dir] of Object.entries(spec)) {
        const av = a[field] instanceof Date ? a[field].getTime() : a[field];
        const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
        if (av === bv) continue;
        if (av === undefined || av === null) return dir === 'desc' ? 1 : -1;
        if (bv === undefined || bv === null) return dir === 'desc' ? -1 : 1;
        const cmp = av < bv ? -1 : 1;
        return dir === 'desc' ? -cmp : cmp;
      }
    }
    return 0;
  });
};

export function createInMemoryPrisma() {
  let seq = 100;
  const nextId = () => ++seq;

  const db = {
    nguoiDung: [
      {
        id: 1,
        name: 'Admin Stayly',
        email: 'admin@stayly.vn',
        pass_word: 'hashed',
        phone: '0900000001',
        birth_day: null,
        gender: true,
        roleId: 1,
        isDeleted: false,
        deletedBy: 0,
        deletedAt: null,
        avatar: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        id: 2,
        name: 'Khách An',
        email: 'guest@stayly.vn',
        pass_word: 'hashed',
        phone: '0912345678',
        birth_day: null,
        gender: true,
        roleId: 2,
        isDeleted: false,
        deletedBy: 0,
        deletedAt: null,
        avatar: null,
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        updatedAt: new Date('2026-01-02T00:00:00.000Z'),
      },
      {
        id: 3,
        name: 'Chủ Nhà Minh',
        email: 'host@stayly.vn',
        pass_word: 'hashed',
        phone: '0901234567',
        birth_day: null,
        gender: true,
        roleId: 3,
        isDeleted: false,
        deletedBy: 0,
        deletedAt: null,
        avatar: null,
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
        updatedAt: new Date('2026-01-03T00:00:00.000Z'),
      },
      {
        id: 4,
        name: 'Ứng Viên Host',
        email: 'applicant@stayly.vn',
        pass_word: 'hashed',
        phone: '0988777666',
        birth_day: null,
        gender: false,
        roleId: 2,
        isDeleted: false,
        deletedBy: 0,
        deletedAt: null,
        avatar: null,
        createdAt: new Date('2026-01-04T00:00:00.000Z'),
        updatedAt: new Date('2026-01-04T00:00:00.000Z'),
      },
    ] as any[],
    viTri: [
      {
        id: 1,
        ten_vi_tri: 'Quận 1',
        tinh_thanh: 'TP.HCM',
        quoc_gia: 'Việt Nam',
        hinh_anh: null,
        isDeleted: false,
      },
    ] as any[],
    loaiHinhKinhDoanh: [
      { id: 1, ten_loai: 'Căn hộ', ho_tro_loai_phong: false, isDeleted: false },
      { id: 2, ten_loai: 'Villa', ho_tro_loai_phong: false, isDeleted: false },
      {
        id: 4,
        ten_loai: 'Khách sạn',
        ho_tro_loai_phong: true,
        isDeleted: false,
      },
    ] as any[],
    phong: [] as any[],
    loaiPhong: [] as any[],
    hinhAnh: [] as any[],
    hinhAnhPhong: [] as any[],
    hinhAnhLoaiPhong: [] as any[],
    binhLuan: [] as any[],
    datPhong: [] as any[],
    treEmDatPhong: [] as any[],
    thanhToan: [] as any[],
    hoanTien: [] as any[],
    dangKyChuPhong: [] as any[],
    thongBao: [] as any[],
    hangVip: [
      {
        id: 1,
        ma_hang: 'BRONZE',
        ten_hang: 'Đồng',
        mo_ta: 'Hạng thành viên mặc định',
        thu_tu_cap: 1,
        chi_tieu_toi_thieu: 0,
        so_don_toi_thieu: 0,
        chi_tieu_duy_tri: 0,
        so_don_duy_tri: 0,
        ty_le_giam_gia: 0,
        giam_toi_da_moi_don: null,
        thoi_han_thang: null,
        mau_hien_thi: '#CD7F32',
        trang_thai: 'ACTIVE',
        isDeleted: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        id: 2,
        ma_hang: 'SILVER',
        ten_hang: 'Bạc',
        mo_ta: 'Giảm 3% tối đa 300.000đ/đơn',
        thu_tu_cap: 2,
        chi_tieu_toi_thieu: 5000000,
        so_don_toi_thieu: 2,
        chi_tieu_duy_tri: 3000000,
        so_don_duy_tri: 1,
        ty_le_giam_gia: 3,
        giam_toi_da_moi_don: 300000,
        thoi_han_thang: 12,
        mau_hien_thi: '#94A3B8',
        trang_thai: 'ACTIVE',
        isDeleted: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        id: 3,
        ma_hang: 'GOLD',
        ten_hang: 'Vàng',
        mo_ta: 'Giảm 5% tối đa 500.000đ/đơn',
        thu_tu_cap: 3,
        chi_tieu_toi_thieu: 15000000,
        so_don_toi_thieu: 4,
        chi_tieu_duy_tri: 10000000,
        so_don_duy_tri: 3,
        ty_le_giam_gia: 5,
        giam_toi_da_moi_don: 500000,
        thoi_han_thang: 12,
        mau_hien_thi: '#EAB308',
        trang_thai: 'ACTIVE',
        isDeleted: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        id: 4,
        ma_hang: 'PLATINUM',
        ten_hang: 'Platinum',
        mo_ta: 'Giảm 8% tối đa 1.000.000đ/đơn',
        thu_tu_cap: 4,
        chi_tieu_toi_thieu: 35000000,
        so_don_toi_thieu: 8,
        chi_tieu_duy_tri: 20000000,
        so_don_duy_tri: 5,
        ty_le_giam_gia: 8,
        giam_toi_da_moi_don: 1000000,
        thoi_han_thang: 12,
        mau_hien_thi: '#38BDF8',
        trang_thai: 'ACTIVE',
        isDeleted: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        id: 5,
        ma_hang: 'DIAMOND',
        ten_hang: 'Diamond',
        mo_ta: 'Giảm 12% tối đa 1.500.000đ/đơn',
        thu_tu_cap: 5,
        chi_tieu_toi_thieu: 70000000,
        so_don_toi_thieu: 12,
        chi_tieu_duy_tri: 40000000,
        so_don_duy_tri: 8,
        ty_le_giam_gia: 12,
        giam_toi_da_moi_don: 1500000,
        thoi_han_thang: 12,
        mau_hien_thi: '#8B5CF6',
        trang_thai: 'ACTIVE',
        isDeleted: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ] as any[],
    thanhVienVip: [] as any[],
    lichSuHangVip: [] as any[],
    voucher: [] as any[],
    voucherKhachHang: [] as any[],
  };

  const matchRow = (row: any, where: any, model: keyof typeof db): boolean => {
    if (!where) return true;
    for (const [key, val] of Object.entries(where)) {
      if (val === undefined) continue;
      if (key === 'AND') {
        if (!Array.isArray(val) || !val.every((c) => matchRow(row, c, model))) {
          return false;
        }
        continue;
      }
      if (key === 'OR') {
        if (!Array.isArray(val) || !val.some((c) => matchRow(row, c, model))) {
          return false;
        }
        continue;
      }
      if (key === 'NOT') {
        if (Array.isArray(val)) {
          if (val.some((c) => matchRow(row, c, model))) {
            return false;
          }
        } else if (matchRow(row, val, model)) {
          return false;
        }
        continue;
      }

      if (model === 'phong' && key === 'NguoiDung') {
        const host = db.nguoiDung.find((u) => u.id === row.host_id);
        if (!host || !matchRow(host, val, 'nguoiDung')) return false;
        continue;
      }
      if (model === 'phong' && key === 'ViTri') {
        const loc = db.viTri.find((v) => v.id === row.vi_tri_Id);
        if (!loc || !matchRow(loc, val, 'viTri')) return false;
        continue;
      }
      if (model === 'phong' && key === 'LoaiHinhKinhDoanh') {
        const btype = db.loaiHinhKinhDoanh.find(
          (l) => l.id === row.loai_hinh_id,
        );
        if (!btype || !matchRow(btype, val, 'loaiHinhKinhDoanh')) return false;
        continue;
      }
      if (
        model === 'phong' &&
        key === 'LoaiPhong' &&
        val !== null &&
        typeof val === 'object'
      ) {
        const roomTypes = db.loaiPhong.filter((rt) => rt.ma_phong === row.id);
        if (
          'some' in val &&
          !roomTypes.some((rt) => matchRow(rt, (val as any).some, 'loaiPhong'))
        ) {
          return false;
        }
        if (
          'none' in val &&
          roomTypes.some((rt) => matchRow(rt, (val as any).none, 'loaiPhong'))
        ) {
          return false;
        }
        continue;
      }
      if (
        model === 'phong' &&
        key === 'DatPhong' &&
        val !== null &&
        typeof val === 'object'
      ) {
        const bookings = db.datPhong.filter((b) => b.ma_phong === row.id);
        if (
          'some' in val &&
          !bookings.some((b) => matchRow(b, (val as any).some, 'datPhong'))
        ) {
          return false;
        }
        if (
          'none' in val &&
          bookings.some((b) => matchRow(b, (val as any).none, 'datPhong'))
        ) {
          return false;
        }
        continue;
      }
      if (model === 'datPhong' && key === 'Phong') {
        const room = db.phong.find((p) => p.id === row.ma_phong);
        if (!room || !matchRow(room, val, 'phong')) return false;
        continue;
      }
      if (model === 'datPhong' && key === 'LoaiPhong') {
        const rt = db.loaiPhong.find((item) => item.id === row.loai_phong_id);
        if (!rt || !matchRow(rt, val, 'loaiPhong')) return false;
        continue;
      }
      if (model === 'datPhong' && key === 'NguoiDung') {
        const user = db.nguoiDung.find((u) => u.id === row.ma_nguoi_dat);
        if (!user || !matchRow(user, val, 'nguoiDung')) return false;
        continue;
      }
      if (
        model === 'datPhong' &&
        key === 'ThanhToan' &&
        val !== null &&
        typeof val === 'object'
      ) {
        const payments = db.thanhToan.filter((t) => t.dat_phong_id === row.id);
        if (
          'some' in val &&
          !payments.some((p) => matchRow(p, (val as any).some, 'thanhToan'))
        ) {
          return false;
        }
        if (
          'none' in val &&
          payments.some((p) => matchRow(p, (val as any).none, 'thanhToan'))
        ) {
          return false;
        }
        continue;
      }
      if (model === 'dangKyChuPhong' && key === 'NguoiDung') {
        const user = db.nguoiDung.find((u) => u.id === row.user_id);
        if (!user || !matchRow(user, val, 'nguoiDung')) return false;
        continue;
      }
      if (model === 'thanhVienVip' && key === 'HangVip') {
        const tier = db.hangVip.find((t) => t.id === row.hang_vip_id);
        if (!tier || !matchRow(tier, val, 'hangVip')) return false;
        continue;
      }
      if (
        model === 'thanhVienVip' &&
        key === 'NguoiDung_ThanhVienVip_ma_nguoi_dungToNguoiDung'
      ) {
        const user = db.nguoiDung.find((u) => u.id === row.ma_nguoi_dung);
        if (!user || !matchRow(user, val, 'nguoiDung')) return false;
        continue;
      }
      if (model === 'voucher' && key === 'HangVip') {
        const tier = db.hangVip.find((t) => t.id === row.hang_vip_toi_thieu_id);
        if (!tier || !matchRow(tier, val, 'hangVip')) return false;
        continue;
      }
      if (model === 'voucherKhachHang' && key === 'Voucher') {
        const v = db.voucher.find((item) => item.id === row.voucher_id);
        if (!v || !matchRow(v, val, 'voucher')) return false;
        continue;
      }

      if (!matchesValue(row[key], val)) return false;
    }
    return true;
  };

  const resolveRel =
    (model: keyof typeof db) => (row: any, key: string, spec: any) => {
      const subSelect = spec?.select;
      const subInclude = spec?.include;
      const subWhere = spec?.where;
      const subOrderBy = spec?.orderBy;

      if (model === 'phong') {
        if (key === 'ViTri') {
          const found = db.viTri.find((v) => v.id === row.vi_tri_Id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'LoaiHinhKinhDoanh') {
          const found =
            db.loaiHinhKinhDoanh.find((l) => l.id === row.loai_hinh_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'NguoiDung') {
          const found = db.nguoiDung.find((u) => u.id === row.host_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'HinhAnhPhong') {
          return db.hinhAnhPhong
            .filter((hp) => hp.ma_phong === row.id)
            .map((hp) =>
              pickFields(hp, subSelect, subInclude, resolveRel('hinhAnhPhong')),
            );
        }
        if (key === 'BinhLuan') {
          return db.binhLuan
            .filter(
              (b) =>
                b.ma_phong === row.id &&
                (!subWhere || matchRow(b, subWhere, 'binhLuan')),
            )
            .map((b) => pickFields(b, subSelect, subInclude));
        }
        if (key === 'LoaiPhong') {
          let items = db.loaiPhong.filter(
            (rt) =>
              rt.ma_phong === row.id &&
              (!subWhere || matchRow(rt, subWhere, 'loaiPhong')),
          );
          items = applyOrderBy(items, subOrderBy);
          return items.map((rt) =>
            pickFields(rt, subSelect, subInclude, resolveRel('loaiPhong')),
          );
        }
      }

      if (model === 'loaiPhong') {
        if (key === 'HinhAnhLoaiPhong') {
          let items = db.hinhAnhLoaiPhong.filter(
            (hp) => hp.ma_loai_phong === row.id,
          );
          items = applyOrderBy(items, subOrderBy);
          return items.map((hp) =>
            pickFields(
              hp,
              subSelect,
              subInclude,
              resolveRel('hinhAnhLoaiPhong'),
            ),
          );
        }
        if (key === 'Phong') {
          const found = db.phong.find((p) => p.id === row.ma_phong) ?? null;
          return pickFields(found, subSelect, subInclude, resolveRel('phong'));
        }
      }

      if (model === 'hinhAnhLoaiPhong' && key === 'HinhAnh') {
        const found = db.hinhAnh.find((h) => h.id === row.ma_hinh_anh) ?? null;
        return pickFields(found, subSelect, subInclude);
      }

      if (model === 'hinhAnhPhong' && key === 'HinhAnh') {
        const found = db.hinhAnh.find((h) => h.id === row.ma_hinh_anh) ?? null;
        return pickFields(found, subSelect, subInclude);
      }

      if (model === 'datPhong') {
        if (key === 'Phong') {
          const found = db.phong.find((p) => p.id === row.ma_phong) ?? null;
          return pickFields(found, subSelect, subInclude, resolveRel('phong'));
        }
        if (key === 'LoaiPhong') {
          const found =
            db.loaiPhong.find((rt) => rt.id === row.loai_phong_id) ?? null;
          return pickFields(
            found,
            subSelect,
            subInclude,
            resolveRel('loaiPhong'),
          );
        }
        if (key === 'NguoiDung') {
          const found =
            db.nguoiDung.find((u) => u.id === row.ma_nguoi_dat) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'TreEmDatPhong') {
          let items = db.treEmDatPhong.filter(
            (t) =>
              t.dat_phong_id === row.id &&
              (!subWhere || matchRow(t, subWhere, 'treEmDatPhong')),
          );
          items = applyOrderBy(items, subOrderBy);
          return items.map((t) => pickFields(t, subSelect, subInclude));
        }
        if (key === 'ThanhToan') {
          let items = db.thanhToan.filter(
            (t) =>
              t.dat_phong_id === row.id &&
              (!subWhere || matchRow(t, subWhere, 'thanhToan')),
          );
          items = applyOrderBy(items, subOrderBy);
          return items.map((t) => pickFields(t, subSelect, subInclude));
        }
        if (key === 'BinhLuan') {
          const found =
            db.binhLuan.find((b) => b.dat_phong_id === row.id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'HoanTien') {
          const found =
            db.hoanTien.find((h) => h.dat_phong_id === row.id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
      }

      if (model === 'dangKyChuPhong' && key === 'NguoiDung') {
        const found = db.nguoiDung.find((u) => u.id === row.user_id) ?? null;
        return pickFields(found, subSelect, subInclude);
      }

      if (model === 'thanhVienVip') {
        if (key === 'HangVip') {
          const found =
            db.hangVip.find((t) => t.id === row.hang_vip_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'NguoiDung_ThanhVienVip_ma_nguoi_dungToNguoiDung') {
          const found =
            db.nguoiDung.find((u) => u.id === row.ma_nguoi_dung) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
      }

      if (model === 'lichSuHangVip') {
        if (key === 'HangVip_LichSuHangVip_hang_vip_cu_idToHangVip') {
          const found =
            db.hangVip.find((t) => t.id === row.hang_vip_cu_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'HangVip_LichSuHangVip_hang_vip_moi_idToHangVip') {
          const found =
            db.hangVip.find((t) => t.id === row.hang_vip_moi_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'NguoiDung_LichSuHangVip_nguoi_thuc_hien_idToNguoiDung') {
          const found =
            db.nguoiDung.find((u) => u.id === row.nguoi_thuc_hien_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
      }

      if (model === 'voucher') {
        if (key === 'HangVip') {
          const found =
            db.hangVip.find((t) => t.id === row.hang_vip_toi_thieu_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'ViTri') {
          const found = db.viTri.find((v) => v.id === row.vi_tri_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'LoaiHinhKinhDoanh') {
          const found =
            db.loaiHinhKinhDoanh.find((l) => l.id === row.loai_hinh_id) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
        if (key === 'Phong') {
          const found = db.phong.find((p) => p.id === row.ma_phong) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
      }

      if (model === 'voucherKhachHang') {
        if (key === 'Voucher') {
          const found = db.voucher.find((v) => v.id === row.voucher_id) ?? null;
          return pickFields(
            found,
            subSelect,
            subInclude,
            resolveRel('voucher'),
          );
        }
        if (key === 'NguoiDung_VoucherKhachHang_ma_nguoi_dungToNguoiDung') {
          const found =
            db.nguoiDung.find((u) => u.id === row.ma_nguoi_dung) ?? null;
          return pickFields(found, subSelect, subInclude);
        }
      }

      return undefined;
    };

  const applyFieldUpdates = (existing: RecordMap, data: RecordMap) => {
    const next: RecordMap = { ...existing };
    for (const [k, v] of Object.entries(data ?? {})) {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('increment' in v) {
          next[k] = Number(existing[k] ?? 0) + Number((v as any).increment);
          continue;
        }
        if ('decrement' in v) {
          next[k] = Number(existing[k] ?? 0) - Number((v as any).decrement);
          continue;
        }
      }
      next[k] = v;
    }
    return next;
  };

  const makeModelDelegate = (model: keyof typeof db) => ({
    findUnique: async (args: any = {}) => {
      let rows = db[model].filter((r) => matchRow(r, args.where, model));
      rows = applyOrderBy(rows, args.orderBy);
      const found = rows[0] ?? null;
      return found
        ? pickFields(found, args.select, args.include, resolveRel(model))
        : null;
    },
    findFirst: async (args: any = {}) => {
      let rows = db[model].filter((r) => matchRow(r, args.where, model));
      rows = applyOrderBy(rows, args.orderBy);
      const found = rows[0] ?? null;
      return found
        ? pickFields(found, args.select, args.include, resolveRel(model))
        : null;
    },
    findFirstOrThrow: async (args: any = {}) => {
      const found = await makeModelDelegate(model).findFirst(args);
      if (!found) throw new Error(`Not found in ${String(model)}`);
      return found;
    },
    findUniqueOrThrow: async (args: any = {}) => {
      const found = await makeModelDelegate(model).findFirst(args);
      if (!found) throw new Error(`Not found in ${String(model)}`);
      return found;
    },
    findMany: async (args: any = {}) => {
      let rows = db[model].filter((r) => matchRow(r, args.where, model));
      rows = applyOrderBy(rows, args.orderBy);
      if (typeof args.skip === 'number') rows = rows.slice(args.skip);
      if (typeof args.take === 'number') rows = rows.slice(0, args.take);
      return rows.map((r) =>
        pickFields(r, args.select, args.include, resolveRel(model)),
      );
    },
    count: async (args: any = {}) => {
      return db[model].filter((r) => matchRow(r, args.where, model)).length;
    },
    create: async (args: any) => {
      const now = new Date();
      const id = nextId();
      const data = { ...args.data };
      const nestedChildren = data.TreEmDatPhong?.create;
      delete data.TreEmDatPhong;

      if (model === 'binhLuan' && data.dat_phong_id != null) {
        const duplicateReview = db.binhLuan.find(
          (b) => b.dat_phong_id === data.dat_phong_id,
        );
        if (duplicateReview) {
          const err = new Error(
            'Unique constraint failed on uq_binhluan_dat_phong',
          ) as Error & { code?: string };
          err.code = 'P2002';
          throw err;
        }
      }

      if (model === 'hoanTien' && data.dat_phong_id != null) {
        const duplicateRefund = db.hoanTien.find(
          (h) => h.dat_phong_id === data.dat_phong_id,
        );
        if (duplicateRefund) {
          const err = new Error(
            'Unique constraint failed on uq_hoantien_dat_phong',
          ) as Error & { code?: string };
          err.code = 'P2002';
          throw err;
        }
      }

      const defaults =
        model === 'datPhong'
          ? {
              loai_phong_id: null,
              ten_loai_phong_snapshot: null,
              so_luong_phong_dat: 1,
              trang_thai: 'pending',
              so_nguoi_lon: 1,
              so_tre_em: 0,
              so_thu_cung: 0,
              tien_phong: 0,
              phu_thu_tre_em: 0,
              phu_thu_thu_cung: 0,
              het_han_giu_cho: null,
              ten_nguoi_dat: null,
              sdt_nguoi_dat: null,
              email_nguoi_dat: null,
              yeu_cau_dac_biet: null,
              check_in_thuc_te: null,
              check_out_thuc_te: null,
              ngay_huy: null,
              ly_do_huy: null,
              nguoi_huy_id: null,
              tam_tinh: 0,
              hang_vip_id: null,
              ten_hang_vip_snapshot: null,
              ty_le_giam_vip: 0,
              tien_giam_vip: 0,
              voucher_id: null,
              ma_voucher_snapshot: null,
              tien_giam_voucher: 0,
              tong_giam_gia: 0,
            }
          : model === 'phong'
            ? {
                trang_thai: 'pending',
                cho_phep_thu_cung: false,
                so_thu_cung_toi_da: 0,
                phu_thu_tre_em: 0,
                phu_thu_thu_cung: 0,
              }
            : model === 'loaiPhong'
              ? {
                  mo_ta: null,
                  dien_tich: null,
                  loai_giuong: null,
                  so_giuong: 1,
                  so_khach_toi_da: 2,
                  so_luong_phong: 1,
                  phu_thu_tre_em: 0,
                  phu_thu_thu_cung: 0,
                  cho_phep_thu_cung: false,
                  so_thu_cung_toi_da: 0,
                  huong_nhin: null,
                  co_bua_sang: false,
                  co_ban_cong: false,
                  co_bon_tam: false,
                  hinh_anh: null,
                  trang_thai: 'ACTIVE',
                  thu_tu: 0,
                }
              : model === 'binhLuan'
                ? { dat_phong_id: null }
                : model === 'hoanTien'
                  ? {
                      thanh_toan_id: null,
                      so_tien_goc: 0,
                      ty_le_hoan: 0,
                      so_tien_hoan: 0,
                      trang_thai: 'PENDING',
                      ly_do: null,
                      nguoi_xu_ly_id: null,
                      processed_at: null,
                    }
                  : model === 'dangKyChuPhong'
                    ? { trang_thai: 'pending' }
                    : model === 'thanhToan'
                      ? { trang_thai: 'PENDING' }
                      : model === 'voucher'
                        ? {
                            so_luong_da_dung: 0,
                            trang_thai: 'ACTIVE',
                            don_toi_thieu: 0,
                            giam_toi_da: null,
                            so_luong_phat_hanh: null,
                            gioi_han_moi_khach: 1,
                            cho_phep_dung_chung_vip: true,
                            so_ngay_hieu_luc_sau_nhan: null,
                            hang_vip_toi_thieu_id: null,
                            vi_tri_id: null,
                            loai_hinh_id: null,
                            ma_phong: null,
                          }
                        : model === 'voucherKhachHang'
                          ? {
                              trang_thai: 'AVAILABLE',
                              dat_phong_id: null,
                              ngay_su_dung: null,
                              so_tien_giam_thuc_te: 0,
                              ly_do_hoan_huy: null,
                              ma_dot_cap: null,
                            }
                          : model === 'thanhVienVip'
                            ? {
                                tong_chi_tieu_xet_hang: 0,
                                tong_chi_tieu_tich_luy: 0,
                                tong_don_hoan_thanh: 0,
                                ngay_het_han: null,
                                ghi_chu: null,
                                nguoi_cap_nhat_id: null,
                              }
                            : {};

      const row = {
        id,
        isDeleted: false,
        deletedBy: 0,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
        ...defaults,
        ...data,
      };
      db[model].push(row);

      if (model === 'datPhong' && Array.isArray(nestedChildren)) {
        for (const child of nestedChildren) {
          db.treEmDatPhong.push({
            id: nextId(),
            dat_phong_id: id,
            tuoi: child.tuoi,
            isDeleted: false,
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      return pickFields(row, args.select, args.include, resolveRel(model));
    },
    createMany: async (args: any) => {
      const now = new Date();
      const rows = Array.isArray(args.data) ? args.data : [args.data];
      for (const item of rows) {
        db[model].push({
          id: nextId(),
          isDeleted: false,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
          ...item,
        });
      }
      return { count: rows.length };
    },
    update: async (args: any) => {
      const idx = db[model].findIndex((r) => matchRow(r, args.where, model));
      if (idx === -1)
        throw new Error(`Update target not found in ${String(model)}`);
      db[model][idx] = {
        ...applyFieldUpdates(db[model][idx], args.data),
        updatedAt: args.data?.updatedAt ?? new Date(),
      };
      return pickFields(
        db[model][idx],
        args.select,
        args.include,
        resolveRel(model),
      );
    },
    updateMany: async (args: any) => {
      let count = 0;
      for (let i = 0; i < db[model].length; i++) {
        if (matchRow(db[model][i], args.where, model)) {
          db[model][i] = {
            ...applyFieldUpdates(db[model][i], args.data),
            updatedAt: args.data?.updatedAt ?? new Date(),
          };
          count++;
        }
      }
      return { count };
    },
    delete: async (args: any) => {
      const idx = db[model].findIndex((r) => matchRow(r, args.where, model));
      if (idx === -1)
        throw new Error(`Delete target not found in ${String(model)}`);
      const [removed] = db[model].splice(idx, 1);
      return pickFields(removed, args.select, args.include, resolveRel(model));
    },
  });

  let txQueue: Promise<unknown> = Promise.resolve();

  const prismaMock: any = {
    db,
    $queryRaw: async () => [{ result: 2 }],
    onModuleInit: async () => undefined,
    nguoiDung: makeModelDelegate('nguoiDung'),
    viTri: makeModelDelegate('viTri'),
    loaiHinhKinhDoanh: makeModelDelegate('loaiHinhKinhDoanh'),
    phong: makeModelDelegate('phong'),
    loaiPhong: makeModelDelegate('loaiPhong'),
    hinhAnh: makeModelDelegate('hinhAnh'),
    hinhAnhPhong: makeModelDelegate('hinhAnhPhong'),
    hinhAnhLoaiPhong: makeModelDelegate('hinhAnhLoaiPhong'),
    binhLuan: makeModelDelegate('binhLuan'),
    datPhong: makeModelDelegate('datPhong'),
    treEmDatPhong: makeModelDelegate('treEmDatPhong'),
    thanhToan: makeModelDelegate('thanhToan'),
    hoanTien: makeModelDelegate('hoanTien'),
    dangKyChuPhong: makeModelDelegate('dangKyChuPhong'),
    thongBao: makeModelDelegate('thongBao'),
    hangVip: makeModelDelegate('hangVip'),
    thanhVienVip: makeModelDelegate('thanhVienVip'),
    lichSuHangVip: makeModelDelegate('lichSuHangVip'),
    voucher: makeModelDelegate('voucher'),
    voucherKhachHang: makeModelDelegate('voucherKhachHang'),
    $transaction: async (input: any) => {
      const run = async () => {
        if (typeof input === 'function') {
          return input(prismaMock);
        }
        if (Array.isArray(input)) {
          return Promise.all(input);
        }
        return input;
      };
      const resultPromise = txQueue.then(run, run);
      txQueue = resultPromise.catch(() => undefined);
      return resultPromise;
    },
  };

  return prismaMock;
}
