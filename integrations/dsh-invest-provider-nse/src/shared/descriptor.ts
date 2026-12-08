/**
 * 印度国家证券交易所(NSE)的外部契约常量。
 *
 * 两条官方静态文件,都在 NSE 自己的归档主机上,免 Key:
 *  · `EQUITY_L.csv` —— 全部上市股票的名录(代码 / 公司名 / 系列 / ISIN);
 *  · `sec_bhavdata_full_DDMMYYYY.csv` —— 每个交易日的全市场收盘行情。
 *
 * NSE 没有「一只票一段历史」的公开文件:历史日线要靠逐日抓当天的全市场文件拼,
 * 所以一页的条数压得很低,并在进程内缓存整日文件(同一份文件服务所有标的)。
 *
 * @module dsh-invest-provider-nse/shared/descriptor
 */

/** 提供它的 npm 包名。 */
export const PLUGIN_NAME = 'dsh-invest-provider-nse';

/** venue id;图表里的写法是 `nse:RELIANCE`。 */
export const VENUE_ID = 'nse';

/** NSE 的归档主机(静态文件,不走 www 的接口)。 */
export const ARCHIVE_BASE = 'https://nsearchives.nseindia.com';

/** 上市股票名录。 */
export const EQUITY_LIST_PATH = '/content/equities/EQUITY_L.csv';

/** 每日全市场收盘行情的路径前缀(后面拼 `DDMMYYYY.csv`)。 */
export const BHAVCOPY_PATH = '/products/content/sec_bhavdata_full_';

/**
 * 出站 UA。
 *
 * 必须是浏览器 UA:NSE 的归档主机对自报家门的爬虫 UA 会挂住连接(实测 60 秒无响应),
 * 换回浏览器 UA 后 350 毫秒返回。不要换成包名。
 */
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** 只有日线:逐日文件拼不出分钟线。 */
export const TIMEFRAMES = ['1d'] as const;

/**
 * 一页最多多少根。
 *
 * 一根日线 = 一次上游文件(NSE 只按日给全市场),所以一页的条数直接等于上游请求数。
 * 60 相当于「一次读最多 60 个文件」;整日文件有进程内缓存,同一窗口的第二只票
 * 基本不用再抓。
 */
export const PAGE_SIZE = 60;

/** 两次上游读之间至少隔多久。 */
export const REQUEST_INTERVAL_MS = 200;

/** 同一批日文件同时打开几个。 */
export const CONCURRENCY = 4;

/** 进程内保留多少个交易日的整日文件。 */
export const DAY_CACHE_DAYS = 90;

/** 印度与 UTC 的固定偏移。印度没有夏令时。 */
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1_000;

/** 印度日历里的一天。 */
export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}$/u;

/**
 * 标的写法 → NSE 代码。
 * @param raw - 用户输入(可带 `NSE:` 前缀与 `.NS` 后缀)。
 * @returns 大写代码,或 undefined。
 */
export function nseSymbolOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim().toUpperCase();
  const bare = body.endsWith('.NS') ? body.slice(0, -3) : body;
  return SYMBOL.test(bare) ? bare : undefined;
}

/**
 * 这个 venue 的符号谓词。
 * @param ticker - 目录或图表的标的写法。
 * @returns 是否认这个写法。
 */
export function nseAccepts(ticker: string): boolean {
  return nseSymbolOf(ticker) !== undefined;
}

/**
 * 造某个交易日的全市场文件 URL。
 * @param date - 印度日历里的一天。
 * @param base - 源站(测试注入)。
 * @returns 绝对 URL。
 */
export function bhavcopyUrl(date: CalendarDate, base: string = ARCHIVE_BASE): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${base}${BHAVCOPY_PATH}${pad(date.day)}${pad(date.month)}${String(date.year)}.csv`;
}

/**
 * 一个时刻落在印度的哪一天。
 * @param epochMs - 毫秒时间戳。
 * @returns 印度日历日期。
 */
export function istDateOf(epochMs: number): CalendarDate {
  const local = new Date(epochMs + IST_OFFSET_MS);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
  };
}

/**
 * 某个日期在 UTC 零点的时间戳。
 * @param date - 印度日历日期。
 * @returns epoch ms。
 */
export function epochOf(date: CalendarDate): number {
  return Date.UTC(date.year, date.month - 1, date.day);
}

/**
 * 前一天。
 * @param date - 印度日历日期。
 * @returns 前一天。
 */
export function previousDate(date: CalendarDate): CalendarDate {
  const back = new Date(epochOf(date) - 86_400_000);
  return {
    year: back.getUTCFullYear(),
    month: back.getUTCMonth() + 1,
    day: back.getUTCDate(),
  };
}

/**
 * 周末。
 * @param date - 印度日历日期。
 * @returns 周六或周日时 true。
 */
export function isWeekend(date: CalendarDate): boolean {
  const weekday = new Date(epochOf(date)).getUTCDay();
  return weekday === 0 || weekday === 6;
}
