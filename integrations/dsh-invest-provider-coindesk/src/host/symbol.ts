// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 加密交易对的归一化、币种别名与 venue 判定。
 *
 * 详情面板拿到的 `ticker` 有三种写法:
 *
 *  · `BTCUSDT`            —— 图表/自选的裸写法;
 *  · `BTC/USDT`           —— ccxt 的 unified symbol(永续还会带 `:USDT` 结算段);
 *  · `BINANCE:BTCUSDT`    —— 用户从别处粘进来的完整写法(理论上核心已经剥掉了
 *                            venue,但详情路由是可以被直接打 URL 的)。
 *
 * 三者对 CoinDesk 是同一只币。这里只回答「base 是什么」以及「标题提没提到它」,
 * 不构造任何上游请求 —— 通用新闻源没有按币种的端点。
 *
 * @module dsh-invest-provider-coindesk/host/symbol
 */

import { marketOfKey, type MarketFamily, type MarketKey } from 'dsh-invest/identity';

/** 交易对里的计价资产。长的优先(`FDUSD` 必须先于 `USD`)。 */
const QUOTES = [
  'FDUSD', 'PYUSD', 'USDD', 'USDP', 'USDT', 'USDC', 'BUSD', 'TUSD', 'IDRT', 'BIDR',
  'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'HKD', 'SGD',
  'KRW', 'INR', 'RUB', 'BRL', 'TRY', 'ZAR', 'NGN', 'UAH', 'PLN', 'RON', 'MXN', 'CZK',
  'BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'DOGE', 'ADA', 'TRX', 'AVAX', 'DOT', 'MATIC',
  'LTC', 'BCH', 'LINK', 'DAI',
] as const;

/** 长的报价后缀优先,否则 `BTCFDUSD` 会被切成 `BTCFD` + `USD`。 */
const QUOTES_BY_LENGTH = [...new Set(QUOTES)].sort((left, right) => right.length - left.length);

/** base 资产只认大写字母/数字:`BRK.B`、`700.HK` 这类代码在这里被排除。 */
const BASE_SHAPE = /^[A-Z0-9]{1,16}$/;

/** 计价资产同一形状。 */
const QUOTE_SHAPE = /^[A-Z0-9]{2,10}$/;

/** 六位纯数字是 A 股代码,不是加密交易对。 */
const A_SHARE_SHAPE = /^\d{6}$/;

/**
 * 图表侧 venue 的前缀。只在**不**破坏 ccxt 结算段的前提下剥。
 */
const VENUE_PREFIX = /^[A-Za-z][A-Za-z0-9_.-]{0,31}:/;

/** 归一化后的交易对。 */
export interface CryptoPair {
  /** 无分隔符的写法:`BTCUSDT`。 */
  readonly symbol: string;
  /** 基础资产:`BTC`。 */
  readonly base: string;
  /** 计价资产:`USDT`。 */
  readonly quote: string;
}

/** 从 `BINANCE:BTCUSDT` / `BINANCE:BTCUSDT` 里剥出交易对。 */
function stripVenuePrefix(ticker: string): string {
  const match = VENUE_PREFIX.exec(ticker);
  if (match === null) return ticker;
  const rest = ticker.slice(match[0].length);
  return rest === '' ? ticker : rest;
}

/** 解析一种已经是「裸」写法的交易对。 */
function parseBare(input: string): CryptoPair | undefined {
  const text = input.trim().toUpperCase();
  if (text === '' || A_SHARE_SHAPE.test(text)) return undefined;
  if (!/^[A-Z0-9/:._-]+$/.test(text)) return undefined;

  const slash = text.indexOf('/');
  if (slash >= 0) {
    if (text.indexOf('/', slash + 1) >= 0) return undefined;
    const base = text.slice(0, slash);
    // ccxt 的永续写法是 `BTC/USDT:USDT`;结算段不改变「这是哪只币」。
    const quote = (text.slice(slash + 1).split(':')[0] ?? '');
    if (!BASE_SHAPE.test(base) || !QUOTE_SHAPE.test(quote) || base === quote) return undefined;
    return { symbol: `${base}${quote}`, base, quote };
  }

  // 没有 `/` 时冒号只能是 venue/结算段;两者都不该走到这里。
  if (text.includes(':')) return undefined;
  if (text.includes('.')) return undefined;

  const quote = QUOTES_BY_LENGTH.find(
    (candidate) => text.length > candidate.length && text.endsWith(candidate),
  );
  if (quote === undefined) return undefined;
  const base = text.slice(0, text.length - quote.length);
  if (!BASE_SHAPE.test(base) || base === quote) return undefined;
  return { symbol: text, base, quote };
}

