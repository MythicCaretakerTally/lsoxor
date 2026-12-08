// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 加密交易对归一化与标题匹配。
 *
 * 面板把 Vela 标的拆成 `(venue, ticker)` 之后才交给 provider,而 ticker 的写法
 * 随 venue 变:`BTCUSDT`(Binance)、`BTC/USDT`(CCXT)、`BINANCE:BTCUSDT`
 * (用户/测试直接拼的)。The Block 的 RSS 只给标题,没有币种字段,所以这里做两件事:
 *
 * 1. 把 ticker 折成一个 `BASEQUOTE` 交易对,再取 base 资产;
 * 2. 用 base 资产 + 别名(全名)去匹配标题,大小写不敏感、按词边界。
 *
 * **拒绝** 6 位数字 A 股(`600519`)、带点的代码(`700.HK` / `000001.SZ`)与
 * 没有报价后缀的 `AAPL`:它们不是加密交易对,拿全站加密新闻去套是错的。
 *
 * @module dsh-invest-provider-theblock/host/symbol
 */

import { marketOfKey, type MarketFamily, type MarketKey } from 'dsh-invest/identity';
import { CRYPTO_VENUES, NON_CRYPTO_VENUES, QUOTE_ASSETS } from '../shared/descriptor.ts';

/** 报价后缀按长度降序;`USDC` 必须先于 `USD`。 */
const QUOTES_BY_LENGTH = [...QUOTE_ASSETS].sort((left, right) => right.length - left.length);

/** venue 集合(小写);`accepts` 每次只做一次 O(1) 查表。 */
const CRYPTO_VENUE_SET = new Set(CRYPTO_VENUES.map((one) => one.toLowerCase()));
const NON_CRYPTO_VENUE_SET = new Set(NON_CRYPTO_VENUES.map((one) => one.toLowerCase()));

/** base 资产:字母/数字,2–15 位。纯数字由调用方另外拒绝。 */
const BASE_SHAPE = /^[A-Z0-9]{2,15}$/;

/** 6 位 A 股代码(可能带交易所后缀)。 */
const A_SHARE_SHAPE = /^\d{6}(?:\.(?:SH|SZ|SS|BJ))?$/;

/** 图表侧 venue 前缀(`BINANCE:` / `BINANCE:`)。 */
const VENUE_PREFIX = /^[A-Za-z][A-Za-z0-9_.-]{0,31}:/;

/** ticker 允许的字符集;名字/空格/中文都在这里被拒。 */
const TICKER_CHARS = /^[A-Z0-9/:._-]+$/;

/**
 * 全名别名。
 *
 * 标题里通常写全名而不是代码(`Bitcoin` / `Ethereum`),只按 `BTC` / `ETH`
 * 匹配会漏掉大部分文章。别名与 base 代码一起参与匹配。
 *
 * 只放**足够独特**的名字;`BNB` 不映射到裸 `Binance`(那会命中每一条交易所新闻),
 * `NEAR` 这类本身是英文单词的代码只保留协议全名,避免把 "near $100k" 当新闻。
 */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  BTC: ['Bitcoin'],
  XBT: ['BTC', 'Bitcoin'],
  ETH: ['Ethereum', 'Ether'],
  SOL: ['Solana'],
  XRP: ['Ripple'],
  BNB: ['Binance Coin'],
  DOGE: ['Dogecoin'],
  ADA: ['Cardano'],
  AVAX: ['Avalanche'],
  DOT: ['Polkadot'],
  LINK: ['Chainlink'],
  LTC: ['Litecoin'],
  BCH: ['Bitcoin Cash'],
  TRX: ['Tron', 'TRON'],
  TON: ['Toncoin'],
  SUI: ['Sui'],
  APT: ['Aptos'],
  ARB: ['Arbitrum'],
  OP: ['Optimism'],
  MATIC: ['Polygon'],
  POL: ['Polygon'],
  SHIB: ['Shiba Inu'],
  PEPE: ['Pepe'],
  UNI: ['Uniswap'],
  ATOM: ['Cosmos'],
  NEAR: ['NEAR Protocol'],
  FIL: ['Filecoin'],
  ETC: ['Ethereum Classic'],
  XLM: ['Stellar'],
  ALGO: ['Algorand'],
  AAVE: ['Aave'],
  MKR: ['Maker'],
  LDO: ['Lido'],
  JUP: ['Jupiter'],
  WIF: ['dogwifhat'],
  INJ: ['Injective'],
  SEI: ['Sei'],
  TIA: ['Celestia'],
  RUNE: ['THORChain'],
  FET: ['Fetch.ai'],
  RNDR: ['Render'],
  GRT: ['The Graph'],
  IMX: ['Immutable'],
  STX: ['Stacks'],
  HBAR: ['Hedera'],
  ICP: ['Internet Computer'],
  VET: ['VeChain'],
  SAND: ['The Sandbox'],
  MANA: ['Decentraland'],
  AXS: ['Axie Infinity'],
  EOS: ['EOS'],
  XMR: ['Monero'],
  ZEC: ['Zcash'],
  DASH: ['Dash'],
  CRV: ['Curve'],
  COMP: ['Compound'],
  SNX: ['Synthetix'],
  ENS: ['Ethereum Name Service'],
  HYPE: ['Hyperliquid'],
  FTM: ['Fantom'],
  CRO: ['Cronos'],
  BONK: ['Bonk'],
  WLD: ['Worldcoin'],
  PYTH: ['Pyth'],
  JTO: ['Jito'],
  STRK: ['Starknet'],
  DYDX: ['dYdX'],
  KAS: ['Kaspa'],
  XTZ: ['Tezos'],
  FLOW: ['Flow'],
  THETA: ['Theta'],
  EGLD: ['MultiversX', 'Elrond'],
  CAKE: ['PancakeSwap'],
  RPL: ['Rocket Pool'],
  BLUR: ['Blur'],
  '1INCH': ['1inch'],
  NEO: ['Neo'],
  IOTA: ['IOTA'],
  LUNA: ['Terra'],
  LUNC: ['Terra Classic'],
  KCS: ['KuCoin Token'],
  BGB: ['Bitget Token'],
  LEO: ['UNUS SED LEO'],
  USDT: ['Tether'],
  USDC: ['USD Coin'],
  DAI: ['Dai'],
};

