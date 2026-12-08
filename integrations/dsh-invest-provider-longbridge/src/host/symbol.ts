// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥的标的写法、K 线周期与市场时区。
 *
 * 三件事放在一起是因为它们共享同一个前缀:`700.HK` 的 `.HK` 既决定合法性,也
 * 决定用 `Asia/Hong_Kong` 去把 `to` 折成请求里的 `YYYYMMDD`/`HHMM`。分开写会
 * 出现「港股用了美东日期」这种只在跨日窗口才暴露的错。
 *
 * @module dsh-invest-provider-longbridge/host/symbol
 */

/** 标的写法不合法(空、缺市场后缀、形状不对)。 */
export class LongbridgeSymbolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LongbridgeSymbolError';
  }
}

/**
 * 合法标的:`代码.市场`。
 *
 * 代码允许字母/数字/点/连字符(美股有 `BRK.B.US` 这种),总长截到 20 ——
 * 与 `dsh-longbridge` 0.1.0 的符号校验同一档严格度,
 * 但多认 `SG` 与点号:长桥的 `Market` 枚举本身就有 SG。
 */
const SYMBOL_PATTERN = /^[A-Z0-9][A-Z0-9.-]{0,19}\.(?:HK|US|SG)$/;

/** 一个市场的时区。 */
const MARKET_TIMEZONES: Readonly<Record<string, string>> = {
  HK: 'Asia/Hong_Kong',
  US: 'America/New_York',
  SG: 'Asia/Singapore',
};

/**
 * 规整一个标的。
 *
 * 接受图表写法(`LONGBRIDGE:700.HK`)、带前缀的 `LONGBRIDGE:700.HK` 与裸
 * `700.HK`;统一大写。**不猜市场** —— 用户写 `700` 时补 `.HK` 看似方便,实际会
 * 把「写错了」变成「悄悄看错了另一只票」。
 * @param raw - 原始输入。
 * @returns 规整后的 `700.HK`。
 * @throws {LongbridgeSymbolError} 形状不合法。
 */
export function normalizeLongbridgeSymbol(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') throw new LongbridgeSymbolError('证券代码不能为空。');
  // 只剥第一个冒号之前的部分:标的自身不含冒号。
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim().toUpperCase();
  if (!SYMBOL_PATTERN.test(body)) {
    throw new LongbridgeSymbolError(
      `无效的长桥证券代码 "${raw}":请使用 代码.市场 格式,例如 700.HK / AAPL.US。`,
    );
  }
  return body;
}

/** 一个标的属于哪个市场(时区来自后缀)。 */
export function marketOfSymbol(symbol: string): { readonly market: string; readonly timeZone: string } {
  const market = symbol.slice(symbol.lastIndexOf('.') + 1);
  const timeZone = MARKET_TIMEZONES[market];
  if (timeZone === undefined) {
    throw new LongbridgeSymbolError(`长桥不支持的市场后缀:${symbol}`);
  }
  return { market, timeZone };
}

/** 周期描述:上游 id、毫秒宽度、是否分钟级。 */
export interface PeriodInfo {
  /** 长桥 `Period` 枚举的数值(`Day = 1000`,见官方 docs 的 `quote/objects`)。 */
  readonly period: number;
  readonly ms: number;
  readonly intraday: boolean;
}

const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * Vela 周期 → 长桥 `Period`。
 *
 * 数值来自官方文档的枚举表(1/2/3/5/10/15/20/30/45/60/120/180/240 分钟、
 * 1000 日、2000 周、3000 月、3500 季、4000 年)。Vela 的 `'D'/'W'/'M'` 对应
 * 1000/2000/3000。
 */
export const PERIODS: Readonly<Record<string, PeriodInfo>> = {
  '1': { period: 1, ms: MINUTE, intraday: true },
  '2': { period: 2, ms: 2 * MINUTE, intraday: true },
  '3': { period: 3, ms: 3 * MINUTE, intraday: true },
  '5': { period: 5, ms: 5 * MINUTE, intraday: true },
  '10': { period: 10, ms: 10 * MINUTE, intraday: true },
  '15': { period: 15, ms: 15 * MINUTE, intraday: true },
  '20': { period: 20, ms: 20 * MINUTE, intraday: true },
  '30': { period: 30, ms: 30 * MINUTE, intraday: true },
  '45': { period: 45, ms: 45 * MINUTE, intraday: true },
  '60': { period: 60, ms: 60 * MINUTE, intraday: true },
  '120': { period: 120, ms: 120 * MINUTE, intraday: true },
  '180': { period: 180, ms: 180 * MINUTE, intraday: true },
  '240': { period: 240, ms: 240 * MINUTE, intraday: true },
  D: { period: 1000, ms: DAY, intraday: false },
  W: { period: 2000, ms: 7 * DAY, intraday: false },
  M: { period: 3000, ms: 31 * DAY, intraday: false },
};

/**
 * 查一个 Vela 周期的长桥参数。
 * @param timeframe - Vela 周期。
 * @returns 周期参数。
 * @throws {Error} 不支持的周期(正常情况下 HostFeed 已经按 `timeframes` 挡过)。
 */
export function periodOf(timeframe: string): PeriodInfo {
  const info = PERIODS[timeframe];
  if (info === undefined) throw new Error(`长桥不支持周期 ${timeframe}`);
  return info;
}

/** 市场本地时钟:日期 `YYYYMMDD` 与分钟 `HHMM`(长桥历史 K 线请求的写法)。 */
export interface MarketClock {
  readonly date: string;
  readonly minute: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * 把一个瞬时折成**市场本地**的日期与分钟。
 *
 * 必须用市场时区而不是 UTC:美股盘后 20:00 ET 已经是 UTC 次日,用 UTC 日期会
 * 把窗口整体推后一天,表现是「往前拖一天,回来的还是同一天」。
 * @param symbol - 长桥标的(后缀决定时区)。
 * @param at - epoch 毫秒。
 * @returns `YYYYMMDD` 与 `HHMM`。
 */
export function marketClock(symbol: string, at: number): MarketClock {
  const { timeZone } = marketOfSymbol(symbol);
  const parts = formatterOf(timeZone).formatToParts(new Date(at));
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  // `h23` 在部分 ICU 版本里仍会给 24;归一到 00。
  const hour = read('hour') === '24' ? '00' : read('hour');
  return {
    date: `${read('year')}${read('month')}${read('day')}`,
    minute: `${hour}${read('minute')}`,
  };
}