/**
 * 把用户/图表侧的 ticker 归一成交易对。
 *
 * 返回 undefined 就是「这不是加密交易对」——`AAPL`(没有计价后缀)、`700.HK`
 * (没有计价后缀)、`600519`(A 股六位数字)都在这里被拒。注意**不查行情**:
 * `FOOUSDT` 形状合法但没有挂牌,这是 provider 的 not-covered,不是 accepts 的事。
 *
 * @param ticker - 图表/路由给的标的原文。
 * @returns base/quote;不是加密交易对时 undefined。
 */
export function cryptoPairOf(ticker: string): CryptoPair | undefined {
  const raw = ticker.trim();
  if (raw === '' || raw.length > 64 || /\s/.test(raw)) return undefined;
  if (A_SHARE_SHAPE.test(raw)) return undefined;

  const direct = parseBare(raw);
  if (direct !== undefined) return direct;
  const stripped = stripVenuePrefix(raw);
  return stripped === raw ? undefined : parseBare(stripped);
}

/**
 * 币种别名分组。
 *
 * 只收「标题里真的会这么写」的常用名。分组而不是 `base → 名字` 的映射,是为了
 * 让 `XBT` 与 `BTC` 共用一组;搜索词永远包含 base 代码本身,所以别名表可以很小。
 */
const ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['BTC', 'XBT', 'Bitcoin'],
  ['ETH', 'Ethereum', 'Ether'],
  ['SOL', 'Solana'],
  ['XRP', 'Ripple', 'XRP Ledger'],
  ['BNB', 'Binance Coin', 'BNB Chain'],
  ['DOGE', 'Dogecoin'],
  ['ADA', 'Cardano'],
  ['LTC', 'Litecoin'],
  ['BCH', 'Bitcoin Cash'],
  ['LINK', 'Chainlink'],
  ['DOT', 'Polkadot'],
  ['AVAX', 'Avalanche'],
  ['TRX', 'Tron'],
  ['MATIC', 'Polygon'],
  ['TON', 'Toncoin', 'The Open Network'],
  ['SHIB', 'Shiba Inu'],
  ['SUI', 'Sui'],
  ['APT', 'Aptos'],
  ['NEAR', 'Near Protocol'],
  ['ATOM', 'Cosmos'],
  ['XLM', 'Stellar'],
  ['ALGO', 'Algorand'],
  ['FIL', 'Filecoin'],
  ['ETC', 'Ethereum Classic'],
  ['ARB', 'Arbitrum'],
  ['OP', 'Optimism'],
  ['UNI', 'Uniswap'],
  ['AAVE', 'Aave'],
  ['MKR', 'Maker', 'MakerDAO'],
  ['LDO', 'Lido'],
  ['INJ', 'Injective'],
  ['HYPE', 'Hyperliquid'],
  ['SEI', 'Sei'],
  ['TIA', 'Celestia'],
  ['RENDER', 'RNDR', 'Render'],
  ['HBAR', 'Hedera'],
  ['ICP', 'Internet Computer'],
  ['VET', 'VeChain'],
  ['FTM', 'Fantom'],
  ['SAND', 'The Sandbox'],
  ['MANA', 'Decentraland'],
  ['AXS', 'Axie Infinity'],
  ['CRO', 'Cronos'],
  ['USDT', 'Tether'],
  ['USDC', 'USD Coin'],
  ['DAI', 'Dai'],
  ['PEPE', 'Pepe'],
  ['WIF', 'dogwifhat'],
  ['BONK', 'Bonk'],
  ['JUP', 'Jupiter'],
  ['PYTH', 'Pyth'],
  ['WLD', 'Worldcoin'],
  ['STX', 'Stacks'],
  ['IMX', 'Immutable'],
  ['GRT', 'The Graph'],
  ['THETA', 'Theta'],
  ['EOS', 'Eos'],
  ['XTZ', 'Tezos'],
  ['FLOW', 'Flow'],
  ['KAS', 'Kaspa'],
  ['RUNE', 'THORChain'],
  ['OKB', 'OKB'],
  ['FDUSD', 'First Digital USD'],
  ['TUSD', 'TrueUSD'],
  ['BUSD', 'Binance USD'],
  ['LUNA', 'Terra'],
  ['LUNC', 'Terra Classic'],
  ['KCS', 'KuCoin Token'],
  ['1INCH', '1inch'],
  ['CRV', 'Curve'],
  ['COMP', 'Compound'],
  ['SNX', 'Synthetix'],
  ['ZEC', 'Zcash'],
  ['DASH', 'Dash'],
  ['XMR', 'Monero'],
  ['NEO', 'Neo'],
  ['IOTA', 'IOTA'],
  ['EGLD', 'MultiversX', 'Elrond'],
  ['CAKE', 'PancakeSwap'],
  ['RPL', 'Rocket Pool'],
  ['BLUR', 'Blur'],
  ['JTO', 'Jito'],
  ['STRK', 'Starknet'],
  ['DYDX', 'dYdX'],
  ['BGB', 'Bitget Token'],
  ['LEO', 'UNUS SED LEO'],
];