/** 标题匹配用的词边界:前后不能是字母/数字。 */
function isWordChar(value: string | undefined): boolean {
  return value !== undefined && /[a-z0-9]/i.test(value);
}

/** base 资产是否合法(排除纯数字与超长串)。 */
function isBase(value: string): boolean {
  return BASE_SHAPE.test(value) && !/^\d+$/.test(value);
}

/** 报价资产是否在已知集合里。 */
function isQuote(value: string): boolean {
  return QUOTES_BY_LENGTH.includes(value);
}

/**
 * 把一个 ticker 归一化成 `BASEQUOTE`。
 *
 * 接受 `BTCUSDT`、`BTC/USDT`、`BTC-USDT`、`BINANCE:BTCUSDT` 与
 * `BINANCE:BTC/USDT`;其余(6 位 A 股、`700.HK`、`AAPL`、空串)返回 undefined。
 * **不做网络校验**:符号是否在 The Block 的标题里出现由标题匹配决定。
 *
 * @param raw - 图表侧 ticker 原文。
 * @returns 归一化后的交易对;不是加密交易对时 undefined。
 */
export function cryptoPairOf(raw: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > 128 || /\s/.test(trimmed)) return undefined;

  const direct = parseBare(trimmed);
  if (direct !== undefined) return direct;

  // `BINANCE:BTCUSDT` / `BINANCE:BTCUSDT`:剥掉前缀再试一次。
  // 只在直接解析失败后剥,否则 `BTC/USDT:USDT` 的结算段会被当成 venue 前缀。
  const stripped = trimmed.replace(VENUE_PREFIX, '');
  if (stripped === trimmed || stripped === '') return undefined;
  return parseBare(stripped);
}

/** 解析没有 venue 前缀的 ticker。 */
function parseBare(input: string): string | undefined {
  const body = input.trim().toUpperCase();
  if (body === '' || !TICKER_CHARS.test(body)) return undefined;

  // A 股 / 美股/港股代码:不是加密交易对,先拒掉,避免 600519 命中某个报价后缀。
  if (A_SHARE_SHAPE.test(body)) return undefined;

  const slash = body.indexOf('/');
  if (slash >= 0) {
    if (body.indexOf('/', slash + 1) >= 0) return undefined;
    const base = body.slice(0, slash);
    // ccxt 的永续写法是 `BTC/USDT:USDT`;结算段不改变「这是哪只币」。
    const quote = body.slice(slash + 1).split(':')[0] ?? '';
    if (!isBase(base) || !isQuote(quote) || base === quote) return undefined;
    return `${base}${quote}`;
  }

  // 没有 `/` 时,冒号只能是 venue/结算段,点只能是股票代码 —— 都不认。
  if (body.includes(':') || body.includes('.')) return undefined;

  if (body.includes('-')) {
    // CCXT 的另一种写法 `BTC-USDT`;只接受恰好两段。
    const parts = body.split('-');
    if (parts.length !== 2) return undefined;
    const [base, quote] = parts;
    if (base === undefined || quote === undefined) return undefined;
    if (!isBase(base) || !isQuote(quote) || base === quote) return undefined;
    return `${base}${quote}`;
  }

  // 连写:`BTCUSDT` / `1000SHIBUSDT`。报价后缀必须比整个串短。
  for (const quote of QUOTES_BY_LENGTH) {
    if (body.length <= quote.length || !body.endsWith(quote)) continue;
    const base = body.slice(0, body.length - quote.length);
    if (isBase(base) && base !== quote) return `${base}${quote}`;
  }
  return undefined;
}

