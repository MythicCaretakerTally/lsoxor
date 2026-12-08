/**
 * 交易对 → 币种代码的归一化。
 *
 * 详情面板拿到的是图表侧的 ticker 原文(`BTCUSDT` / `BTC/USDT` /
 * `BINANCE:BTCUSDT` / `1000SHIBUSDT`),CoinGecko 要的是**币种**而不是交易对
 * (`BTC` / `SHIB`)。这里只做形状推断,不查上游:
 *
 *  · 去掉 `BINANCE:` 这类前缀(以及 `BTC/USDT:USDT` 的结算后缀);
 *  · 斜杠/连字符/下划线取前段;
 *  · 去掉报价后缀(`USDT` / `USDC` / `FDUSD` / `BTC` / `ETH` / `EUR` …);
 *  · 去掉合约的 `1000` / `1M` / `1000000` 乘数。
 *
 * 反面判据同样重要:**没有交易对标记的裸代码不是加密对**。`AAPL`(股票)、
 * `700.HK`(港股)、`600519`(A 股)都必须被拒绝,不能因为「看起来像币」就
 * 打一次 CoinGecko 搜索。
 *
 * @module dsh-invest-provider-coingecko/host/symbol
 */

/**
 * 已知的加密 venue id。
 *
 * 长尾 CCXT 交易所的 id 是运行时发现的,不可能在这里穷举;它们由下面
 * 「显式的交易对写法」兜住(见 {@link acceptsCryptoPair})。
 */
export const CRYPTO_VENUES: ReadonlySet<string> = new Set([
  'binance',
  'binance-testnet',
  'coinbase',
  'hyperliquid',
  'okx',
  'bybit',
  'kraken',
]);

/**
 * 报价后缀。
 *
 * 长的必须排在短的前面(`FDUSD` 先于 `USD`、`USDT` 先于 `USD`),否则
 * `BTCFDUSD` 会被切成 `BTCF`。`USD` 放在最后只作为常见法币兜底。
 */
export const QUOTE_SUFFIXES: readonly string[] = [
  'USDT', 'USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'USD',
  'BTC', 'ETH', 'BNB', 'EUR', 'TRY', 'BRL', 'ARS', 'ZAR', 'GBP',
  'AUD', 'JPY', 'RUB', 'UAH', 'NGN', 'PLN', 'RON', 'MXN', 'CZK',
].sort((left, right) => right.length - left.length);

/** 币种代码形状:大写字母/数字,长度覆盖 `1INCH` 与 `1000SHIB`。 */
const SYMBOL_SHAPE = /^[A-Z0-9]{1,24}$/;

/** 合约乘数前缀;后面必须跟字母,避免把 `10000` 之类切成残片。 */
const CONTRACT_PREFIX = /^(?:1000000|1000|1M)(?=[A-Z])/;

/** A 股代码:六位数字。 */
const SIX_DIGITS = /^\d{6}$/;

/**
 * 有没有显式的加密交易对标记(冒号前缀/结算后缀、斜杠)。
 *
 * 连字符**不**算:股票代码也常用 `BRK-B`,让未知 venue 的 `BRK-B` 通过会把
 * 美股当成币去搜。已知加密 venue 不受这条限制(见 {@link acceptsCryptoPair})。
 */
const EXPLICIT_PAIR = /[:/]/;

/** 去掉合约乘数:`1000SHIB` → `SHIB`,`1MBABYDOGE` → `BABYDOGE`。 */
export function stripContractPrefix(symbol: string): string {
  return symbol.replace(CONTRACT_PREFIX, '');
}

/** 去掉报价后缀;不是报价对时 undefined。 */
function stripQuote(symbol: string): string | undefined {
  for (const quote of QUOTE_SUFFIXES) {
    if (symbol.length > quote.length && symbol.endsWith(quote)) {
      return symbol.slice(0, symbol.length - quote.length);
    }
  }
  return undefined;
}

/**
 * 冒号段展开。
 *
 * `BINANCE:BTCUSDT` → `BTCUSDT`;`BTC/USDT:USDT` → `BTC/USDT`(第一段已经是
 * 交易对,冒号后是结算资产)。不认识时 undefined,不猜。
 * @param text - 已大写的原文。
 * @returns 展开后的交易对;空段时 undefined。
 */
