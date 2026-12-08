// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 标的语法：**裸 6 位 A 股代码**（`600519`）；交易所属于 venue，不属于 ticker。
 *
 * ## 为什么 ticker 不带交易所
 *
 * 同一只股票在腾讯、东财、上交所、深交所的 ticker 都是裸 6 位
 * （`dsh-invest-provider-tencent-finance/src/host/catalog.ts:108` 只对 `GP-A` 去前缀、
 * `dsh-invest-provider-eastmoney/src/host/catalog.ts:215` 直接 `ticker: instrument.code`）。
 * 交易所进 ticket 的代价是真实的：同一只票在两家会出现两个 ticker（`600519` 与
 * `600519.SH`），跨 provider 的功能（相关 ETF、成分、按代码匹配的详情）全都对不上，
 * 而用户还得学一个只有本包才有的后缀 —— 核心的搜索排序是「ticker 前缀 > 子串」，
 * 裸码正好落在最高档。
 *
 * ## 交易所放在 venue id 里
 *
 * 本包按交易所拆成三份 venue（`tushare.sh.stock` / `tushare.sz.stock` /
 * `tushare.bj.stock`，与东财的 `eastmoney.sz.stock` 同构）。于是：
 *
 *  · 上游的 `600519.SH` 由 **venue** 直接拼出来，不需要靠号段猜；
 *  · 号段规则只剩一个用途：**判断这只票属不属于这个 venue**（`tushare.sz.stock:600519`
 *    是 `not-covered`，不是「打到上游才发现」）；
 *  · 同一个六位码在沪/深/北之间不可能重号，所以「裸码 + venue」本身就是唯一身份。
 *
 * ## 输入宽容，输出规范
 *
 * `600519.SH` / `600519SH` / `sh600519` 都认（用户会粘上游代码或东财的写法），
 * 但目录只产出裸码。
 *
 * @module dsh-invest-provider-tushare/host/symbol
 */

import type { SymbolRow } from 'dsh-invest';
import type { TushareExchange } from '../shared/descriptor.ts';

/** 拆开的身份：裸码 + 交易所。 */
export interface TushareTicker {
  /** 六位代码。 */
  readonly code: string;
  readonly exchange: TushareExchange;
}

/** `600519` / `600519.SH` / `600519SH` / `sh600519`；大小写不敏感。 */
const BARE = /^\d{6}$/;
const SUFFIXED = /^(\d{6})[.．]?(SH|SZ|BJ)$/i;
const PREFIXED = /^(SH|SZ|BJ)(\d{6})$/i;

/**
 * 六位代码 → 交易所（A 股号段）。
 *
 * 北交所 2024-10 起启用 `92xxxx`，**必须先判**（裸 `9` 是沪市 B 股 `900xxx`）；
 * 其余按首位：`6` 沪、`0`/`3` 深、`4`/`8` 北。`1`/`2`/`5`/`7` 开头不是 A 股代码。
 *
 * 这条规则在本包里**只用于拒绝**（判断票属不属于这个 venue）与 dataset 参数推断；
 * 行情请求的交易所来自 venue 本身。
 * @param code - 六位代码。
 * @returns 交易所；不在 A 股号段内时 undefined。
 */
export function exchangeOfCode(code: string): TushareExchange | undefined {
  if (code.startsWith('92')) return 'BJ';
  const first = code.slice(0, 1);
  if (first === '6') return 'SH';
  if (first === '0' || first === '3') return 'SZ';
  if (first === '4' || first === '8') return 'BJ';
  // 沪市 B 股（900xxx）号段属于上交所，但本包不发 B 股；给一个确定的身份让上游
  // 回「没有这只票」，而不是在本地假装认识。
  if (first === '9') return 'SH';
  return undefined;
}

/**
 * 解析一个标的。
 * @param raw - 图表/自选里的 ticker（裸码，或用户粘进来的上游写法）。
 * @returns 身份；形状不符或号段不认识时 undefined。
 */
