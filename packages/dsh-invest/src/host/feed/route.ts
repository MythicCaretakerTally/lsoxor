// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `GET /dsh-invest/data/:venue/bars`、`.../symbols`、`.../symbol`、`.../tickers`
 * 与 `.../calendar` —— 行情路由。
 *
 * 五条路径共用一条前缀处理器:bars 读一段 K 线;symbols/symbol 处理标的目录与
 * 元数据;tickers 是 24 小时快照;calendar 是这个标的的开市窗口(时段阴影与市场
 * 状态靠它)。新增路径只能在这条处理器内部按 pathname 分派,原因见下。
 *
 * 为什么单独成文件、并由 `src/index.ts` 在方法门之前调用:宿主只允许注册**一条**
 * prefix 路由(`/dsh-invest`),所以新增路径只能在这条处理器内部按 pathname 分派。
 * 本模块返回 boolean 表示「是否已经接管这次请求」:false 时调用方继续原有的路由表,
 * 于是 `/data/...` 之外的请求行为一个字都不用改。
 *
 * 失败码 → 状态码的映射放在这里而不是 `feed` 里:HTTP 是传输层的事,`feed` 只认
 * `not-covered` / `rate-limited` / `upstream-error` / `bad-args` 四个语义码。
 *
 * @module dsh-invest/host/feed/route
 */

import { describeError } from '../../shared/errors.ts';
import {
  FeedError,
  MAX_LIMIT,
  type FeedErrorCode,
  type FeedQuery,
  type FeedResult,
  type HostFeed,
} from './index.ts';

/** 路由前缀。与 `src/index.ts` 的 `ROUTE_PREFIX` 同值;只在路径分派里用。 */
const ROUTE_PREFIX = '/dsh-invest';
/** 去前缀之后的行情路径前缀。 */
const DATA_PREFIX = '/data/';

/** 请求面(结构上兼容 `src/index.ts` 的 `HttpRequestLike`)。 */
export interface BarsRequest {
  url?: string;
  method?: string;
}

/** 响应面(结构上兼容 `src/index.ts` 的 `HttpResponseLike`)。 */
export interface BarsResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/**
 * 写 JSON 响应。与 `src/index.ts` 的 `sendJson` 同一套头。
 * @param pretty - 是否两空格缩进。默认 true(手读/调试值);标的列表关掉它 ——
 *   几千条按缩进输出体积几乎翻倍,而那份 JSON 只给机器看。
 */
function sendJson(res: BarsResponse, status: number, body: unknown, pretty = true): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  // 行情的新鲜度由响应里的 `asOf` 表达,不让任何中间层缓存。
  res.setHeader('cache-control', 'no-store');
  res.end(pretty ? JSON.stringify(body, null, 2) : JSON.stringify(body));
}

/** `/symbols` 一页缺省多少行。 */
const SYMBOLS_PAGE_DEFAULT = 500;
/** `/symbols` 一页最多多少行:整份目录有十几万行,一页塞满会把页面拖死。 */
const SYMBOLS_PAGE_MAX = 2_000;

/** 批量 sparkline 一次最多几个标的:列表首屏按 40 行渲染,留一点余量。 */
const SPARK_MAX_TICKERS = 50;
/** 一条 sparkline 最多几根。 */
const SPARK_MAX_BARS = 200;
/** 缺省根数:24 根 1h 就是「近 24 小时」。 */
const SPARK_DEFAULT_BARS = 24;
/** 扇出并发:上游是公共端点,几十个请求不该同时打出去。 */
const SPARK_CONCURRENCY = 6;
/** 形成中那根的复用期:1h 序列一分钟内不会变出新的一根。 */
const SPARK_TTL_MS = 5 * 60_000;

/** 失败码 → HTTP 状态。 */
function statusOf(code: FeedErrorCode): number {
  switch (code) {
    case 'not-covered':
      return 404;
    case 'bad-args':
      return 400;
    case 'rate-limited':
      return 429;
    case 'cancelled':
      return 499;
    default:
      return 502;
  }
}

/** 有界并发地跑一组异步任务,结果顺序与输入一致。 */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      out[index] = await run(items[index]!);
    }
  });
  await Promise.all(workers);
  return out;
}

