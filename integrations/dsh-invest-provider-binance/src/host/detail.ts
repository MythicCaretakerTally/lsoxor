// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 详情 provider：币种资料（`profile`）与 Binance 公告（`news`）。
 *
 * 盘口不在这里 —— 详情不再有 depth section，盘口走 market 的 `orderbook` 通道
 * （`host/market-stream.ts`）。加密没有公司 F10，`profile` 只有币种资料；也不拿
 * 24h 行情编一份「公司简况」。
 *
 * 端点按 venue + ticker 分：`binance` 的现货 ticker 走现货公共数据镜像，带
 * `linear-usdt:` 市场键前缀的走 fapi；`binance-testnet` 走测试网。只认
 * `ports.fetchJson`；并发/限速由核心出站层（代理 + 并发闸 + 退避）统一负责，
 * 429/418 折成 `rate-limited` 交给面板退避。
 *
 * @module dsh-invest-provider-binance/host/detail
 */

import type {
  DetailLive,
  DetailLivePorts,
  DetailPorts,
  DetailProvider,
  DetailQuery,
  DetailResult,
  NewsFeed,
  NewsItem,
  ProfileDocument,
  ProfileFact,
  ProfileSection,
} from 'dsh-invest';
import { COINM_BASE, FUTURES_BASE, SPOT_DATA_BASE, SPOT_TESTNET_BASE } from '../shared/descriptor.ts';
import { binanceCoinmInstrument, upstreamSymbolOf } from '../shared/market.ts';
import { marketOfKey } from 'dsh-invest/identity';

/** 注册表 id（`<plugin>:<local>`）。 */
export const BINANCE_DETAIL_ID = 'binance:market';

/** Binance 网页公开接口：币种目录与公告。 */
const ASSETS_URL = 'https://www.binance.com/bapi/asset/v2/public/asset/asset/get-all-asset';
const NEWS_URL = 'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query';

/** 一个 venue 的两个端点。 */
interface Endpoints {
  readonly base: string;
  readonly ticker: string;
  /** 上游 WS origin；Binance 的 order book 流走这里。 */
  readonly ws: string;
}

/**
 * venue → 端点。
 *
 * 用 Map 而不是对象字面量：`venue` 来自 URL，对象查表会把 `toString` 之类
 * 的原型属性也当成有效 venue。
 */
const ENDPOINTS = new Map<string, Endpoints>([
  [ 'binance', { base: SPOT_DATA_BASE, ticker: '/api/v3/ticker/24hr', ws: 'wss://stream.binance.com:9443' } ],
  [ 'binance-testnet', { base: SPOT_TESTNET_BASE, ticker: '/api/v3/ticker/24hr', ws: 'wss://stream.testnet.binance.vision' } ],
]);

/** USDⓈ-M 端点：合并身份后仍由 `binance` 名下经市场键前缀指认。 */
const FUTURES_ENDPOINTS: Endpoints = {
  base: FUTURES_BASE,
  ticker: '/fapi/v1/ticker/24hr',
  ws: 'wss://fstream.binance.com',
};

/** COIN-M 端点：ticker 自带 `_PERP`，不需要市场键前缀。 */
const COINM_ENDPOINTS: Endpoints = {
  base: COINM_BASE,
  ticker: '/dapi/v1/ticker/24hr',
  ws: 'wss://dstream.binance.com',
};

/**
 * 这次详情请求打哪一侧的端点。
 *
 * 详情只有 `venue + ticker`，没有市场轴；合并身份后市场键前缀是 USDⓈ-M 的唯一信号，
 * 与 `Venue.bars` 的唯一市场判定同一套写法。摘掉前缀后再交给上游。
 * @param venue - manifest id（`binance` / `binance-testnet`）。
 * @param rawTicker - 行情面 ticker。
 * @returns 端点与上游 symbol；认不出时 undefined。
 */
