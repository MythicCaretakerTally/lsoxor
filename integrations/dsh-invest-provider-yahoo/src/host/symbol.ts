// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的写法 → Yahoo 符号。
 *
 * Yahoo 的符号带市场后缀（`0700.HK` / `600519.SS` / `AAPL`），而仓库里其它源用
 * `hk00700` / `sh600519`。这里只做无歧义的转换：**裸数字一律不猜** —— 猜错的表现是
 * 悄悄看到另一只票的曲线，而不会报错。
 *
 * @module dsh-invest-provider-yahoo/host/symbol
 */

import type { YahooMarket } from '../shared/descriptor.ts';

/** 美股符号：字母开头，允许数字、点、连字符。 */
const US_SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;

/** 港股：`hk00700`。 */
const HK_PREFIXED = /^hk(\d{5})$/i;

/** 港股：`0700.HK` / `00700.HK`。 */
const HK_SUFFIXED = /^(\d{4,5})\.HK$/i;

/** A 股：`sh600519` / `sz000001`。 */
const CN_PREFIXED = /^(sh|sz)(\d{6})$/i;

/** A 股：`600519.SS` / `000001.SZ`。 */
const CN_SUFFIXED = /^(\d{6})\.(SS|SZ)$/i;

/** 日股：`7203.JP` / `7203.T` / `jp7203`。 */
const JP_CODE = /^(?:jp)?(\d{4})(?:\.(?:JP|T))?$/i;

/** 印度股：`INFY.IN` / `INFY.NS` / `INFY.BO`。 */
const IN_CODE = /^([A-Z0-9][A-Z0-9&-]{0,19})(?:\.(IN|NS|BO))?$/i;

/** 韩股：`005930.KS` / `005930.KQ` / `kr005930`。 */
const KR_CODE = /^(?:kr)?(\d{6})(?:\.(KS|KQ))?$/i;

/** 台股：`2330.TW` / `2330.TWO` / `tw2330`。 */
const TW_CODE = /^(?:tw)?(\d{4,6})(?:\.(TW|TWO))?$/i;

/**
 * 港股代码补齐到 4 位。
 * @param digits - 纯数字代码。
 * @returns `0700` 这种 4 位写法。
 */
function hkCodeOf(digits: string): string {
  const value = Number.parseInt(digits, 10);
  return String(value).padStart(4, '0');
}

/**
 * 归一化一个标的。
 * @param market - 这个 venue 的市场。
 * @param raw - 用户输入（可带 `YAHOO:` 前缀）。
 * @returns Yahoo 符号；写法不属于该市场时 undefined。
 */
export function yahooSymbolOf(market: YahooMarket, raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = colon < 0 ? trimmed : trimmed.slice(colon + 1).trim();

  if (market === 'us') {
    const text = body.toUpperCase();
    const symbol = text.endsWith('.US') ? text.slice(0, -3) : text;
    return US_SYMBOL.test(symbol) ? symbol : undefined;
  }

  if (market === 'hk') {
    const prefixed = HK_PREFIXED.exec(body);
    if (prefixed !== null) return `${hkCodeOf(prefixed[1]!)}.HK`;
    const suffixed = HK_SUFFIXED.exec(body);
    if (suffixed !== null) return `${hkCodeOf(suffixed[1]!)}.HK`;
    return undefined;
  }

  if (market === 'jp') {
    const match = JP_CODE.exec(body);
    return match === null ? undefined : `${match[1]!}.T`;
  }

  if (market === 'in') {
    const match = IN_CODE.exec(body);
    if (match === null) return undefined;
    const suffix = (match[2] ?? 'NS').toUpperCase();
    // 裸数字代码不猜 NSE/BSE；带 .BO 或 .NS 才认。
    if (match[2] === undefined && /^\d/u.test(match[1]!)) return undefined;
    return `${match[1]!.toUpperCase()}.${suffix === 'IN' ? 'NS' : suffix}`;
  }

  if (market === 'kr') {
    const match = KR_CODE.exec(body);
    return match === null ? undefined : `${match[1]!}.${(match[2] ?? 'KS').toUpperCase()}`;
  }

  if (market === 'tw') {
    const match = TW_CODE.exec(body);
    return match === null ? undefined : `${match[1]!}.${(match[2] ?? 'TW').toUpperCase()}`;
  }

  const prefixed = CN_PREFIXED.exec(body);
  if (prefixed !== null) {
    return `${prefixed[2]!}.${prefixed[1]!.toLowerCase() === 'sh' ? 'SS' : 'SZ'}`;
  }
  const suffixed = CN_SUFFIXED.exec(body);
  if (suffixed !== null) return `${suffixed[1]!}.${suffixed[2]!.toUpperCase()}`;
  return undefined;
}

/**
 * 这个 venue 的符号谓词。
 * @param market - 市场。
 * @returns 注册期抽样调用的纯函数。
 */
export function yahooAccepts(market: YahooMarket): (ticker: string) => boolean {
  return (ticker: string) => yahooSymbolOf(market, ticker) !== undefined;
}

/** 美股指数符号：`^GSPC` / `GSPC` / `YAHOO:^GSPC`；统一成 `^` 前缀。 */
export function yahooIndexSymbolOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim().toUpperCase();
  const bare = body.startsWith('^') ? body.slice(1) : body;
  return /^[A-Z0-9.]{1,10}$/u.test(bare) ? `^${bare}` : undefined;
}

/** 美股指数 venue 的符号谓词。 */
export function yahooIndexAccepts(ticker: string): boolean {
  return yahooIndexSymbolOf(ticker) !== undefined;
}

/** 全球指数后缀 → 当地时间。 */
export type YahooWorldIndexSuffix = 'JP' | 'HK' | 'UK' | 'DE' | 'FR' | 'US';

/**
 * 全球指数符号：内部写法带地区后缀（`N225.JP` / `HSI.HK`），Yahoo 用 `^` 前缀。
 * 地区后缀同时决定时钟，不能省略。
 * @param raw - 带地区后缀的指数代码。
 * @returns Yahoo 符号；没有合法后缀时 undefined。
 */
export function yahooWorldIndexSymbolOf(raw: string): string | undefined {
  const match = /^(?:YAHOO:)?([A-Z][A-Z0-9]*)\.(JP|HK|UK|DE|FR|US)$/iu.exec(raw.trim());
  if (match === null) return undefined;
  const code = match[1]!.toUpperCase();
  return `^${code === 'HSCEI' ? 'HSCE' : code}`;
}

/** 全球指数 venue 的符号谓词。 */
export function yahooWorldIndexAccepts(ticker: string): boolean {
  return yahooWorldIndexSymbolOf(ticker) !== undefined;
}
