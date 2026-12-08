// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 老文档写法 → ccxt unified symbol。
 *
 * 核心原来的 Coinbase venue 用 `BTC-USD`、Hyperliquid 用 `BTC`;ccxt 的 `fetchOHLCV`
 * 认 `BTC/USD` 与 `BTC/USDC:USDC`。迁移后这些映射留在源这边,核心不知道任何
 * 交易所的符号规则。
 *
 * @module dsh-invest-provider-ccxt/host/ticker
 */

/** `BTC-USD` / `BTC/USD` / `btcusd` → `BTC/USD`。 */
export function coinbaseTicker(raw: string): string {
  return raw.trim().toUpperCase().replace(/-/g, '/');
}

/**
 * `BTC` → `BTC/USDC:USDC`(Hyperliquid 的线性永续)。
 *
 * 已经带 `/` 或 `:` 的写法原样保留:调用方可能直接用了 ccxt 的 unified symbol。
 */
export function hyperliquidTicker(raw: string): string {
  const ticker = raw.trim().toUpperCase();
  if (ticker === '' || ticker.includes('/') || ticker.includes(':')) return ticker;
  return `${ticker}/USDC:USDC`;
}
