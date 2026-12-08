/**
 * 合并身份之后的 ticker 语法。
 *
 * 现货与 USDⓈ-M 永续在 Binance 用同一套 symbol（`BTCUSDT`），单看 ticker 分不出来；
 * 而旧 `Venue.bars` 只有 ticker、没有市场轴。行情面因此把**市场键写进 ticker**：
 * 线性永续是 `<marketKey>:<symbol>`（`linear-usdt:BTCUSDT`），调用 Binance futures
 * API 前再摘掉前缀。这样完整的 instrument 就是 `BINANCE:linear-usdt:BTCUSDT`，
 * 现货 `BINANCE:BTCUSDT` 与 COIN-M `BINANCE:BTCUSD_PERP` 各自唯一。
 *
 * 不用后缀（`.P`）：后缀会和真实 symbol 的尾部混在一起，`symbol.endsWith('.P')`
 * 这种判断在大小写与带空格的手写输入上都不稳；市场键放前面是显式的。
 *
 * @module dsh-invest-provider-binance/shared/market
 */

import { marketKey, marketOfKey } from 'dsh-invest/identity';
import type { MarketKey } from 'dsh-invest';

/** 现货市场键。 */
export const SPOT_MARKET = marketKey('spot');

/** 线性 USDⓈ-M 永续市场键（`perp` + `linear/USDT`）。 */
export const LINEAR_MARKET = marketKey('perp', { margin: 'linear', settle: 'USDT' });

/** 反向 COIN-M 永续市场键（`perp` + `inverse/BTC`）。 */
export const INVERSE_MARKET = marketKey('perp', { margin: 'inverse', settle: 'BTC' });

/** 线性永续的行情面前缀；上游不认它。 */
export const LINEAR_PREFIX = `${LINEAR_MARKET}:`;

/** Binance 自己的 COIN-M 写法：`BASEUSD_PERP` 或 `BASEUSD_YYMMDD`。 */
const INVERSE_SYMBOL = /^[A-Z0-9]+_(?:PERP|\d{6})$/;

/**
 * 线性永续的**上游/规范写法**：`BTC/USDT:USDT`（结算段）或旧 `_PERP`。
 * 裸 `BTCUSDT` 分不出现货/永续，不在谓词里猜。
 */
export function isPerpTicker(ticker: string): boolean {
  const text = ticker.trim().toUpperCase();
  if (text === '') return false;
  if (text.includes('_PERP')) return true;
  const [pair = '', settle = ''] = text.split(':');
  if (!pair.includes('/') || settle === '') return false;
  const quote = (pair.split('/')[1] ?? '').split('-')[0] ?? '';
  return settle.split('-')[0] === quote && quote !== '';
}

/** 反向永续：DAPI 的 `BASEUSD_PERP`/`BASEUSD_YYMMDD`，或 `BASE/USD:BASE`。 */
export function isInverseTicker(ticker: string): boolean {
  const text = ticker.trim().toUpperCase();
  if (text === '') return false;
  if (INVERSE_SYMBOL.test(text)) return true;
  const [pair = '', settle = ''] = text.split(':');
  if (!pair.includes('/') || settle === '') return false;
  const quote = (pair.split('/')[1] ?? '').split('-')[0] ?? '';
  return settle.split('-')[0] !== quote;
}

/** 现货：既不是线性也不是反向的裸写法（`BTCUSDT` / `BTC/USDT`）。 */
export function isSpotTicker(ticker: string): boolean {
  return !isPerpTicker(ticker) && !isInverseTicker(ticker);
}

/** 报价资产。长的在前：`FDUSD` 必须先于 `USD`，否则会切错币种。 */
const QUOTE_ASSETS = [
  'FDUSD', 'USDT', 'USDC', 'TUSD', 'BUSD', 'DAI',
  'BTC', 'ETH', 'BNB',
  'EUR', 'TRY', 'BRL', 'ARS', 'ZAR', 'GBP', 'AUD', 'JPY', 'RUB', 'UAH', 'NGN',
  'PLN', 'RON', 'MXN', 'CZK', 'IDRT', 'BIDR', 'USD',
] as const;

const QUOTES_BY_LENGTH = [...QUOTE_ASSETS].sort((left, right) => right.length - left.length);

/** `BTCUSDT` → `{ base: 'BTC', quote: 'USDT' }`；拆不出时 undefined，不猜。 */
function pairOfSymbol(symbol: string): { readonly base: string; readonly quote: string } | undefined {
  const upper = symbol.trim().toUpperCase();
  const quote = QUOTES_BY_LENGTH.find((one) => upper.length > one.length && upper.endsWith(one));
  if (quote === undefined) return undefined;
  return { base: upper.slice(0, upper.length - quote.length), quote };
}

/**
 * 上游 ticker → 行情面/交易面共用的**规范标的**。
 *
 * 三个市场各一种形状：
 *  · 现货：`BASE/QUOTE`（`BTC/USDT`）
 *  · USDⓈ-M：`BASE/QUOTE:QUOTE`（`BTC/USDT:USDT`，结算币自证）
 *  · 反向永续：`BASE/USD:BASE`（`BTC/USD:BTC`，结算币是基础币）
 * 已经是规范形状时原样返回（大小写归一）；认不出返回 undefined。
 * @param market - 这个标的属于哪个市场。
 * @param ticker - 上游写法、旧写法或已规范写法。
 * @returns 规范标的。
 */