function endpointsOf(
  venue: string,
  query: { readonly ticker: string; readonly market?: string; readonly family?: string },
): { endpoints: Endpoints; symbol: string; market: 'spot' | 'coinm' } | undefined {
  if (venue !== 'binance' && venue !== 'binance-testnet') return undefined;
  const ticker = query.ticker.trim();
  if (ticker === '') return undefined;
  const identity = query.market === undefined ? undefined : marketOfKey(query.market);
  const inverse = identity?.contract?.margin === 'inverse';
  const linear = identity?.family === 'perp' && !inverse;
  const symbol = upstreamSymbolOf({ symbol: ticker, ...(inverse ? { contract: { margin: 'inverse' } } : {}) });
  if (symbol === '') return undefined;
  if (inverse) {
    if (venue !== 'binance') return undefined;
    if (!COINM_SYMBOL_SHAPE.test(symbol)) return undefined;
    return { endpoints: COINM_ENDPOINTS, symbol, market: 'coinm' };
  }
  if (!SPOT_SYMBOL_SHAPE.test(symbol) || !hasQuoteSuffix(symbol)) return undefined;
  // 测试网只有现货；声明为永续的请求不能落到测试网端点。
  if (linear && venue !== 'binance') return undefined;
  const endpoints = linear ? FUTURES_ENDPOINTS : ENDPOINTS.get(venue);
  return endpoints === undefined ? undefined : { endpoints, symbol, market: 'spot' };
}

/** 必须以一个已知报价资产结尾：`AAPL`、`600519` 不是交易对。 */
function hasQuoteSuffix(symbol: string): boolean {
  return QUOTES_BY_LENGTH.some((quote) => symbol.length > quote.length && symbol.endsWith(quote));
}

/** 上游交易对形状（`BTCUSDT` / `1000SHIBUSDT`）。 */
const SPOT_SYMBOL_SHAPE = /^[A-Z0-9]{4,24}$/;

/** DAPI 合约形状（`BTCUSD_PERP` / `BTCUSD_250328`）。 */
const COINM_SYMBOL_SHAPE = /^[A-Z0-9]+_(?:PERP|\d{6})$/;

/**
 * Binance 的报价资产。
 *
 * `accepts` 只回答「这看起来是不是 Binance 交易对」；它没有网络，查不了
 * `exchangeInfo`，所以不能保证这个交易对**当前挂牌**。未挂牌的符号由上游
 * `-1121 Invalid symbol` 折成 `not-covered`。
 */
const QUOTES = [
  'USDT', 'USDC', 'FDUSD', 'TUSD', 'BUSD', 'DAI',
  'BTC', 'ETH', 'BNB',
  'EUR', 'TRY', 'BRL', 'ARS', 'ZAR', 'GBP', 'AUD', 'JPY', 'RUB', 'UAH', 'NGN',
  'PLN', 'RON', 'MXN', 'CZK', 'IDRT', 'BIDR',
] as const;

/** 长的报价后缀优先（`FDUSD` 先于 `USD`），否则会切错币种。 */
const QUOTES_BY_LENGTH = [...QUOTES].sort((left, right) => right.length - left.length);

/** 交易对形状：大写字母/数字，长度覆盖 `1INCHUSDT` 与 `1000SHIBUSDT`。 */

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空数字字符串/数字 → number；空串/缺失 → undefined。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 按界面语言选一句。 */
function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/** 从交易对推计价货币；不认识就省略，不猜。 */
function currencyOf(symbol: string): string | undefined {
  return QUOTES_BY_LENGTH.find((quote) => symbol.length > quote.length && symbol.endsWith(quote));
}

/** `ticker/24hr` 里本面板用得到的快照字段。 */
export interface BinanceTickerFields {
  readonly last?: number;
  readonly prevClose?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly change?: number;
  readonly changePct?: number;
  readonly volume?: number;
  readonly turnover?: number;
  /** `closeTime`，Binance 自己给的数据点时间。 */
  readonly asOf?: number;
}

/**
 * 解析 `/ticker/24hr`。
 *
 * 字段全是字符串；缺失/坏值只丢那一个字段。连最新价与昨收都没有时返回
 * undefined —— 那说明这不是一份行情响应。
 * @param body - 上游 JSON。
 * @returns 快照字段。
 */
