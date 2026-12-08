// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 台湾证券交易所(TWSE)的外部契约常量。
 *
 * 两个官方渠道,都是发布方自己:
 *  · `openapi.twse.com.tw` —— 交易所的开放数据(上市公司名录、每日收盘行情),
 *    免 Key、按日更新,一次给全市场;
 *  · `www.twse.com.tw/rwd` —— 官网「個股日成交資訊」查询后端,按**月份**给整月
 *    日线,一次一个月。
 *
 * 上游没有分钟线(官网的 5 秒统计是委托/成交累计量,不是 K 线),所以只声明日线。
 *
 * @module dsh-invest-provider-twse/shared/descriptor
 */

/** 提供它的 npm 包名；宿主按它把 venue / dataset 归到这个包。 */
export const PLUGIN_NAME = 'dsh-invest-provider-twse';

/** venue id；图表里的写法是 `twse:2330`。 */
export const VENUE_ID = 'twse';

/** 开放数据主机。 */
export const OPENAPI_BASE = 'https://openapi.twse.com.tw/v1';

/** 上市公司基本资料(全量名录)。 */
export const LISTED_PATH = '/opendata/t187ap03_L';

/** 每日收盘行情(全市场截面)。 */
export const SNAPSHOT_PATH = '/exchangeReport/STOCK_DAY_ALL';

/** 官网查询后端的基址。 */
export const HISTORY_BASE = 'https://www.twse.com.tw/rwd/zh/afterTrading';

/** 个股日成交资讯;一次一个月。 */
export const HISTORY_PATH = '/STOCK_DAY';

/** 出站 UA。 */
export const USER_AGENT =
  'dsh-invest-provider-twse/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 只有日线:官网不提供历史的分钟 K 线。 */
export const TIMEFRAMES = ['1d'] as const;

/**
 * 一次 `history.fetch` 最多返回多少根。
 *
 * 上游按**月**给数据,一页要靠若干次月请求拼出来;100 根约合 5 个月,是「一次请求
 * 最多 5 次上游」的上限。更大的窗口交给图表的分页(每页都朝 `to` 取尾部)。
 */
export const PAGE_SIZE = 100;

/**
 * 两次上游读之间至少隔多久。
 *
 * 交易所没有公布配额,社区实测的舒适区是每秒几次;`STOCK_DAY` 又是按月翻页的,
 * 一次读会连打好几次。这里按 300 ms 摊平(约 3 次/秒),遇到 429 就交给出站层退避。
 */
export const REQUEST_INTERVAL_MS = 300;

/** 一页最多翻几个月;再往前就是用户拖得太远,交给他继续翻页。 */
export const MAX_MONTHS_PER_PAGE = 12;

/** 官网查询后端能回答的最早月份(官方下限是 1999-01-04)。 */
export const EARLIEST_MONTH = 199901;

/** 台北与 UTC 的固定偏移。1980 年起台湾没有夏令时,不引时区库。 */
export const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1_000;

const CODE = /^\d{4}$/u;

/**
 * 标的写法 → 交易所代码。
 *
 * 认 `2330` / `2330.TW` / `tw2330` 三种;带 `VENUE:` 前缀时先剥前缀。
 * 六位代码是 TDR(外国人来台上市),本包只收本地四位数股票。
 * @param raw - 用户输入。
 * @returns 四位数代码,或 undefined。
 */
export function twseCodeOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim();
  const prefixed = /^tw(\d{4})$/iu.exec(body);
  if (prefixed !== null) return prefixed[1];
  const suffixed = /^(\d{4})\.TW$/iu.exec(body);
  if (suffixed !== null) return suffixed[1];
  return CODE.test(body) ? body : undefined;
}

/**
 * 这个 venue 的符号谓词。
 * @param ticker - 目录或图表的标的写法。
 * @returns 交易所代码是否认这个写法。
 */
export function twseAccepts(ticker: string): boolean {
  return twseCodeOf(ticker) !== undefined;
}

/**
 * 造一条「某只股票某个月」的请求 URL。
 * @param code - 四位数代码。
 * @param month - `yyyymm`(例如 202612)。
 * @param base - 源站(测试注入)。
 * @returns 绝对 URL。
 */
export function historyUrl(code: string, month: number, base: string = HISTORY_BASE): string {
  const params = new URLSearchParams({
    date: `${String(month)}01`,
    stockNo: code,
    response: 'json',
  });
  return `${base}${HISTORY_PATH}?${params.toString()}`;
}

/**
 * 一个时刻落在台北的哪个月。
 *
 * 日线的时间戳是交易日 `00:00 UTC`,而「现在能查到哪个月」按交易所本地日期算 ——
 * 月初开盘前的那几个小时,两者会差一个月。
 * @param epochMs - 毫秒时间戳。
 * @returns `yyyymm`。
 */
export function monthOfTaipei(epochMs: number): number {
  const local = new Date(epochMs + TAIPEI_OFFSET_MS);
  return local.getUTCFullYear() * 100 + local.getUTCMonth() + 1;
}

/**
 * 上一个自然月。
 * @param month - `yyyymm`。
 * @returns 前一个月。
 */
export function previousMonth(month: number): number {
  const year = Math.floor(month / 100);
  const mon = month % 100;
  return mon === 1 ? (year - 1) * 100 + 12 : year * 100 + (mon - 1);
}