export function canonicalSymbolOf(market: MarketKey, ticker: string): string | undefined {
  const raw = ticker.trim().toUpperCase();
  if (raw === '') return undefined;
  if (market === INVERSE_MARKET) {
    if (isInverseTicker(raw)) return binanceCoinmInstrument(raw);
    const [pair = '', settle = ''] = raw.split(':');
    const [base = '', quote = ''] = pair.split('/');
    if (base === '' || quote === '') return undefined;
    const expiry = settle.split('-')[1];
    return expiry === undefined || expiry === '' ? `${base}/${quote}:${base}` : `${base}/${quote}:${base}-${expiry}`;
  }
  const [pair = '', settle = ''] = raw.split(':');
  if (pair.includes('/')) {
    const [base = '', quote = ''] = pair.split('/');
    if (base === '' || quote === '') return undefined;
    if (market === SPOT_MARKET) return `${base}/${quote}`;
    const spec = settle.split('-')[0] ?? '';
    return `${base}/${quote}:${spec === '' ? quote : spec}`;
  }
  const parsed = pairOfSymbol(pair);
  if (parsed === undefined) return undefined;
  const spec = settle.split('-')[0] ?? '';
  if (market === SPOT_MARKET) return `${parsed.base}/${parsed.quote}`;
  return `${parsed.base}/${parsed.quote}:${spec === '' ? parsed.quote : spec}`;
}

/**
 * 结构化标的 → **上游**认的 symbol。
 *
 * 市场由 `contract.margin` 决定，ticker 只放源侧写法；不再从 ticker 前缀反推市场。
 * @param series - 至少要有 `symbol`；反向永续还要 `contract.margin`。
 * @returns 上游 symbol。
 */
export function upstreamSymbolOf(series: {
  readonly symbol: string;
  readonly contract?: { readonly margin?: string };
}): string {
  const text = series.symbol.trim();
  if (series.contract?.margin === 'inverse') return binanceCoinmSymbol(text);
  return (text.split(':')[0] ?? '').replace(/[/-]/g, '').toUpperCase();
}

/**
 * 结构化身份 → 上游 symbol。
 * @param ref - `{ ticker, market }`；market 决定合约形态。
 * @returns 上游连写 symbol。
 */
export function upstreamTickerOf(ref: { readonly ticker: string; readonly market?: string }): string {
  const market = ref.market === undefined ? undefined : marketOfKey(ref.market);
  return upstreamSymbolOf({
    symbol: ref.ticker,
    ...(market?.contract === undefined ? {} : { contract: market.contract }),
  });
}

/**
 * 一次读的市场：只读结构化 `family`/`contract`。
 * @param series - 订阅/历史查询的结构化身份。
 * @returns 规范市场键。
 */
export function marketOfSeries(series: {
  readonly family: string;
  readonly contract?: { readonly margin?: string; readonly settle?: string };
}): MarketKey {
  if (series.family === 'perp') {
    return series.contract?.margin === 'inverse' ? INVERSE_MARKET : LINEAR_MARKET;
  }
  return SPOT_MARKET;
}

/** DAPI 的原生合约符号（已经带 `_PERP` / `_YYMMDD` 时原样保留）。 */
const DAPI_SYMBOL = /^[A-Z0-9]+_(?:PERP|\d{6})$/;

/**
 * 交易面的标的 → DAPI 合约符号。
 *
 * ccxt 的 binancecoinm 用 `BTC/USD:BTC`（永续）与 `BTC/USD:BTC-250328`（交割）；
 * DAPI 用 `BTCUSD_PERP` / `BTCUSD_250328`。已经写好的 DAPI 符号原样返回，
 * 调用方不必判断当前是哪一种。
 * @param ticker - 交易面 ticker（ccxt 形式）或 DAPI 符号。
 * @returns 上游 `dapi` 认的符号；认不出时尽力拼一个（可能是空串）。
 */
export function binanceCoinmSymbol(ticker: string): string {
  const stripped = ticker.trim().toUpperCase();
  if (stripped === '') return '';
  if (DAPI_SYMBOL.test(stripped)) return stripped;
  const [pair = '', settle = ''] = stripped.split(':');
  const compact = pair.replace(/[/_-]/g, '');
  if (compact === '') return stripped;
  const [, expiry] = settle.split('-');
  return expiry === undefined || expiry === '' ? `${compact}_PERP` : `${compact}_${expiry}`;
}

/**
 * DAPI 合约符号 → 交易面的标的。
 *
 * 与 ccxt 的 binancecoinm 约定一致（结算币是基础币）：`BTCUSD_PERP` → `BTC/USD:BTC`。
 * 认不出的符号原样返回，不编一个看似合理的 base/quote。
 * @param symbol - `dapi` 的合约符号。
 * @returns 交易面标的。
 */
export function binanceCoinmInstrument(symbol: string): string {
  const match = /^(.*)USD(?:_(PERP|\d{6}))?$/.exec(symbol.toUpperCase());
  const base = match?.[1] ?? '';
  if (base === '') return symbol;
  const expiry = match?.[2];
  return `${base}/USD:${base}${expiry === undefined || expiry === 'PERP' ? '' : `-${expiry}`}`;
}



/**
 * 交易面标的 → base/quote。
 *
 * 三种写法都认：`BTC/USDT`、`BTC/USDT:USDT`（结算段不参与）、`BTCUSDT`（连写）、
 * `BTC/USD:BTC`（反向）。手续费折算只要 base/quote，不该各自 `split('/')` ——
 * 带结算段时那样会得到 `quote='USDT:USDT'`。
 * @param ticker - 交易面 ticker。
 * @returns base/quote；认不出时 undefined。
 */
export function baseQuoteOf(ticker: string): { readonly base: string; readonly quote: string } | undefined {
  const canonical = canonicalSymbolOf(SPOT_MARKET, ticker);
  if (canonical === undefined) return undefined;
  const [base = '', quote = ''] = canonical.split('/');
  if (base === '' || quote === '') return undefined;
  return { base, quote };
}
