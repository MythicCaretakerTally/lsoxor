// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 韩国交易所(KRX)的外部契约常量。
 *
 * 两个官方渠道:
 *  · `kind.krx.co.kr` 的「상장법인목록」下载 —— 全量名录,免 Key;
 *  · `apis.data.go.kr`(공공데이터포털,금융위원회_주식시세정보)—— 日线,需要服务密钥。
 *
 * 注意:KRX 自己的 Open API 于 2027-01-29 终止,2026-12-25 起不再发新密钥;官方公告
 * 指向公共数据门户,所以日线走 data.go.kr 的 V2 接口。
 *
 * @module dsh-invest-provider-krx/shared/descriptor
 */

/** 提供它的 npm 包名。 */
export const PLUGIN_NAME = 'dsh-invest-provider-krx';

/** venue id;图表里的写法是 `krx:005930`。 */
export const VENUE_ID = 'krx';

/** KIND 的上市法人名录下载(返回 EUC-KR 编码的表格)。 */
export const LIST_URL = 'https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13';

/** 公共数据门户的金融委员会(1160100)服务根。 */
export const DATA_GO_KR_BASE = 'https://apis.data.go.kr/1160100/service';

/** 股票시세信息(日线)。 */
export const PRICE_PATH = '/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2';

/** 服务密钥的环境变量名。 */
export const KEY_ENV = 'DATA_GO_KR_KEY';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-krx/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 只有日线。 */
export const TIMEFRAMES = ['1d'] as const;

/** 一页最多多少根。 */
export const PAGE_SIZE = 500;

/** 上游单页多少行(公共数据门户的 `numOfRows`)。 */
export const UPSTREAM_PAGE_SIZE = 100;

/** 一次取数最多翻几页上游。 */
export const MAX_PAGES = 6;

/** 两次上游读之间至少隔多久。 */
export const REQUEST_INTERVAL_MS = 300;

/** 名录里的市场区分;三个都是交易所的股票市场。 */
export const STOCK_MARKETS = ['유가', '코스닥', '코넥스'] as const;

const CODE = /^[0-9A-Z]{6}$/u;

/**
 * 标的写法 → 六位代码。
 *
 * 认 `005930` / `005930.KS` / `005930.KQ` / `kr005930`;新式代码可能带字母(如 `0091L0`)。
 * @param raw - 用户输入。
 * @returns 六位代码,或 undefined。
 */
export function krxCodeOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim().toUpperCase();
  const prefixed = /^KR([0-9A-Z]{6})$/u.exec(body);
  if (prefixed !== null) return prefixed[1];
  const suffixed = /^([0-9A-Z]{6})\.(KS|KQ)$/u.exec(body);
  if (suffixed !== null) return suffixed[1];
  return CODE.test(body) ? body : undefined;
}

/**
 * 这个 venue 的符号谓词。
 * @param ticker - 目录或图表的标的写法。
 * @returns 是否认这个写法。
 */
export function krxAccepts(ticker: string): boolean {
  return krxCodeOf(ticker) !== undefined;
}

/**
 * 造日线的请求 URL。
 * @param serviceKey - 公共数据门户的服务密钥。
 * @param code - 六位代码。
 * @param from - 起点 `YYYYMMDD`。
 * @param to - 终点 `YYYYMMDD`。
 * @param pageNo - 第几页(从 1 开始)。
 * @param base - 服务根(测试注入)。
 * @returns 绝对 URL。
 */
export function priceUrl(
  serviceKey: string,
  code: string,
  from: string,
  to: string,
  pageNo: number,
  base: string = DATA_GO_KR_BASE,
): string {
  const params = new URLSearchParams({
    serviceKey,
    numOfRows: String(UPSTREAM_PAGE_SIZE),
    pageNo: String(pageNo),
    resultType: 'json',
    likeSrtnCd: code,
    beginBasDt: from,
    endBasDt: to,
  });
  return `${base}${PRICE_PATH}?${params.toString()}`;
}

/**
 * 一个时刻的 `YYYYMMDD`(首尔时间)。
 * @param epochMs - 毫秒时间戳。
 * @returns 例如 `20261211`。
 */
export function dateStampOf(epochMs: number): string {
  // 首尔比 UTC 早 9 小时,没有夏令时。
  const local = new Date(epochMs + 9 * 60 * 60 * 1_000);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${String(local.getUTCFullYear())}${pad(local.getUTCMonth() + 1)}${pad(local.getUTCDate())}`;
}