/** term(大写)→ 它所在的分组。 */
const ALIAS_INDEX = new Map<string, readonly string[]>();
for (const group of ALIAS_GROUPS) {
  for (const term of group) {
    const key = term.toUpperCase();
    if (!ALIAS_INDEX.has(key)) ALIAS_INDEX.set(key, group);
  }
}

/**
 * 正则缓存上限。
 *
 * 标题过滤是热路径，但缓存键来自 ticker（用户可输入任意市场代码），不封顶就是
 * 一条随「看过多少只币」单调增长的无界 memo。满了按插入顺序淘汰最早的条目。
 */
export const PATTERN_CACHE_LIMIT = 256;

/** 一个按工作区分桶的匹配器池。 */
export interface HeadlineMatcherPool {
  /** 取这个工作区自己的匹配器（同一个键返回同一个实例）。 */
  for(key: object): HeadlineMatcher;
}

/** 标题匹配器:正则缓存跟着它走,不挂在模块级。 */
export interface HeadlineMatcher {
  /** 标题是否提到这只币(不区分大小写,按词边界)。 */
  matches(title: string, base: string): boolean;
  /** 当前缓存条目数(测试/诊断用)。 */
  size(): number;
}

/**
 * 造一个标题匹配器。
 *
 * 缓存必须是**每个 provider 实例一份**:模块级 Map 会让同一进程里的测试、多个
 * provider 实例(或以不同配置重挂的同一个 provider)共享一份无界增长的 memo。
 * 上限仍是 {@link PATTERN_CACHE_LIMIT},按插入顺序淘汰最早的条目。
 * @param limit - 缓存条目上限;测试可以调小。
 * @returns 带独立缓存的匹配器。
 */
export function createHeadlineMatcher(limit: number = PATTERN_CACHE_LIMIT): HeadlineMatcher {
  const patterns = new Map<string, RegExp>();

  /** 转义 + 词边界:`BTC` 匹配 `BTC` / `BTC:` / `BTC?`,不匹配 `xbtc` / `BTCUSDT`。 */
  const patternOf = (term: string): RegExp => {
    const cached = patterns.get(term);
    if (cached !== undefined) return cached;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i');
    patterns.set(term, pattern);
    if (patterns.size > limit) {
      const oldest = patterns.keys().next();
      if (oldest.done !== true) patterns.delete(oldest.value);
    }
    return pattern;
  };

  return {
    matches(title: string, base: string): boolean {
      return termsFor(base).some((term) => patternOf(term).test(title));
    },
    size(): number {
      return patterns.size;
    },
  };
}