/**
 * 交易对的 base 资产:`BTCUSDT` → `BTC`。
 * @param pair - {@link cryptoPairOf} 的输出。
 * @returns base 资产;找不到报价后缀时 undefined。
 */
export function baseAssetOf(pair: string): string | undefined {
  for (const quote of QUOTES_BY_LENGTH) {
    if (pair.length > quote.length && pair.endsWith(quote)) {
      return pair.slice(0, pair.length - quote.length);
    }
  }
  return undefined;
}

/**
 * 标题里是否出现这个 base 资产(代码或全名)。
 *
 * 词边界匹配:`BTC` 不会命中 `BTCUSDT` 这种连写,也不会命中 `abtc`;`Sui`
 * 不会命中 `suit`。中文标题不适用于 The Block(英文站),所以这里只按 ASCII
 * 词边界判断。
 *
 * @param title - 标题原文。
 * @param base - base 资产(大写)。
 * @returns 命中时为 true。
 */
export function titleMatches(title: string, base: string): boolean {
  const haystack = title.toLowerCase();
  const seen = new Set<string>();
  const terms: string[] = [];
  const add = (term: string): void => {
    const key = term.toLowerCase();
    if (key === '' || seen.has(key)) return;
    seen.add(key);
    terms.push(key);
  };

  add(base);
  // 合约代码带乘数前缀(`1000SHIB` / `1MBABYDOGE`);别名表按真实币种建。
  const stripped = base.replace(/^(1000|1M|1000000)/, '');
  if (stripped !== base) add(stripped);
  for (const candidate of [base, stripped]) {
    for (const alias of ALIASES[candidate] ?? []) add(alias);
  }

  for (const term of terms) {
    let from = 0;
    while (from <= haystack.length - term.length) {
      const at = haystack.indexOf(term, from);
      if (at < 0) break;
      const before = at === 0 ? undefined : haystack[at - 1];
      const after = haystack[at + term.length];
      if (!isWordChar(before) && !isWordChar(after)) return true;
      from = at + 1;
    }
  }
  return false;
}

/**
 * venue 是否可能属于加密市场。
 *
 * 正向清单覆盖核心/curated 的交易所;ccxt 的长尾 id 是开放集合,所以未知 id
 * 只在**不是**已知传统市场时按候选处理 —— 实际判据还有 `cryptoPairOf(ticker)`
 * (见 provider 的 `accepts`),`AAPL` / `600519` 在那里仍然会被拒。
 * @param venue - 图表侧 venue(大小写不敏感)。
 * @returns 可能属于加密市场时为 true。
 */
export function isCryptoVenue(venue: string): boolean {
  const id = venue.trim().toLowerCase();
  if (id === '') return false;
  if (CRYPTO_VENUE_SET.has(id)) return true;
  if (NON_CRYPTO_VENUE_SET.has(id)) return false;
  return true;
}

/**
 * 资讯场景的平面：现货 / 永续。
 *
 * 资讯按资产而不是按市场，但两个平面的候选不混。
 *
 * **先读结构**：`family`（或由规范市场键解出的 family）就是答案。只有旧目标
 * （详情路由可被直接打 URL、第三方字符串没有市场轴）才回退到 ticker 形状：
 * 市场键前缀（`LINEAR-USDT:`）、`BASE/QUOTE:SETTLE` 结算段、DAPI 的 `_PERP`。
 * @param ticker - 图表侧 ticker；仅在缺结构时使用。
 * @param family - 市场家族；调用方已知时直传。
 * @param market - 规范市场键；没有 family 时用它解 family。
 * @returns `crypto:spot` / `crypto:perp`。
 */
export function cryptoPlaneOf(
  ticker: string,
  family?: MarketFamily,
  market?: MarketKey,
): 'crypto:spot' | 'crypto:perp' {
  const resolved = family ?? (market === undefined ? undefined : marketOfKey(market)?.family);
  if (resolved !== undefined) {
    return resolved === 'perp' || resolved === 'future' || resolved === 'option'
      ? 'crypto:perp'
      : 'crypto:spot';
  }
  const text = ticker.trim().toUpperCase();
  const perp = /^(?:LINEAR|INVERSE)-/u.test(text)
    || /\/[^:]*:[^:]+$/u.test(text)
    || /_PERP$/u.test(text);
  return perp ? 'crypto:perp' : 'crypto:spot';
}
