// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 双 header 鉴权：`APCA-API-KEY-ID` + `APCA-API-SECRET-KEY`。 */

import { ALPACA_TRADING_ENV } from './trading-credentials.ts';

export interface AlpacaAuth {
  headers(supplied: Readonly<Record<string, string>> | undefined, mode?: 'live' | 'testnet'): Readonly<Record<string, string>> | undefined;
}

export function createAlpacaAuth(options: {
  readonly environment: () => Record<string, string | undefined>;
}): AlpacaAuth {
  return {
    headers(supplied, mode = 'live') {
      const names = ALPACA_TRADING_ENV[mode];
      const source = supplied?.[names.key] || supplied?.[names.secret] ? supplied : options.environment();
      const keyId = source[names.key]?.trim();
      const secret = source[names.secret]?.trim();
      if (!keyId || !secret) return undefined;
      return { 'APCA-API-KEY-ID': keyId, 'APCA-API-SECRET-KEY': secret };
    },
  };
}