/**
 * 造一个按工作区分桶的匹配器池。
 *
 * 注册表里的 provider 是全局单例；缓存挂在实例上会让 A 工作区编译过的正则被
 * B 工作区命中。核心给每个工作区一份稳定的 `ports.fetchJson`（同工作区跨请求
 * 复用、换设置才换新对象），用它当 WeakMap 键即可隔离两个工作区，同时保留
 * 同一工作区内的缓存。
 * @param limit - 每个工作区的缓存上限。
 * @returns 匹配器池。
 */
export function createHeadlineMatcherPool(limit: number = PATTERN_CACHE_LIMIT): HeadlineMatcherPool {
  const byKey = new WeakMap<object, HeadlineMatcher>();
  return {
    for(key: object): HeadlineMatcher {
      let matcher = byKey.get(key);
      if (matcher === undefined) {
        matcher = createHeadlineMatcher(limit);
        byKey.set(key, matcher);
      }
      return matcher;
    },
  };
}

/**
 * 一只币在标题里可能出现的所有写法。
 *
 * 搜索词永远包含 base 代码;别名是增量的。`1000SHIB` 这类合约代码先剥掉乘数
 * 前缀再查别名(`SHIB` → Shiba Inu)。
 * @param base - 基础资产。
 * @returns 去重后的搜索词。
 */
export function termsFor(base: string): readonly string[] {
  const terms: string[] = [base];
  const stripped = base.replace(/^(1000|1M|1000000)/, '');
  if (stripped !== base) terms.push(stripped);
  for (const candidate of [...terms]) {
    const group = ALIAS_INDEX.get(candidate);
    if (group !== undefined) terms.push(...group);
  }
  const seen = new Set<string>();
  return terms.filter((term) => {
    const key = term.toUpperCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * 已知的加密 venue。
 *
 * 这份清单只用于「明确知道是加密」的快速判据;长尾 ccxt 交易所是运行时发现的
 * 开放集合(104 个 id,会随 ccxt 版本变),不可能在这里穷举,由
 * {@link isCryptoVenue} 的兜底分支处理。
 */
const CRYPTO_VENUES = new Set([
  'binance', 'binance-testnet', 'coinbase', 'hyperliquid',
  'okx', 'bybit', 'kraken', 'gate', 'bitfinex', 'bitstamp', 'kucoin', 'mexc',
  'bitget', 'htx', 'huobi', 'upbit', 'bithumb', 'gemini', 'poloniex', 'deribit',
  'bitmex', 'phemex', 'coinex', 'bingx', 'bitmart', 'lbank', 'whitebit',
  'cryptocom', 'crypto.com', 'ascendex', 'bitso', 'bitvavo', 'btcmarkets',
  'independentreserve', 'luno', 'valr', 'yellow', 'zb', 'probit', 'tidex',
  'latoken', 'digifinex', 'bigone', 'hitbtc', 'exmo', 'kuna', 'cex', 'bitflyer',
  'coincheck', 'zaif', 'btcturk', 'paribu', 'btse', 'bitrue', 'bitopro', 'max',
  'liquid', 'wavesexchange', 'dsx', 'coinfalcon', 'timex', 'tokocrypto', 'wazirx',
]);

/**
 * 明确**不是**加密的 venue(本仓库里会出现的股票/ETF/期货源)。
 *
 * 未知 id 按「可能是长尾加密交易所」处理;只有这份清单里的 id 会被排除。
 * 加一个新的股票源时把它补进来,否则 `BTCUSDT` 这种 ticker 会在它下面被认领。
 */
const NON_CRYPTO_VENUES = new Set([
  'tencent', 'eastmoney', 'sse', 'szse', 'fmp', 'longbridge',
  'ibkr', 'futu', 'tiger', 'alpaca', 'polygon', 'yahoo', 'stooq', 'nasdaq',
  'nyse', 'amex', 'hkex', 'cme', 'cboe', 'ice', 'shfe', 'dce', 'czce', 'cffex',
  'ine', 'gfex', 'lme',
]);

/**
 * venue 是不是加密市场。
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
  if (CRYPTO_VENUES.has(id)) return true;
  if (NON_CRYPTO_VENUES.has(id)) return false;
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
