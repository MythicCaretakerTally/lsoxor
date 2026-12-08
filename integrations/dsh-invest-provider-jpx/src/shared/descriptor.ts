/**
 * 东京证券交易所(JPX)的外部契约常量。
 *
 * 两个官方渠道:
 *  · `www.jpx.co.jp` 的「上場銘柄一覧」Excel —— 全量名录,免 Key;
 *  · `api.jquants.com`(J-Quants,JPX 自己的数据服务)—— 日线,需要 API Key。
 *
 * J-Quants 的免费档有 12 周延迟、每分钟 5 次请求;付费档才有近期数据。所以本包的
 * 目录免 Key 就能用,日线要用户自己注册一个 Key。
 *
 * @module dsh-invest-provider-jpx/shared/descriptor
 */

/** 提供它的 npm 包名。 */
export const PLUGIN_NAME = 'dsh-invest-provider-jpx';

/** venue id;图表里的写法是 `jpx:7203`。 */
export const VENUE_ID = 'jpx';

/** 上場銘柄一覧(xlsx)。 */
export const LIST_URL =
  'https://www.jpx.co.jp/markets/statistics-equities/misc/tvdivq0000001vg2-att/data_j.xlsx';

/** J-Quants 的 API 根。 */
export const JQUANTS_BASE = 'https://api.jquants.com/v2';

/** J-Quants 的 Key 环境变量名。 */
export const KEY_ENV = 'JQUANTS_API_KEY';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-jpx/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 只有日线。 */
export const TIMEFRAMES = ['1d'] as const;

/**
 * 一页最多多少根。
 *
 * J-Quants 的日线按 `from`/`to` 取一段,免费档每分钟 5 次;一页 500 根大约是一年
 * 多一点的交易日,通常在 1–2 次请求内拿到。
 */
export const PAGE_SIZE = 500;

/** 一次取数最多往回翻几个一年窗口。 */
export const MAX_CHUNKS = 3;

/** 一个请求窗口的长度(天)。 */
export const CHUNK_DAYS = 365;

/**
 * 两次 J-Quants 请求之间至少隔多久。
 *
 * 免费档 5 次/分钟 → 12 秒;这里按 12.5 秒留一点余量。
 */
export const REQUEST_INTERVAL_MS = 12_500;

/**
 * 名录里算「股票」的市场区分。
 *
 * ETF・ETN、REIT、プロマーケット 等不是个股,不放进这个市场。
 */
export const STOCK_CATEGORIES = ['プライム（内国株式）', 'スタンダード（内国株式）', 'グロース（内国株式）'] as const;

/**
 * 标的写法 → 四位数代码。
 *
 * 认 `7203` / `7203.T` / `jp7203` / `JPX:7203`;不足四位补零。
 * @param raw - 用户输入。
 * @returns 四位数代码,或 undefined。
 */
export function jpxCodeOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim();
  const prefixed = /^jp(\d{4})$/iu.exec(body);
  if (prefixed !== null) return prefixed[1];
  const suffixed = /^(\d{4})\.T$/iu.exec(body);
  if (suffixed !== null) return suffixed[1];
  return /^\d{4}$/u.test(body) ? body : undefined;
}

/**
 * 这个 venue 的符号谓词。
 * @param ticker - 目录或图表的标的写法。
 * @returns 是否认这个写法。
 */
export function jpxAccepts(ticker: string): boolean {
  return jpxCodeOf(ticker) !== undefined;
}

/**
 * 四位数代码 → J-Quants 的五位代码(末位是校验位)。
 * @param code - 四位数代码。
 * @returns 例如 `7203` → `72030`。
 */
export function jquantsCodeOf(code: string): string {
  return `${code}0`;
}

/**
 * 造日线的请求 URL。
 * @param code - J-Quants 的五位代码。
 * @param from - 起点 `YYYYMMDD`。
 * @param to - 终点 `YYYYMMDD`。
 * @param paginationKey - 上一页的 `pagination_key`。
 * @param base - 源站(测试注入)。
 * @returns 绝对 URL。
 */
export function barsUrl(
  code: string,
  from: string,
  to: string,
  paginationKey?: string,
  base: string = JQUANTS_BASE,
): string {
  const params = new URLSearchParams({ code, from, to });
  if (paginationKey !== undefined) params.set('pagination_key', paginationKey);
  return `${base}/equities/bars/daily?${params.toString()}`;
}

/**
 * 一个时刻的 `YYYYMMDD`(东京时间)。
 * @param epochMs - 毫秒时间戳。
 * @returns 例如 `20261211`。
 */
export function dateStampOf(epochMs: number): string {
  // 东京比 UTC 早 9 小时,没有夏令时。
  const local = new Date(epochMs + 9 * 60 * 60 * 1_000);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${String(local.getUTCFullYear())}${pad(local.getUTCMonth() + 1)}${pad(local.getUTCDate())}`;
}
