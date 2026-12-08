// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 湖内 symbol 与 wire symbol 的互转。
 *
 * 湖把标的当单个路径段与 5 段 series id 的一段（`paths.ts` 拒绝 `/` 与 `:`），所以
 * 落盘的 symbol 是 percent-encoded（ccxt 的 `BTC/USDT` → `BTC%2FUSDT`）。HTTP 契约
 * 与界面用原始写法：请求体里的标的进 Intent 前编码，读接口出去前解码。
 *
 * @module dsh-invest/host/lake/symbol-wire
 */

/** 原始符号 → 湖内写法。 */
export function lakeSymbolOf(symbol: string): string {
  return encodeURIComponent(symbol);
}

/** 湖内写法 → 原始符号；不是合法编码时原样返回。 */
export function wireSymbolOf(symbol: string): string {
  try {
    return decodeURIComponent(symbol);
  } catch {
    return symbol;
  }
}