export function parseBinanceTicker(
  body: unknown,
  market: 'spot' | 'coinm' = 'spot',
): BinanceTickerFields | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const closeTime = numberOf(record['closeTime']);
  /*
   * 币本位的字段是另一套：没有 `quoteVolume`，`volume` 是**张数**，币量在
   * `baseVolume`，USD 名义额要 `baseVolume × weightedAvgPrice`。把张数当成交量
   * 会让面板显示一个差不多大、却完全不是一个东西的数。
   */
  const baseVolume = market === 'coinm' ? numberOf(record['baseVolume']) : undefined;
  const avgPrice = market === 'coinm' ? numberOf(record['weightedAvgPrice']) : undefined;
  const fields: BinanceTickerFields = {
    last: numberOf(record['lastPrice']),
    prevClose: numberOf(record['prevClosePrice']),
    open: numberOf(record['openPrice']),
    high: numberOf(record['highPrice']),
    low: numberOf(record['lowPrice']),
    change: numberOf(record['priceChange']),
    changePct: numberOf(record['priceChangePercent']),
    volume: market === 'coinm' ? baseVolume : numberOf(record['volume']),
    turnover: market === 'coinm'
      ? (baseVolume !== undefined && avgPrice !== undefined ? baseVolume * avgPrice : undefined)
      : numberOf(record['quoteVolume']),
    ...(closeTime === undefined || closeTime <= 0 ? {} : { asOf: closeTime }),
  };
  if (fields.last === undefined && fields.prevClose === undefined) return undefined;
  return fields;
}

/** 上游错误码：`-1121` 未知交易对，`-1003` 限速。 */
function upstreamCode(body: unknown): number | undefined {
  return numberOf(recordOf(body)?.['code']);
}

/** 一个失败结果(成功分支被排除,便于直接读 `code`)。 */
type DetailFailure = Extract<DetailResult<never>, { readonly ok: false }>;

/** 非 2xx 或上游自报错误 → 失败；2xx 正常响应 → undefined。 */
function failureOf(
  status: number,
  body: unknown,
  locale: 'zh' | 'en',
): DetailFailure | undefined {
  const code = upstreamCode(body);
  if (status === 400 || status === 404 || code === -1121) {
    return {
      ok: false,
      code: 'not-covered',
      message: say(locale, 'Binance 没有这个交易对的数据。', 'Binance has no data for this pair.'),
    };
  }
  if (status === 429 || status === 418 || code === -1003) {
    return {
      ok: false,
      code: 'rate-limited',
      message: say(locale, 'Binance 限速，请稍后重试。', 'Binance rate-limited the request; try again later.'),
      retryable: true,
    };
  }
  if (status === 451) {
    return {
      ok: false,
      code: 'unavailable',
      message: say(
        locale,
        'Binance 在当前地区不提供公开行情。',
        'Binance public market data is unavailable in this region.',
      ),
    };
  }
  if (status < 200 || status >= 300) {
    return {
      ok: false,
      code: 'upstream-error',
      message: say(locale, `Binance 返回 HTTP ${status}。`, `Binance returned HTTP ${status}.`),
      retryable: true,
    };
  }
  return undefined;
}

/** 一次读取：成功给 body，失败给 provider 结果。 */
type UpstreamRead =
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly failure: DetailFailure };

