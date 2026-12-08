// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Futu OpenD（WebSocket）的身份与协议常量。事实见 docs/protocol.md。 */

export const PLUGIN_NAME = 'dsh-invest-provider-futu';
export const SOURCE_ID = 'futu';
export const SOURCE_LABEL = { zh: 'Futu 港股/美股/A 股', en: 'Futu HK/US/CN' } as const;
export const SOURCE_DESCRIPTION = {
  zh: 'FutuOpenD 本地网关：港股 / 美股 / A 股分钟与日线（需要本机 OpenD 与行情权限）',
  en: 'FutuOpenD local gateway: HK/US/CN intraday and daily bars (needs local OpenD and quote entitlement)',
} as const;
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '1d'] as const;
/** 单次最多 1000 根。 */
export const PAGE_SIZE = 1000;
/** 契约周期 → KLType。 */
export const KL_TYPE = {
  '1m': 1,
  '5m': 6,
  '15m': 7,
  '30m': 8,
  '1h': 9,
  '1d': 2,
} as const;
/** OpenD 的 WebSocket 默认端口。 */
export const DEFAULT_WS_URL = 'ws://127.0.0.1:33333';
export const CMD_INIT = 1001;
export const CMD_KEEP_ALIVE = 1004;
export const CMD_SUB = 3001;
export const CMD_TICKER = 3010;
export const CMD_ORDER_BOOK = 3012;
export const CMD_HISTORY_KL = 3103;
export const CMD_STATIC_INFO = 3202;
/** 请求头 20 字节、响应头 44 字节（见 docs/protocol.md）。 */
export const RESPONSE_HEADER_BYTES = 44;

/** 交易协议号（`main.js:148-162`，`futu-api@10.12.7208`）。 */
export const CMD_GET_ACC_LIST = 2001;
export const CMD_SUB_ACC_PUSH = 2008;
export const CMD_GET_FUNDS = 2101;
export const CMD_GET_POSITION_LIST = 2102;
export const CMD_GET_ORDER_LIST = 2201;
export const CMD_PLACE_ORDER = 2202;
export const CMD_MODIFY_ORDER = 2205;
export const CMD_UPDATE_ORDER = 2208;
export const CMD_GET_ORDER_FILL_LIST = 2211;
export const CMD_UPDATE_ORDER_FILL = 2218;
export const CMD_GET_HISTORY_ORDER_LIST = 2221;
export const CMD_GET_HISTORY_ORDER_FILL_LIST = 2222;

/**
 * Futu 没有 API Key；凭据是「本机 OpenD 已登录并解锁」。这里只放**可选**的连接
 * 地址与账户选择（都不是秘密），不存交易密码，也绝不自动调用 `Trd_UnlockTrade`。
 */
export const FUTU_CREDENTIAL_FIELDS = [
  {
    key: 'opendUrl',
    label: 'OpenD WebSocket URL',
    required: false,
    env: 'FUTU_OPEND_URL',
    placeholder: DEFAULT_WS_URL,
  },
  {
    key: 'accId',
    label: 'Futu account ID (optional)',
    required: false,
    env: 'FUTU_ACC_ID',
    placeholder: 'Required if multiple accounts match',
  },
  {
    key: 'trdMarket',
    label: 'Futu trading market (optional: HK/US/CN/HKCC)',
    required: false,
    env: 'FUTU_TRD_MARKET',
    placeholder: 'derive from ticker / account',
  },
] as const;

export const CMD_GET_MAX_TRD_QTYS = 2111;
export const CMD_GET_ORDER_FEE = 2225;
export const CMD_GET_SECURITY_SNAPSHOT = 3203;
