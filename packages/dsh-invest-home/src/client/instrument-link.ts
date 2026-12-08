// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { HomeOpenTarget } from '../shared/cards.ts';
/**
 * 热榜行 → 标的详情的身份映射。
 *
 * 榜单拿到的是「6 位代码 / 币种符号」，详情要 `venue:ticker`。这一层只做映射，
 * 不发请求、也不判断能不能打开 —— 打开动作由核心的详情面决定。
 *
 * @module dsh-invest-home/client/instrument-link
 */

/**
 * 6 位 A 股代码 → 可打开的标的。
 *
 * `market` 来自同花顺行（`sh` / `sz` / `bj`）。有它就拼 `tencent:<交易所><code>`
 * （腾讯的 fqkline 比东财 push2his 稳定，详情 tab 的东财 dataset 由核心归一）；
 * **没有就不猜交易所**，返回裸代码，由核心按目录解析成真实 venue + ticker。
 * @param code - 6 位代码。
 * @param market - 上游给的交易所。
 * @returns 结构化目标（`tencent:<exchange><code>` 或裸代码），或 undefined（不是 6 位代码）。
 */
export function aShareInstrumentOf(code: string, market?: string): HomeOpenTarget | undefined {
  const text = code.trim();
  if (!/^\d{6}$/.test(text)) return undefined;
  const exchange = market === 'sh' || market === 'sz' || market === 'bj' ? market : undefined;
  if (exchange === undefined) return { ticker: text };
  const ticker = `${exchange}${text}`;
  return { venue: 'tencent', ticker };
}

/**
 * 这些币没有 `USDT` 交易对（或本身是计价币），拼出来的 id 一定打不开。
 *
 * 其余币种也未必有 `USDT` 对：查不到时详情页画「未覆盖」，但名字与报价仍来自
 * 行数据，不会整页空白。这与行情页的加密货币榜同一口径。
 */
const STABLE_SYMBOLS: ReadonlySet<string> = new Set([
  'USDT', 'USDC', 'DAI', 'BUSD', 'TUSD', 'FDUSD', 'USDP', 'PYUSD', 'USDD', 'USDE',
]);

/**
 * CoinGecko 币种符号 → 可打开的标的。
 *
 * 只返回**裸符号**（`BTC`）：币种对哪家交易所有、计价币是不是 USDT，CoinGecko
 * 的排行行回答不了，所以不在这里拼 `binance:BTCUSDT` —— 由核心按目录解析。
 * 计价币本身（USDT/USDC…）不是可画的标的，返回 undefined。
 * @param symbol - 上游的币种代码（如 `btc`）。
 * @returns 裸符号的结构化目标；不合法或是计价币时 undefined。
 */
export function cryptoInstrumentOf(symbol: string): HomeOpenTarget | undefined {
  const text = symbol.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,15}$/.test(text) || STABLE_SYMBOLS.has(text)) return undefined;
  return { ticker: text };
}