/** 发一次请求并把状态码折成结果；不排队、不冷却，429 直接交给调用方退避。 */
async function read(
  ports: DetailPorts,
  url: string,
  locale: 'zh' | 'en',
): Promise<UpstreamRead> {
  try {
    const response = await ports.fetchJson(url);
    const failure = failureOf(response.status, response.body, locale);
    if (failure !== undefined) return { ok: false, failure };
    return { ok: true, body: response.body };
  } catch (error) {
    return {
      ok: false,
      failure: {
        ok: false,
        code: 'upstream-error',
        message: say(
          locale,
          `Binance 请求失败：${error instanceof Error ? error.message : String(error)}`,
          `Binance request failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
        retryable: true,
      },
    };
  }
}


/** 交易对的 base 资产：`BTCUSDT` → `BTC`。 */
function baseAssetOf(symbol: string): string {
  const quote = currencyOf(symbol);
  return quote === undefined ? symbol : symbol.slice(0, symbol.length - quote.length);
}

/** 文本；空串/缺失 → undefined。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 文本或数字 → 文本。 */
function scalarText(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return textOf(value);
}

/** 币种目录的 `data` 数组。 */
function assetRowsOf(body: unknown): readonly Record<string, unknown>[] | undefined {
  const data = recordOf(body)?.['data'];
  if (!Array.isArray(data)) return undefined;
  return data.map((one) => recordOf(one)).filter((one): one is Record<string, unknown> => one !== undefined);
}

/** 交易对 → 资产行；`1000SHIB` 这类合约代码回退到去掉前缀的资产。 */
function assetOf(rows: readonly Record<string, unknown>[], base: string): Record<string, unknown> | undefined {
  const exact = rows.find((one) => textOf(one['assetCode'])?.toUpperCase() === base);
  if (exact !== undefined) return exact;
  const stripped = base.replace(/^(1000|1M|1000000)/, '');
  return stripped === base
    ? undefined
    : rows.find((one) => textOf(one['assetCode'])?.toUpperCase() === stripped);
}

/** 数字 → 两位小数文本；缺失/坏值给破折号。 */
function numberText(value: unknown): string {
  const number = numberOf(value);
  return number === undefined ? '—' : number.toFixed(2);
}

/** 百分数文本。 */
function percentText(value: unknown): string {
  const number = numberOf(value);
  return number === undefined ? '—' : `${number.toFixed(2)}%`;
}

/** 毫秒时间戳 → UTC 日期；缺失给破折号。 */
function dayText(value: unknown): string {
  const number = numberOf(value);
  return number === undefined || number <= 0 ? '—' : new Date(number).toISOString().slice(0, 10);
}

/**
 * 读币种目录。
 *
 * 这份 1 MB 级响应不在 provider 里缓存：核心详情服务对 `profile` 有 10 分钟
 * TTL 缓存（`host/detail/service.ts`），跨请求复用那一层就够；provider 再存一份
 * 只会变成跨工作区共享的模块级大对象。
 */
type AssetsRead =
  | { readonly ok: true; readonly rows: readonly Record<string, unknown>[] }
  | { readonly ok: false; readonly failure: DetailFailure };

async function readAssets(ports: DetailPorts, locale: 'zh' | 'en'): Promise<AssetsRead> {
  const response = await read(ports, ASSETS_URL, locale);
  if (!response.ok) return { ok: false, failure: response.failure };
  const rows = assetRowsOf(response.body);
  return rows === undefined
    ? {
      ok: false,
      failure: {
        ok: false,
        code: 'upstream-error',
        message: say(locale, 'Binance 币种目录响应不认识。', 'Binance returned an unrecognized asset catalog.'),
        retryable: true,
      },
    }
    : { ok: true, rows };
}

/** 币种简况的 3–4 段；资产行缺失时仍然给交易对/行情。 */
function profileSectionsOf(
  asset: Record<string, unknown> | undefined,
  symbol: string,
  ticker: BinanceTickerFields | undefined,
  locale: 'zh' | 'en',
): ProfileSection[] {
  const base = baseAssetOf(symbol);
  const name = textOf(asset?.['assetName']);
  const chinese = textOf(asset?.['chineseName']);
  const tags = Array.isArray(asset?.['tags'])
    ? (asset?.['tags'] as readonly unknown[]).map(textOf).filter((one): one is string => one !== undefined)
    : [];
  const enLink = textOf(asset?.['enLink']);
  const cnLink = textOf(asset?.['cnLink']);
  const link = locale === 'en' ? enLink ?? cnLink : cnLink ?? enLink;

  const overview: ProfileFact[] = [
    ...(name === undefined ? [] : [{ label: say(locale, '币种名称', 'Asset name'), value: name }]),
    ...(chinese === undefined ? [] : [{ label: say(locale, '中文名', 'Chinese name'), value: chinese }]),
    { label: say(locale, '资产代码', 'Asset code'), value: base },
    { label: say(locale, '交易对', 'Pair'), value: symbol },
    ...(asset === undefined ? [] : [{
      label: say(locale, '交易状态', 'Status'),
      value: asset['delisted'] === true || asset['trading'] === false
        ? say(locale, '已下架', 'Delisted')
        : say(locale, '交易中', 'Trading'),
    }]),
    ...(asset === undefined ? [] : [{ label: say(locale, '上线时间', 'Listed'), value: dayText(asset['createTime']) }]),
    ...(asset === undefined ? [] : [{ label: say(locale, '资产精度', 'Asset precision'), value: scalarText(asset['assetDigit']) ?? '—' }]),
  ];
  const sections: ProfileSection[] = [{ id: 'asset-overview', title: say(locale, '币种概况', 'Asset overview'), kind: 'facts', facts: overview }];

  if (tags.length > 0) {
    sections.push({
      id: 'asset-tags',
      title: say(locale, '标签', 'Tags'),
      kind: 'facts',
      facts: [{ label: say(locale, '板块标签', 'Tags'), value: tags.join('、') }],
    });
  }
  if (ticker !== undefined) {
    const market: ProfileFact[] = [
      ...(ticker.last === undefined ? [] : [{ label: say(locale, '最新价', 'Last'), value: numberText(ticker.last) }]),
      ...(ticker.changePct === undefined ? [] : [{ label: say(locale, '24h涨跌', '24h change'), value: percentText(ticker.changePct) }]),
      ...(ticker.high === undefined ? [] : [{ label: say(locale, '24h最高', '24h high'), value: numberText(ticker.high) }]),
      ...(ticker.low === undefined ? [] : [{ label: say(locale, '24h最低', '24h low'), value: numberText(ticker.low) }]),
      ...(ticker.volume === undefined ? [] : [{ label: say(locale, '24h量', '24h volume'), value: numberText(ticker.volume) }]),
      ...(ticker.turnover === undefined ? [] : [{ label: say(locale, '24h额', '24h turnover'), value: numberText(ticker.turnover) }]),
    ];
    if (market.length > 0) {
      sections.push({ id: 'asset-market', title: say(locale, '24h 行情', '24h market'), kind: 'facts', facts: market });
    }
  }
  if (link !== undefined) {
    sections.push({
      id: 'asset-links',
      title: say(locale, '币安资料', 'Binance reference'),
      kind: 'facts',
      facts: [{ label: say(locale, '介绍链接', 'Reference'), value: link }],
    });
  }
  return sections;
}

/** 公告解析结果。 */
interface ParsedNews {
  readonly items: NewsItem[];
  readonly nextCursor?: string;
  readonly latest: number;
}

/** 解析 Binance CMS 公告；标题按 base 资产过滤。 */
export function parseBinanceNews(
  body: unknown,
  terms: readonly string[],
  page: number,
  pageSize: number,
  locale: 'zh' | 'en',
  now: number,
): ParsedNews | undefined {
  const catalogs = recordOf(recordOf(body)?.['data'])?.['catalogs'];
  if (!Array.isArray(catalogs)) return undefined;
  const raw: Array<{ readonly id: string; readonly title: string; readonly publishedAt: number; readonly code?: string; readonly catalog?: string }> = [];
  for (const catalogRaw of catalogs) {
    const catalog = recordOf(catalogRaw);
    if (catalog === undefined) continue;
    const articles = catalog['articles'];
    if (!Array.isArray(articles)) continue;
    const catalogName = textOf(catalog['catalogName']);
    for (const articleRaw of articles) {
      const article = recordOf(articleRaw);
      if (article === undefined) continue;
      const title = textOf(article['title']);
      if (title === undefined || !terms.some((term) => term !== '' && title.toUpperCase().includes(term.toUpperCase()))) continue;
      const id = numberOf(article['id']) !== undefined
        ? String(numberOf(article['id']))
        : textOf(article['code']);
      if (id === undefined) continue;
      raw.push({
        id,
        title,
        publishedAt: numberOf(article['releaseDate']) ?? now,
        ...(textOf(article['code']) === undefined ? {} : { code: textOf(article['code'])! }),
        ...(catalogName === undefined ? {} : { catalog: catalogName }),
      });
    }
  }
  raw.sort((left, right) => right.publishedAt - left.publishedAt);
  const items = raw.slice(0, pageSize).map((one): NewsItem => ({
    id: one.id,
    title: one.title,
    ...(one.catalog === undefined ? {} : { summary: one.catalog }),
    source: say(locale, 'Binance 公告', 'Binance announcements'),
    publishedAt: one.publishedAt,
    ...(one.code === undefined ? {} : { url: `https://www.binance.com/en/support/announcement/detail/${encodeURIComponent(one.code)}` }),
    kind: 'news',
  }));
  const nextCursor = raw.length >= pageSize ? String(page + 1) : undefined;
  return {
    items,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    latest: items.reduce((latest, one) => Math.max(latest, one.publishedAt), now),
  };
}

/** 标的的基础资产：现货看报价后缀，币本位看 ccxt 形式的 base。 */
function assetBaseOf(symbol: string, market: 'spot' | 'coinm'): string {
  if (market === 'coinm') return binanceCoinmInstrument(symbol).split('/')[0] ?? symbol;
  return baseAssetOf(symbol);
}

/**
 * 造 Binance 详情 provider。
 * @returns news / profile.
 */
export function binanceDetailProvider(): DetailProvider {
  return {
    id: BINANCE_DETAIL_ID,
    label: { zh: 'Binance', en: 'Binance' },
    priority: 100,
    accepts: (query) => endpointsOf(query.venue, query) !== undefined,
    async profile(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
      const resolved = endpointsOf(query.venue, query);
      if (resolved === undefined) {
        return { ok: false, code: 'not-covered', message: say(query.locale, 'Binance 不认这个交易对。', 'Binance does not know this pair.') };
      }
      const { endpoints, symbol, market } = resolved;
      const assets = await readAssets(ports, query.locale);
      if (!assets.ok) return assets.failure;
      if (assets.rows.length === 0) {
        return { ok: false, code: 'upstream-error', message: say(query.locale, 'Binance 币种目录为空，可能被风控。', 'Binance returned an empty asset catalog.'), retryable: true };
      }
      const tickerRead = await read(ports, `${endpoints.base}${endpoints.ticker}?symbol=${symbol}`, query.locale);
      const ticker = tickerRead.ok ? parseBinanceTicker(tickerRead.body, market) : undefined;
      const base = assetBaseOf(symbol, market);
      const asset = assetOf(assets.rows, base);
      if (asset === undefined && ticker === undefined) {
        return { ok: false, code: 'not-covered', message: say(query.locale, 'Binance 没有这个币种的资料。', 'Binance has no profile for this asset.') };
      }
      const warnings = tickerRead.ok ? [] : [say(query.locale, '24h 行情暂时读取失败。', 'The 24h market snapshot is temporarily unavailable.')];
      const title = textOf(asset?.['assetName']) ?? base;
      return {
        ok: true,
        asOf: ticker?.asOf ?? ports.now(),
        data: {
          title,
          subtitle: `${symbol} · Binance`,
          sections: profileSectionsOf(asset, symbol, ticker, query.locale),
          ...(warnings.length === 0 ? {} : { warnings }),
        },
      };
    },
    async news(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      const resolved = endpointsOf(query.venue, query);
      if (resolved === undefined) {
        return { ok: false, code: 'not-covered', message: say(query.locale, 'Binance 不认这个交易对。', 'Binance does not know this pair.') };
      }
      const page = Math.max(1, Number(query.cursor ?? '1') || 1);
      const pageSize = Math.max(1, Math.min(20, Math.floor(query.limit ?? 20)));
      const base = assetBaseOf(resolved.symbol, resolved.market);
      // 公告标题常写全名（Bitcoin）而不是代码（BTC）；有目录时带上全名，
      // 目录失败也不影响只按代码过滤。
      const assets = await readAssets(ports, query.locale);
      const assetName = assets.ok ? textOf(assetOf(assets.rows, base)?.['assetName']) : undefined;
      const response = await read(ports, `${NEWS_URL}?type=1&pageNo=${page}&pageSize=${pageSize}`, query.locale);
      if (!response.ok) return response.failure;
      const parsed = parseBinanceNews(
        response.body,
        assetName === undefined ? [base] : [base, assetName],
        page,
        pageSize,
        query.locale,
        ports.now(),
      );
      if (parsed === undefined) {
        return { ok: false, code: 'upstream-error', message: say(query.locale, 'Binance 公告响应不认识。', 'Binance returned an unrecognized announcement list.'), retryable: true };
      }
      return {
        ok: true,
        asOf: parsed.latest,
        data: { items: parsed.items, ...(parsed.nextCursor === undefined ? {} : { nextCursor: parsed.nextCursor }) },
      };
    },
  };
}