/** 可选数值参数:`null` = 没给;空串/非数 → bad-args。 */
function optionalNumber(params: URLSearchParams, name: string): number | undefined {
  const raw = params.get(name);
  if (raw === null) return undefined;
  const text = raw.trim();
  if (text === '') {
    throw new FeedError('bad-args', `${name} 不能为空。`);
  }
  const value = Number(text);
  if (!Number.isFinite(value)) {
    throw new FeedError('bad-args', `${name} 必须是有限数。`);
  }
  return value;
}

/**
 * `limit` 必须是 1..MAX_LIMIT 的整数。
 *
 * 这里的 5000 是**传输层**上限(一次 HTTP 响应的大小);每个交易所更小的上限
 * (Binance 1000 / Coinbase 300)由 HostFeed 按 venue 夹紧。两层分开,路由不
 * 需要知道今天接了哪些 venue。
 */
function limitOf(params: URLSearchParams): number | undefined {
  const raw = params.get('limit');
  if (raw === null) return undefined;
  const text = raw.trim();
  const value = Number(text);
  if (text === '' || !Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
    throw new FeedError('bad-args', `limit 必须是 1..${MAX_LIMIT} 的整数。`);
  }
  return value;
}

/**
 * 尝试处理一次行情请求。
 *
 * GET 与 HEAD 都接:HEAD 的响应仍带 body,与既有 `/health`、`/stages` 的行为
 * 一致(宿主的前缀处理器不是严格的 HTTP/1.1 HEAD 实现,单独为数据路由改语义
 * 只会让三条路由不一致)。
 *
 * @param req - 请求面。
 * @param res - 响应面。
 * @param feed - 行情缓存。
 * @param onResult - 成功读出后的观察者(价格喂给触发器;失败不改变响应)。
 * @param noteError - 失败计数出口。参数错误在这一层就被挡下、没经过 Router 的
 *   `counted()`，不回调的话 `/health.errors` 会把「客户端一直在发坏请求」答成 0。
 * @returns false = 不是本路由(调用方继续原有分派);true = 已写响应。
 */