export function parseTushareTicker(raw: string): TushareTicker | undefined {
  const value = raw.trim();
  const suffixed = SUFFIXED.exec(value);
  if (suffixed !== null) {
    const code = suffixed[1] ?? '';
    const exchange = suffixed[2]?.toUpperCase() as TushareExchange;
    // 后缀与号段打架时不猜：`000001.SH` 是上证指数，本包的股票市场里没有它。
    return exchangeOfCode(code) === exchange ? { code, exchange } : undefined;
  }
  const prefixed = PREFIXED.exec(value);
  if (prefixed !== null) {
    const exchange = prefixed[1]?.toUpperCase() as TushareExchange;
    const code = prefixed[2] ?? '';
    return exchangeOfCode(code) === exchange ? { code, exchange } : undefined;
  }
  if (BARE.test(value)) {
    const exchange = exchangeOfCode(value);
    return exchange === undefined ? undefined : { code: value, exchange };
  }
  return undefined;
}

/**
 * 上游的 `ts_code`。
 * @param code - 六位代码。
 * @param exchange - 交易所。
 * @returns `600519.SH`。
 */
export function tsCodeOf(code: string, exchange: TushareExchange): string {
  return `${code}.${exchange}`;
}

/**
 * 纯谓词：这个字符串是不是**这个交易所**的标的。
 *
 * 注册期会抽样调用，所以不打网络、不抛错。
 * @param exchange - 本 venue 的交易所。
 * @param symbol - 待判定的 ticker。
 * @returns 认得出且号段与本交易所一致时为 true。
 */
export function acceptsOnExchange(exchange: TushareExchange, symbol: string): boolean {
  return parseTushareTicker(symbol)?.exchange === exchange;
}

/** 交易所的展示后缀（描述里跟在名字后面）。 */
const EXCHANGE_LABEL: Readonly<Record<TushareExchange, string>> = Object.freeze({
  SH: '沪',
  SZ: '深',
  BJ: '京',
});

/**
 * 把一行 `stock_basic` 折成宿主的标的一行。
 *
 * ticker 取 `symbol`（裸 6 位）；`ts_code` 只用来兜底。`description` 是 `名称 · 板块`
 * —— 选择器与自选读它，所以不能只写代码。
 *
 * @param row - `stock_basic` 的一行。
 * @param exchange - 本 venue 的交易所；号段不一致的行会被丢掉（防御上游串号）。
 * @returns 标的行；坏行只丢那一行。
 */
export function symbolRowOf(
  row: Readonly<Record<string, unknown>>,
  exchange: TushareExchange,
): SymbolRow | undefined {
  const symbol = typeof row['symbol'] === 'string' ? row['symbol'].trim() : '';
  const tsCode = typeof row['ts_code'] === 'string' ? row['ts_code'].trim() : '';
  const parsed = BARE.test(symbol) ? parseTushareTicker(symbol) : parseTushareTicker(tsCode);
  if (parsed === undefined || parsed.exchange !== exchange) return undefined;
  const name = typeof row['name'] === 'string' ? row['name'].trim() : '';
  if (name === '') return undefined;
  const market = typeof row['market'] === 'string' ? row['market'].trim() : '';
  const description = market === '' ? `${name} · ${EXCHANGE_LABEL[parsed.exchange]}` : `${name} · ${market}`;
  return {
    ticker: parsed.code,
    description,
    type: 'stock',
    // A 股最小价格变动是 0.01 元（科创板/创业板也一样）；影响价格轴的小数位。
    mintick: 0.01,
  };
}

/**
 * 上游 `ts_code` → 裸 6 位代码（`600519.SH` → `600519`）。
 *
 * 只去掉我们本来就认识的后缀，不反推交易所：交易所来自 venue 或参数，从不从这串里猜。
 * @param value - `ts_code` 或裸码。
 * @returns 六位代码；形状不符时 undefined。
 */
export function bareCodeOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const code = value.split('.')[0]?.trim() ?? '';
  return BARE.test(code) ? code : undefined;
}
