import { SetMetadata } from '@nestjs/common';

export const RAW_RESPONSE_KEY = 'rawResponse';

export const RawResponse = () => {
  return SetMetadata(RAW_RESPONSE_KEY, true);
};