export async function handleBarsRoute(
  req: BarsRequest,
  res: BarsResponse,
  feed: HostFeed,
  onResult?: (query: FeedQuery, result: FeedResult) => void | Promise<void>,
  noteError?: (code: FeedErrorCode) => void,
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase();
  const url = new URL(req.url ?? '/', 'http://localhost');
  // req.url 两种形态都容错:宿主已按前缀派发时是 `/data/...`,有的载体给全路径。
  const path = url.pathname.startsWith(ROUTE_PREFIX)
    ? url.pathname.slice(ROUTE_PREFIX.length)
    : url.pathname;
  if (!path.startsWith(DATA_PREFIX)) return false;
  // 方法门在 `src/index.ts` 里;在这里直接放行会绕过它,所以不认识的动词一律不接管。
  if (method !== 'GET' && method !== 'HEAD') return false;
  const barsMatch = /^\/data\/([^/]+)\/bars$/.exec(path);
  const sparksMatch = /^\/data\/([^/]+)\/sparks$/.exec(path);
  const symbolsMatch = /^\/data\/([^/]+)\/symbols$/.exec(path);
  const tickersMatch = /^\/data\/([^/]+)\/tickers$/.exec(path);
  const symbolMatch = /^\/data\/([^/]+)\/symbol$/.exec(path);
  const calendarMatch = /^\/data\/([^/]+)\/calendar$/.exec(path);
  if (barsMatch === null && sparksMatch === null && symbolsMatch === null && symbolMatch === null
    && tickersMatch === null && calendarMatch === null) return false;

  try {
    let venue: string;
    try {
      venue = decodeURIComponent(
        (barsMatch ?? sparksMatch ?? symbolsMatch ?? symbolMatch ?? tickersMatch ?? calendarMatch)![1] ?? '',
      );
    } catch {
      throw new FeedError('bad-args', 'venue 不是合法的 URL 编码。');
    }
    /*
     * 标的枚举/元数据、开市日历与 K 线共用这一条路由:宿主只允许注册一条前缀路由,
     * 而它们是同一份「按 venue 取数据」的形状 —— 分开注册只会让路径分派多出一份。
     */
    if (calendarMatch !== null) {
      const calendar = feed.calendar;
      if (calendar === undefined) {
        throw new FeedError('not-covered', `${venue} 不提供开市日历。`);
      }
      const ticker = (url.searchParams.get('ticker') ?? '').trim();
      if (ticker === '') throw new FeedError('bad-args', '缺少 ticker。');
      const from = optionalNumber(url.searchParams, 'from');
      const to = optionalNumber(url.searchParams, 'to');
      if (from === undefined || to === undefined) {
        throw new FeedError('bad-args', '缺少 from 或 to。');
      }
      if (from >= to) {
        throw new FeedError('bad-args', 'from 必须早于 to。');
      }
      const session = url.searchParams.get('session') ?? 'regular';
      if (session !== 'regular' && session !== 'extended') {
        throw new FeedError('bad-args', 'session 只能是 regular 或 extended。');
      }
      sendJson(res, 200, await calendar(venue, ticker, { from, to, session }));
      return true;
    }
    if (symbolsMatch !== null) {
      const result = await feed.symbols(venue);
      const offset = Math.max(0, Math.trunc(optionalNumber(url.searchParams, 'offset') ?? 0));
      const requested = optionalNumber(url.searchParams, 'limit') ?? SYMBOLS_PAGE_DEFAULT;
      const limit = Math.min(SYMBOLS_PAGE_MAX, Math.max(1, Math.trunc(requested)));
      const page = result.symbols.slice(offset, offset + limit);
      const next = offset + page.length;
      /*
       * 分页:预测市场的全量目录十几万行,整份 JSON 会把页面拖死。`nextOffset`
       * 为 null 表示到底;`total` 让调用方知道还有多少,不必自己数。
       */
      sendJson(res, 200, {
        asOf: result.asOf,
        total: result.symbols.length,
        offset,
        limit,
        nextOffset: next < result.symbols.length ? next : null,
        // 紧凑输出 + 剥掉只给元数据用的 `mintick`:一份现货目录上千条,缩进会翻倍。
        symbols: page.map((one) => ({
          ticker: one.ticker,
          // 市场轴必须过 wire:同一个 venue 下 spot 与永续可能共用 ticker(自选要把
          // 它随条目存下来),客户端不能靠猜。
          ...(one.market === undefined ? {} : { market: one.market }),
          ...(one.description === undefined ? {} : { description: one.description }),
          ...(one.type === undefined ? {} : { type: one.type }),
          // 基础/计价资产来自目录行；带上它，客户端就不必从描述/后缀里推。
          ...(one.base === undefined ? {} : { base: one.base }),
          ...(one.quote === undefined ? {} : { quote: one.quote }),
          ...(one.price === undefined ? {} : { price: one.price }),
          ...(one.eventId === undefined ? {} : { eventId: one.eventId }),
          ...(one.eventTitle === undefined ? {} : { eventTitle: one.eventTitle }),
          ...(one.outcomeIndex === undefined ? {} : { outcomeIndex: one.outcomeIndex }),
        })),
      }, false);
      return true;
    }
    if (tickersMatch !== null) {
      if (feed.tickers === undefined) {
        throw new FeedError('not-covered', `${venue} 不提供 24 小时快照。`);
      }
      // 紧凑输出:一份全市场快照几百到上千行,缩进会翻倍。
      sendJson(res, 200, await feed.tickers(venue), false);
      return true;
    }
    if (symbolMatch !== null) {
      const ticker = (url.searchParams.get('ticker') ?? '').trim();
      if (ticker === '') throw new FeedError('bad-args', '缺少 ticker。');
      if (feed.symbolInfo === undefined) {
        throw new FeedError('not-covered', `${venue} 不提供标的元数据。`);
      }
      // 市场轴与 `/bars?market=` 同一条：多市场 venue 的同名 ticker 靠它区分。
      const market = (url.searchParams.get('market') ?? '').trim();
      sendJson(res, 200, await feed.symbolInfo(venue, ticker, market === '' ? undefined : market));
      return true;
    }
    if (sparksMatch !== null) {
      /*
       * 列表用的批量 sparkline:一次拿几个标的的最近 N 根收盘价。
       *
       * 走同一条 `feed.bars`(LRU / 单飞 / 代理 / 限速 / 磁盘回退都在它后面),只是
       * 把「一个标的」换成有界并发的一组。单只失败只让那一行没有走势,不整批报错。
       */
      const tickers = [...new Set(
        (url.searchParams.get('tickers') ?? '').split(',').map((one) => one.trim()).filter((one) => one !== ''),
      )];
      if (tickers.length === 0 || tickers.length > SPARK_MAX_TICKERS) {
        throw new FeedError('bad-args', `tickers 必须是 1..${String(SPARK_MAX_TICKERS)} 个`);
      }
      const timeframe = (url.searchParams.get('timeframe') ?? '60').trim();
      if (timeframe === '') throw new FeedError('bad-args', 'timeframe 不能为空。');
      const requested = optionalNumber(url.searchParams, 'limit') ?? SPARK_DEFAULT_BARS;
      const limit = Math.min(SPARK_MAX_BARS, Math.max(1, Math.trunc(requested)));
      const market = (url.searchParams.get('market') ?? '').trim();
      const series = await mapLimit(tickers, SPARK_CONCURRENCY, async (ticker) => {
        const common = { ticker, ...(market === '' ? {} : { market }) };
        try {
          const result = await feed.bars({
            venue,
            ticker,
            timeframe,
            limit,
            ttlMs: SPARK_TTL_MS,
            ...(market === '' ? {} : { market }),
          });
          return {
            ...common,
            asOf: result.asOf,
            stale: result.stale === true,
            close: result.bars.map((bar) => bar.close),
          };
        } catch (error) {
          // 这一行没有走势,不影响同一批里其它标的。
          return {
            ...common,
            code: error instanceof FeedError ? error.code : 'upstream-error',
          };
        }
      });
      sendJson(res, 200, { venue, timeframe, series }, false);
      return true;
    }
    const params = url.searchParams;
    const ticker = (params.get('ticker') ?? '').trim();
    if (ticker === '') {
      throw new FeedError('bad-args', '缺少 ticker。');
    }
    const timeframe = (params.get('timeframe') ?? '').trim();
    if (timeframe === '') {
      throw new FeedError('bad-args', '缺少 timeframe。');
    }
    const query: FeedQuery = { venue, ticker, timeframe };
    const from = optionalNumber(params, 'from');
    if (from !== undefined) query.from = from;
    const to = optionalNumber(params, 'to');
    if (to !== undefined) query.to = to;
    const limit = limitOf(params);
    if (limit !== undefined) query.limit = limit;
    const session = params.get('session');
    if (session !== null) {
      if (session !== 'regular' && session !== 'extended') {
        throw new FeedError('bad-args', 'session 只能是 regular 或 extended。');
      }
      query.session = session;
    }
    /*
     * 多市场 venue 的市场键：`/data/BINANCE/bars?market=linear-usdt` 与
     * `/router` 的 ticker 前缀是同一条身份轴。丢了它，同名 ticker（spot/perpetual）
     * 只能靠缺省市场猜，`/data` 与图表就会读到两个不同的市场。
     */
    const market = (params.get('market') ?? '').trim();
    if (market !== '') query.market = market;
    const type = (params.get('type') ?? '').trim();
    if (type !== '') query.type = type;

    const result = await feed.bars(query);
    sendJson(res, 200, result);
    if (onResult !== undefined) {
      try {
        await onResult(query, result);
      } catch {
        // 观察失败不能把已经发出的行情响应改写成 502。
      }
    }
    return true;
  } catch (error) {
    if (error instanceof FeedError) {
      // 数据面已经计过数的失败（Router 门面重抛时带 `counted`）不再重复加一。
      if (!error.counted) noteError?.(error.code);
      sendJson(res, statusOf(error.code), { code: error.code, message: error.message });
      return true;
    }
    // 非 FeedError 是编程错误;仍然落在闭集合里的 upstream-error,并且把原因带上。
    noteError?.('upstream-error');
    sendJson(res, 502, { code: 'upstream-error', message: describeError(error) });
    return true;
  }
}