function unwrapColon(text: string): string | undefined {
  const colon = text.indexOf(':');
  if (colon < 0) return text;
  const first = text.slice(0, colon);
  const rest = text.slice(colon + 1);
  if (first === '' || rest === '') return undefined;
  // 第一段已经是交易对(`BTC/USDT:USDT`):冒号后是结算资产,不要它。
  if (/[\/_-]/.test(first)) return first;
  return unwrapColon(rest);
}

/**
 * 交易对前段。斜杠/连字符/下划线都算分隔符;取第一段。
 * @param text - 展开后的交易对。
 * @returns 币种代码;形状不合法时 undefined。
 */
function bareBase(text: string): string | undefined {
  if (!SYMBOL_SHAPE.test(text) || SIX_DIGITS.test(text)) return undefined;
  const base = stripContractPrefix(text);
  return SYMBOL_SHAPE.test(base) ? base : undefined;
}

/**
 * 无分隔符的单个符号。
 *
 * 必须带报价后缀或合约乘数才认 —— 这正是 `AAPL` 与 `BTC` 的区别:前者没有
 * 任何交易对标记,后者虽然像币,但详情面板的 ticker 是交易对,不是币种名。
 * @param symbol - 单个符号。
 * @returns 币种代码;不是交易对形状时 undefined。
 */
function quotedBase(symbol: string): string | undefined {
  if (!SYMBOL_SHAPE.test(symbol) || SIX_DIGITS.test(symbol)) return undefined;
  const quoted = stripQuote(symbol);
  if (quoted === undefined) {
    // 没有报价后缀时,只有合约乘数写法(`1000SHIB`)还能确定是币种。
    if (!CONTRACT_PREFIX.test(symbol)) return undefined;
    return bareBase(symbol);
  }
  return bareBase(quoted);
}

/**
 * 把图表侧 ticker 归一成 CoinGecko 搜索用的币种代码。
 *
 * @param raw - `BTCUSDT` / `BTC/USDT` / `BINANCE:BTCUSDT` / `1000SHIBUSDT`。
 * @returns 大写币种代码(`BTC` / `SHIB`);不是加密交易对时 undefined。
 */
export function baseAssetOf(raw: string): string | undefined {
  const text = raw.trim().toUpperCase();
  if (text === '') return undefined;

  const unwrapped = unwrapColon(text);
  if (unwrapped === undefined) return undefined;
  // `700.HK` / `BRK.B`:点号是股票/港股的代码分隔符,不是加密对。
  if (unwrapped.includes('.')) return undefined;
  if (SIX_DIGITS.test(unwrapped)) return undefined;

  const parts = unwrapped.split(/[\/_-]/).filter((part) => part !== '');
  if (parts.length >= 2) {
    const head = parts[0];
    return head === undefined ? undefined : bareBase(head);
  }
  return quotedBase(unwrapped);
}

/**
 * 这个 venue/ticker 是不是本 provider 认的加密交易对。
 *
 * 已知加密 venue 直接看归一化;未知 venue(CCXT 长尾)只在 ticker **显式写成
 * 交易对**时认(`BTC/USDT`、`BTC-USDT`、`BINANCE:BTCUSDT`、`1000SHIB`)。
 * 这样既能覆盖运行时发现的交易所,又不会把 `AAPL` / `700.HK` / `600519`
 * 这类股票代码当成币。
 *
 * @param venue - 图表侧 venue(已小写)。
 * @param ticker - 图表侧 ticker 原文。
 * @returns 认不认。
 */
export function acceptsCryptoPair(venue: string, ticker: string): boolean {
  if (baseAssetOf(ticker) === undefined) return false;
  if (CRYPTO_VENUES.has(venue.trim().toLowerCase())) return true;
  const text = ticker.trim().toUpperCase();
  return EXPLICIT_PAIR.test(text) || CONTRACT_PREFIX.test(text);
}

/**
 * CoinGecko 搜索结果里的 symbol 是否等于这个币种代码。
 *
 * 除了直接相等,再容忍一次「上游 symbol 还带着合约乘数」的情况 —— 搜索结果的
 * `symbol` 通常是 `shib`,但防御性地再剥一次没有坏处。
 * @param symbol - 搜索结果里的 symbol。
 * @param base - 归一化后的币种代码。
 * @returns 是否匹配。
 */
export function sameCoinSymbol(symbol: string, base: string): boolean {
  const upper = symbol.trim().toUpperCase();
  const wanted = base.trim().toUpperCase();
  return upper === wanted || stripContractPrefix(upper) === wanted;
}
