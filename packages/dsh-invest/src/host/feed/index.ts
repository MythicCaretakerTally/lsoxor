// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主行情缓存(HostFeed)。
 *
 * 三个交易所共用一条流水线:**校验 → LRU → 单飞 → 上游 → 解析 → 缓存**。
 * venue 只是配置(见 {@link ./venues.ts}),所以新增一个交易所不需要碰这里。
 *
 * 四条不变量,每条都对应一类真实故障:
 *
 * 1. **失败不进 K 线缓存。** 否则一次 429 会被固化到进程结束,用户点重试也打不到上游。
 *    只有「上游不可用」的读另记一本 5 秒的负缓存(`negativeTtlMs`):同一窗口在这
 *    5 秒里复用同一个错误、不重跑取数链 —— 那是防重放,不是把失败当数据。
 * 2. **同 key 并发只打一次上游。** 画布 + 状态行 + 指标引擎可能同时要同一根序列,
 *    各自打一次就是三次限速风险。
 * 3. **缓存键不含窗口,但缓存值记住「生效窗口」。** 键含 `from/to` 会让「每次
 *    请求带不同时间戳」的调用方永远命中不了;而窗口必须按周期取整 —— Vela 轮询
 *    `getBars(..., {limit:2})` 时不带 from/to,用原始 query 做键会让每次轮询都
 *    命中第一根 bar,图就冻在打开那一刻。
 *    取整之后还有下一层:**含正在形成的那根**的窗口不能一直命中。那根 bar 每来一笔
 *    成交都会改写,所以这类条目只新鲜一小会儿(`liveTtlMs`);已收盘的历史窗口则
 *    永不重拉。少了这一条,轮询会在一整个周期里反复拿到同一份快照 —— 价格看起来
 *    是"静态"的,而 `asOf` 还在前进。
 * 4. **错误是类型化的 `FeedError`,不是字符串。** 路由据此映射状态码,界面据此
 *    区分「这个源没有这只票」与「上游暂时挂了」——两者的重试对象不同。
 *
 * 第一版**不落盘**:进程重启即失。这是刻意的,缓存的新鲜度由 `asOf` 暴露给界面,
 * 而不是假装持久化。
 *
 * @module dsh-invest/host/feed
 */

import { describeError } from '../../shared/errors.ts';
import type { InvestSettings, ProxySettings } from '../../shared/settings.ts';
import type { MarketKey } from '../../shared/invest/identity.ts';
import {
  normalizeVenueCapabilities,
  normalizeVenueClock,
  type ProviderVenueCapabilities,
  type VenueClock,
} from '../../shared/venue-clock.ts';
import type { BarsDiskCache } from './bars-cache.ts';
import { createFlightLedger, type Flight } from './flight.ts';
import { createLru } from './lru.ts';
import type { TrafficMeter } from './meter.ts';
import type { OutboundGuard, Semaphore } from './guard.ts';
import { HostGateError, type HostGate } from './host-gate.ts';
import { createProxyFetch, parseProxyUrl, type ProxyEndpoint } from './proxy.ts';
import { openWindows, sessionAt } from './session.ts';
import {
  createVenues,
  normalizeBars,
  VENUES,
  type ExchangeVenueFactory,
  type FeedTickersResult,
  type Venue,
  type VenueInit,
  type VenueTicker,
} from './venues.ts';
import { hostProviderOf, providerProxyOf } from '../../shared/settings.ts';
import { timeframeMs } from '../../shared/timeframe.ts';

export { timeframeMs };

export { VENUES } from './venues.ts';
export type { FeedTickersResult, Venue, VenueInit, VenueQuery, VenueTicker } from './venues.ts';
export type {
  ProviderVenueCapabilities,
  VenueClock,
  VenueSession,
} from '../../shared/venue-clock.ts';

/** 一根 K 线。`time` 是开盘时间的 epoch 毫秒(与 Vela 的 `OHLCV` 一致)。 */
export interface FeedBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  /** 计价货币成交额(交易所给的原生字段;没有时由调用方按 volume×price 近似)。 */
  quoteVolume?: number;
}

/** 一次读取请求。`venue` 是 venue id(路由里的 `:venue`)。 */
export interface FeedQuery {
  venue: string;
  ticker: string;
  /**
   * manifest 的市场键；多市场 venue 用它选具体市场。
   * 缺省时由 `Venue.bars` 按 ticker 唯一匹配（多匹配则 bad-args）。
   */
  market?: string;
  /** 目录行的资产类别 / 市场类型；只参与市场判定，不进缓存键。 */
  type?: string;
  timeframe: string;
  from?: number;
  to?: number;
  limit?: number;
  /**
   * 交易时段。缺省 = `'regular'`；只影响声明了 clock 的源，连续市场忽略它。
   *
   * 它进内存缓存键，但不进落盘缓存：非 regular 的读不读盘也不写盘（一份缓存
   * 装两套时段会互相覆盖）。
   */
  session?: 'regular' | 'extended';
  /**
   * 这次读取可用的账户凭据（字段名由 provider 决定）。
   *
   * 行情默认不碰凭据；只有 `requiresApiKey` 的 venue（长桥这类）在宿主按工作区
   * 解出连接密钥后才会带上它。**绝不进缓存键、不进日志、不回给客户端**。
   */
  credentials?: Readonly<Record<string, string>>;
  /**
   * 这份快照可以旧多久(毫秒)。缺省按 `liveTtlMs`(1 秒)。
   *
   * 自选日线这种「已收盘、只是拿来算前收」的读可以要 60 秒;图表要实时尾巴,不传。
   * 它只影响**共享层与这一层的内存复用**,不影响上游返回什么。
   */
  ttlMs?: number;
  /**
   * **先画后补**的第一帧:只回盘上现成的那几根,不补缺口、不碰上游。
   *
   * 调用方(图表的 progressive 首屏)拿它先把蜡烛画出来,随后再发一次不带
   * `partial` 的同一窗口请求修正。它**不进内存窗口缓存**:否则修正请求会命中
   * 这份带洞的快照。上游没有可用数据时按普通读走。
   */
  partial?: boolean;
  /**
   * 只回**线上**价：跳过行情湖（冷段）与落盘缓存回退。
   *
   * 湖里那份是「下载好的历史」，它的最后一根可能停在下单前的几分钟甚至几天；
   * 拿它给 paper 撮合，成交价会被算成历史价。开启后读不到新鲜 bar 就以
   * `FeedError` 失败，由调用方决定降级（paper 执行器会回落委托参考价）。
   *
   * 它进两层缓存键，所以一次线上读不会被一份湖上来的旧窗口顶掉；也不写湖、
   * 不触发「读即订阅」。
   */
  online?: boolean;
}

/**
 * 这次读取由哪几层各贡献了多少根 bar。
 *
 * `lake` 是冷段（行情湖）、`cache` 是热段（内存窗口与落盘缓存）、`upstream` 是
 * 这次真的打到了上游；活层（Hub 推送）不在这里，它没有落成一份 bar 来源。
 * Router 只凭这一份计数回答「数据从哪来」与「是不是混的」，不必再猜缓存实现。
 */
export interface FeedSources {
  readonly lake: number;
  readonly cache: number;
  readonly upstream: number;
}

/** 一次读取结果。`asOf` 是这次**真正打到上游**的时刻,缓存命中时保持原值。 */
export interface FeedResult {
  bars: FeedBar[];
  asOf: number;
  /**
   * 这份数据来自落盘缓存的上游失败回退,不是这次打到的上游。
   *
   * `asOf` 同时是那份缓存的写入时刻。**带这个标记的价格不能喂给触发器/准入门**:
   * 拿三小时前的收盘价冒充实时价,会让一次成交看起来"刚好穿过了阈值"。
   */
  stale?: boolean;
  /** 各层贡献的 bar 条数；没有埋点的旧实现不给这个字段（Router 会当成 `unknown`）。 */
  sources?: FeedSources;
}

/**
 * 失败码的封闭集合 —— 路由与客户端适配器都按它翻译。
 *
 * `cancelled` 与 Router 的 `DataErrorCode` 同名同义：`/data` 门面现在走 Router，
 * 取消必须和 `/router/*` 一样落 499，不能再折成 `upstream-error`（502 会让客户端
 * 以为「稍后重试」有意义）。
 */
export type FeedErrorCode = 'not-covered' | 'rate-limited' | 'upstream-error' | 'bad-args' | 'cancelled';

/** 带失败码的错误。 */
export class FeedError extends Error {
  readonly code: FeedErrorCode;
  /**
   * 这次失败已经由数据面（Router 的 `counted()`）计过数。
   *
   * 门面把 Router 的失败重抛成 `FeedError` 时它是 `true`：路由层再计一次会让
   * `/health.errors` 把一次 404 答成两次。构造时的默认 `false` 表示「还没人计过」。
   */
  readonly counted: boolean;
  /**
   * 上限层建议的重试间隔（毫秒）；只有 `rate-limited` 会带。
   *
   * 界面据此说「约 N 秒后自动重试」，而不是让用户连点重试把上游再打一轮。
   */
  readonly retryAfterMs?: number;

  constructor(
    code: FeedErrorCode,
    message: string,
    options: { readonly counted?: boolean; readonly retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = 'FeedError';
    this.code = code;
    this.counted = options.counted === true;
    if (options.retryAfterMs !== undefined && Number.isFinite(options.retryAfterMs)) {
      this.retryAfterMs = Math.max(0, Math.round(options.retryAfterMs));
    }
  }
}

/** `fetch` 请求的最小面。 */
export interface FetchJsonInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** 只要原始字节；不解析 JSON/文本。 */
  binary?: true;
}

/** `fetch` 的可注入面(比 {@link FetchJson} 多一个 signal)。 */
export type FetchImpl = (
  input: string,
  init?: FetchJsonInit & { signal?: AbortSignal },
) => Promise<{
  readonly status: number;
  json(): Promise<unknown>;
  /**
   * 原始响应体。**可选**:它是公开类型,第三方 provider 的替身只实现了 `json()`。
   * 缺它时计量按 `JSON.stringify(body)` 估算字节,读语义不变。
   */
  text?(): Promise<string>;
  /** 原始字节；`binary: true` 时优先用它。 */
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;

/**
 * 上游读取面。注入而不是直接用 `fetch`,于是单测不碰网络。
 *
 * `body` 是解析后的 JSON；响应不是 JSON 时（RSS/XML/纯文本）保留原始字符串，
 * 让 provider 自己解析。上游 204/空 body 仍是 `undefined`。
 */
export type FetchJson = (
  url: string,
  init?: FetchJsonInit,
) => Promise<{ status: number; body: unknown; bytes?: Uint8Array }>;

/** 缺省的上游超时:挂住的 socket 不能让路由/单飞永远 pending。 */
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * 连接被对端掐断时的重拨次数(含第一次)。
 *
 * 网关会成片地「连上了但一个字节不回」(empty reply),下一枪常常就通。只重拨这
 * 一类:超时说明链路本来就慢,重拨会把 10 秒变成 20 秒;DNS/代理拒绝再打也不会变。
 */
const DIAL_ATTEMPTS = 2;

/** 值得再拨一次的 errno 白名单(`fetch` 把原因放在 `cause.code` 上)。 */
const RETRYABLE_DIAL_CODES = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
]);

/**
 * 这次拨号失败是不是「连接被对端掐断」。
 * @param error - 拨号时 reject 的异常。
 * @returns 值得立即再拨一次时为 true。
 */
function isDroppedConnection(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause !== 'object' || cause === null) return false;
  const code = (cause as { code?: unknown }).code;
  return typeof code === 'string' && RETRYABLE_DIAL_CODES.has(code);
}

/** 结构性判断 abort(DOMException 不一定是 `Error` 的实例)。 */
function isAbortError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

/**
 * 连接层失败的原文 + 实际的 errno。
 *
 * `fetch` 只把它压成 `fetch failed`,原因(`UND_ERR_SOCKET` / `ECONNRESET`)在
 * `cause.code` 上。原文必须保留:湖与驱动按消息里的 `fetch failed` / `ECONN`
 * 判断「暂时性」。
 * @param error - 拨号时 reject 的异常。
 * @returns 形如 `fetch failed:UND_ERR_SOCKET`。
 */
function transportDetailOf(error: unknown): string {
  const base = describeError(error);
  const cause = typeof error === 'object' && error !== null ? (error as { cause?: unknown }).cause : undefined;
  const code = typeof cause === 'object' && cause !== null ? (cause as { code?: unknown }).code : undefined;
  return typeof code === 'string' && !base.includes(code) ? `${base}:${code}` : base;
}

/**
 * 用 `fetch` 造一个 {@link FetchJson}。
 *
 * body 解析失败时给 `undefined` 而不是抛:上游在 5xx 时常常回 HTML 错误页,
 * 那既不是网络错误也不是我们认得的 JSON —— 让 venue 的 `parse` 去报「响应解析
 * 失败」比在 HTTP 层说「请求失败」更接近真相。
 *
 * 每次调用都带 `AbortSignal.timeout(timeoutMs)`:一个挂住的上游 socket 不能把
 * 路由与单飞永远留在 pending。abort 折成一句带时长的说明,由 HostFeed 统一映射
 * 成 `upstream-error`。
 * @param doFetch - 注入的 fetch(测试);缺省是全局 `fetch`。
 * @param timeoutMs - 超时毫秒数(测试注入短值);缺省 10 秒。
 * @returns 读取面。
 */
export function createFetchJson(
  doFetch: FetchImpl = (input, init) => fetch(input, init),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  options: {
    readonly meter?: TrafficMeter;
    readonly guard?: OutboundGuard;
    /**
     * 按主机的配额闸门。与 `guard` 是两层:
     *
     * · `guard` 按 **host + pathname** 退避:同一个端点失败后短时间内不再打;
     * · `gate` 按 **host** 限速与退避:同一台主机的所有端点共用一份配额 ——
     *   上游按 IP 记配额时,端点级退避挡不住「换个端点继续打」。
     *
     * 省略它 = 不设闸(测试与直接调用 `createFetchJson` 的地方)。生产路径由
     * 运行时注入同一份实例,所以所有 provider 共用一份账。
     */
    readonly hostGate?: HostGate;
    readonly semaphore?: Semaphore;
    /** 结构化遥测出口;每个出站请求一条 `feed.request`。 */
    readonly telemetry?: (name: string, fields: Record<string, string | number | boolean | null>) => void;
  } = {},
): FetchJson {
  const meter = options.meter;
  const guard = options.guard;
  const hostGate = options.hostGate;
  const semaphore = options.semaphore;
  const telemetry = options.telemetry;
  return async (url, init) => {
    /*
     * 上限在**拨号之前**,而且分两步:
     *
     *  1. 冷却中直接拒 —— 不带排队。已经知道这台主机在退避时,再排一秒纯属浪费;
     *  2. 没冷却就排队拿令牌 —— 突发之外的请求按补充速度放行,而不是全打出去。
     *
     * 端点级退避夹在中间:它比主机级更便宜(一个 Map 查表),先在本地挡掉
     * 「同一个端点刚坏过」的那一类。
     */
    const hostLeft = hostGate?.cooling(url) ?? 0;
    if (hostLeft > 0) {
      throw new FeedError(
        'rate-limited',
        `上游主机正在退避，约 ${Math.max(1, Math.ceil(hostLeft / 1000))} 秒后自动重试。`,
        { retryAfterMs: hostLeft },
      );
    }
    /*
     * 退避在**拨号之前**:上一次读这个端点是超时/5xx,这一次连请求都不发。
     * 这是打断「慢链路 → 超时 → 立刻重试 → 更慢」那条死循环的唯一一刀。
     */
    const wait = guard?.admit(url);
    if (wait !== undefined) {
      throw new FeedError('rate-limited', '上游请求正在退避，下一轮自动重试。', { retryAfterMs: wait });
    }
    if (hostGate !== undefined) {
      try {
        await hostGate.acquire(url);
      } catch (error) {
        if (error instanceof HostGateError) {
          throw new FeedError('rate-limited', error.message, { retryAfterMs: error.retryAfterMs });
        }
        throw error;
      }
    }
    let signal: AbortSignal | undefined;
    let status = 0;
    let raw: string | undefined;
    let body: unknown;
    let bytes: Uint8Array | undefined;
    /** 真正拨了几枪(重拨算在内),错误消息据此说清「试过几次」。 */
    let dials = 0;
    try {
      /*
       * 超时**从真正拨号那一刻**开始算,不是从排队那一刻。
       *
       * 并发闸里排队的请求还没有发出任何一个字节;让它们的计时器先跑,排队超过
       * 十秒的那批就会「还没发出去就超时」—— 而它们还会把这条端点推进 60 秒冷却,
       * 于是慢链路上图表会整分钟不动。这正是要消灭的那种假失败。
       */
      const dial = (): Promise<Awaited<ReturnType<FetchImpl>>> => {
        signal = AbortSignal.timeout(timeoutMs);
        dials += 1;
        return doFetch(url, { ...init, signal });
      };
      /*
       * 重拨在 `guard.fail` 之前:一次抖动不该把这条端点关进 2 秒冷却,否则
       * 5 秒一轮的图表会把「闪断一次」看成「一分钟连不上」。
       *
       * 只有幂等请求重拨:POST 可能已经在服务端生效(下单、写库),重发等于
       * 赌「那次失败发生在发送之前」。
       */
      const method = (init?.method ?? 'GET').toUpperCase();
      const attempts = method === 'GET' || method === 'HEAD' ? DIAL_ATTEMPTS : 1;
      const dialWithRetry = async (): Promise<Awaited<ReturnType<FetchImpl>>> => {
        for (let left = attempts; ; left -= 1) {
          try {
            return await (semaphore === undefined ? dial() : semaphore.run(dial));
          } catch (error) {
            if (left <= 1 || !isDroppedConnection(error)) throw error;
          }
        }
      };
      const response = await dialWithRetry();
      status = response.status;
      if (init?.binary === true) {
        /*
         * 官方文件（xls/xlsx/GBK HTML）不是 JSON：`text()` 会按 UTF-8 解码，
         * 中文字节与二进制都会丢。这里只要原始字节，body 保持 undefined。
         */
        if (typeof response.arrayBuffer === 'function') {
          try {
            bytes = new Uint8Array(await response.arrayBuffer());
          } catch (error) {
            if (isAbortError(error)) throw error;
            bytes = undefined;
          }
        } else if (typeof response.text === 'function') {
          try {
            bytes = new TextEncoder().encode(await response.text());
          } catch (error) {
            if (isAbortError(error)) throw error;
            bytes = undefined;
          }
        }
      } else if (typeof response.text === 'function') {
        try {
          raw = await response.text();
        } catch (error) {
          // 读 body 时也可能被同一个 signal 打断 —— 那同样要说「超时」,
          // 而不是被当成坏 JSON 降级成 undefined。
          if (isAbortError(error)) throw error;
          raw = '';
        }
        try {
          body = raw === '' ? undefined : JSON.parse(raw);
        } catch {
          // 非 JSON 响应（RSS/XML/纯文本）保留原文；provider 自己决定怎么读。
          body = raw;
        }
      } else {
        try {
          body = await response.json();
        } catch (error) {
          if (isAbortError(error)) throw error;
          body = undefined;
        }
      }
    } catch (error) {
      // 超时与网络错误都是「暂时性」:退避它,别让 5 秒一轮的调用方把它变成风暴。
      guard?.fail(url);
      hostGate?.fail(url);
      if (isAbortError(error)) {
        // 带核心错误码：驱动自己的 classifyError 只认识各自上游的异常，不该让它
        // 把一条中文超时提示猜成 fatal（湖里曾因此把超时写成永久 error attempt）。
        throw new FeedError('upstream-error', `上游请求超时(${timeoutMs}ms),请稍后重试。`);
      }
      /*
       * 原文只有一句 `fetch failed`（实际的 errno 在 `cause.code` 里），面板上
       * 既看不懂也没法判断该不该等 —— 保留原文（各驱动按它分类）再补上 errno。
       */
      throw new FeedError(
        'upstream-error',
        `上游连接失败(${transportDetailOf(error)})${dials > 1 ? `，已重试 ${dials - 1} 次` : ''}。`,
      );
    } finally {
      const route = routeOf(url, init?.method);
      const responseBytes = bytes !== undefined
        ? bytes.byteLength
        : raw === undefined
          // 替身没有 `text()`:只能按序列化后的长度估,量级对了就够诊断。
          ? (body === undefined ? 0 : Buffer.byteLength(JSON.stringify(body), 'utf8'))
          : Buffer.byteLength(raw, 'utf8');
      meter?.record({
        host: hostOf(url),
        route,
        requestBytes: typeof init?.body === 'string' ? Buffer.byteLength(init.body, 'utf8') : 0,
        responseBytes,
        ok: status >= 200 && status < 300,
      });
      telemetry?.('feed.request', {
        host: hostOf(url),
        route,
        ok: status >= 200 && status < 300,
        bytes: responseBytes,
      });
    }
    /*
     * 状态码也是失败的一种:429 是交易所明说「别来了」,5xx 是它自己坏了。
     * 4xx 里的其余(400/404)是调用方的错 —— 退避它只会把参数错误藏起来。
     */
    if (status >= 200 && status < 300) {
      guard?.succeed(url);
      hostGate?.succeed(url);
    } else if (status === 429 || status >= 500) {
      guard?.fail(url);
      hostGate?.fail(url);
    }
    return bytes === undefined ? { status, body } : { status, body, bytes };
  };
}

/** `URL` 出错不该让一次成功的读取变成异常:计量只是旁路。 */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** 路由 = 方法 + pathname;query 丢掉(它是基数炸弹,见 meter 的文件头)。 */
function routeOf(url: string, method: string | undefined): string {
  try {
    return `${(method ?? 'GET').toUpperCase()} ${new URL(url).pathname}`;
  } catch {
    return `${(method ?? 'GET').toUpperCase()} ${url}`;
  }
}

/**
 * `createFetchJson` 的依赖面(代理与超时)。
 *
 * `createProxy` 是给测试的接缝:选中代理时用它造出站读取面,而不用真的拨号。
 * 生产路径缺省就是 {@link createProxyFetch}。
 */
export interface FeedTransportOptions {
  /** 注入的上游读取面;直连时用它(代理生效时**不**用它,免得绕过代理)。 */
  readonly fetchImpl?: FetchImpl;
  /** 超时毫秒数;缺省 10 秒。 */
  readonly timeoutMs?: number;
  /** 诊断出口(代理配置无效时用)。 */
  readonly warn?: (message: string) => void;
  /** 测试接缝:用给定代理造一个出站读取面。 */
  readonly createProxy?: (endpoint: ProxyEndpoint) => FetchImpl;
  /**
   * 出站计量。**每个工作区一份**(见 `meter.ts` 的 `trafficMeterFor`) ——
   * 用同一个实例,`/health` 才答得出「这个工作区刚拉了多少」。
   */
  readonly meter?: TrafficMeter;
  /** 失败退避;每个工作区一份(与 meter 同生命周期)。 */
  readonly guard?: OutboundGuard;
  /**
   * 按主机的出站配额;进程里只该有一份(见 `host-gate.ts`)。
   *
   * 它按**主机**记,所以不能像 `guard` 那样按工作区各造一份 —— 同一个出口 IP
   * 的配额不会因为页面换了工作区就重置。
   */
  readonly hostGate?: HostGate;
  /** 并发闸;一次 tick 里 26 个标的各一条请求,必须先排队再拨号。 */
  readonly semaphore?: Semaphore;
  /** 结构化遥测出口;每个出站请求一条 `feed.request`。 */
  readonly telemetry?: (name: string, fields: Record<string, string | number | boolean | null>) => void;
}

/**
 * 按设置造上游读取面。
 *
 * 代理**只在启用且地址合法时**生效:填了 `socks5://…` 或一个拼错的地址会回退到
 * 直连并告警 —— 静默直连会让用户以为流量走了代理,静默失败则让行情整个不可用,
 * 两者都比一句明确的告警坏。
 * @param settings - 规整后的设置。
 * @param options - 注入面。
 * @returns 上游读取面。
 */
/** 只有给了 meter 才多传一个对象:旧调用方的三参形态保持不变。 */
function meterOption(options: FeedTransportOptions): {
  meter?: TrafficMeter;
  guard?: OutboundGuard;
  hostGate?: HostGate;
  semaphore?: Semaphore;
  telemetry?: (name: string, fields: Record<string, string | number | boolean | null>) => void;
} {
  return {
    ...(options.meter === undefined ? {} : { meter: options.meter }),
    ...(options.guard === undefined ? {} : { guard: options.guard }),
    ...(options.hostGate === undefined ? {} : { hostGate: options.hostGate }),
    ...(options.semaphore === undefined ? {} : { semaphore: options.semaphore }),
    ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }),
  };
}

export function createFetchJsonForProxy(
  proxy: ProxySettings,
  options: FeedTransportOptions = {},
): FetchJson {
  const endpoint = proxy.enabled ? parseProxyUrl(proxy.url) : undefined;
  if (endpoint === undefined) {
    if (proxy.enabled) {
      options.warn?.(`[dsh-invest] 代理地址不可用(只支持 http://),已回退直连:${proxy.url}`);
    }
    return createFetchJson(options.fetchImpl, options.timeoutMs, meterOption(options));
  }
  const proxied = (options.createProxy ?? createProxyFetch)(endpoint);
  return createFetchJson(proxied, options.timeoutMs, meterOption(options));
}

export function createFetchJsonFor(
  settings: InvestSettings,
  options: FeedTransportOptions = {},
): FetchJson {
  return createFetchJsonForProxy(settings.proxy, options);
}

/** `createHostFeedFor` 的构造面:传输面 + 插件 venue。 */
export interface HostFeedBuildOptions extends FeedTransportOptions {
  /** 注册表里的插件 venue;它们没有 `settings.providers` 配置,代理走全局。 */
  readonly pluginVenues?: readonly Venue[];
  /** 交易所 Key 派生源的 venue 工厂;缺省只认核心 Binance。 */
  readonly exchangeVenueFor?: ExchangeVenueFactory;
  /** 诊断出口；目前只用于「配置源与插件 venue 同 id」的告警。 */
  readonly warn?: (message: string) => void;
  /** 落盘缓存;不给则不碰磁盘(测试默认不碰)。 */
  readonly diskCache?: BarsDiskCache;
  /** 目录快照优先；返回 undefined 才走旧的 /symbols 缓存。 */
  readonly catalogSymbols?: (venue: string) => Promise<FeedSymbolsResult | undefined>;
  /** 湖里的标的目录(见 `HostFeedOptions.lakeIndex`)。 */
  readonly lakeIndex?: (query: { readonly venue: string; readonly marketType: string })
    => Promise<readonly LakeInstrumentRow[] | undefined>;
};

/**
 * 按设置造一个宿主行情缓存。
 *
 * 每次设置变化都造一个新的实例(见 `host/settings/runtime.ts`):旧实例的 LRU 与
 * 单飞属于旧配置,留着它等于让「改了 baseUrl」在第一次请求时被旧缓存盖掉。
 * @param settings - 规整后的设置。
 * @param options - 注入面。
 * @returns 行情缓存。
 */
export function createHostFeedFor(
  settings: InvestSettings,
  options: HostFeedBuildOptions = {},
): HostFeed {
  const venues = createVenues(
    settings,
    options.pluginVenues ?? [],
    options.exchangeVenueFor,
    options.warn,
  );
  const transports = new Map<string, FetchJson>();
  const transportFor = (venueId: string): FetchJson => {
    let transport = transports.get(venueId);
    if (transport === undefined) {
      // 插件 venue 不在 settings.providers 里:没有 per-venue 配置时跟随全局代理。
      const provider = hostProviderOf(settings, venueId);
      const proxy = provider === undefined ? settings.proxy : providerProxyOf(settings, provider);
      transport = createFetchJsonForProxy(proxy, options);
      transports.set(venueId, transport);
    }
    return transport;
  };
  return createHostFeed({
    fetchJsonForVenue: transportFor,
    venues,
    ...(options.diskCache === undefined ? {} : { diskCache: options.diskCache }),
    ...(options.lakeIndex === undefined ? {} : { lakeIndex: options.lakeIndex }),
  });
}

/**
 * 一个可枚举的标的。
 *
 * 这是宿主自己的形状,客户端再映射成 Vela 的 `SymbolDescriptor`(浏览器半不 import
 * 宿主代码);字段刻意只留三个下游真的会用的。
 */
export interface VenueSymbol {
  /** 上游认的写法(路由的 `ticker`)。 */
  ticker: string;
  /**
   * 这个标的属于哪个市场（规范 `marketKey`）。manifest 投影会带上它，
   * Router 的 `catalog({market})` 靠它过滤；旧注册项没有这一轴。
   */
  market?: MarketKey;
  /** 人类可读的一行,如 `BTC / USDT`。 */
  description?: string;
  /** 资产类别,如 `crypto` / `futures`。 */
  type?: string;
  /** 基础资产（`BTC`）；目录行给得出时才带，展示层不必再从描述里推。 */
  base?: string;
  /** 计价资产（`USDT`）。 */
  quote?: string;
  /** 上游状态词。 */
  status?: string;
  /** 目录里的最新价（预测市场是事件价格）；`/symbols` 会带上它。 */
  price?: number;
  /** 总市值（上游计价币种的基本单位）；没有该字段的源不写。 */
  marketCap?: number;
  /** 流通市值；单位同 {@link marketCap}。 */
  floatMarketCap?: number;
  /** 成交额（基本单位）。 */
  turnover?: number;
  /** 成交量（上游口径）。 */
  volume?: number;
  /** 涨跌幅（百分数）。 */
  changePct?: number;
  /** 多 outcome 事件 id；`/symbols` 会带上它。 */
  eventId?: string;
  /** 事件标题。 */
  eventTitle?: string;
  /** outcome 下标。 */
  outcomeIndex?: number;
  /**
   * 最小价格变动。只给 `getSymbolInfo` 用(价格轴的小数位靠它),`/symbols` 路由
   * 会把这个字段剥掉 —— 枚举上千条时它只是噪音。
   */
  mintick?: number;
  /**
   * 这个标的的交易所时钟(时区/时段)。只给 `getSymbolInfo` 用,`/symbols` 会剥掉。
   *
   * 由 `Venue.clockOf(ticker) ?? Venue.clock` 解析;没有目录的源(长桥)靠它
   * 回答 `{ticker, clock}`。
   */
  clock?: VenueClock;
  /**
   * 这个标的的能力（可选）。只给 `getSymbolInfo` 用，`/symbols` 会剥掉。
   *
   * Vela 的 `capabilitiesFor` 是同步的，所以宿主把它放在 `/symbol` 响应里，
   * 客户端在 `getSymbolInfo` 时缓存后再同步回答。
   */
  capabilities?: ProviderVenueCapabilities;
}

/** 一次标的枚举结果。`asOf` 是宿主**缓存**这份列表的时刻。 */
export interface FeedSymbolsResult {
  symbols: VenueSymbol[];
  asOf: number;
}

/** 冷段（湖）覆盖查询。只读冷段，不触发上游。 */
export interface FeedCoverageQuery {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
}

/** 冷段覆盖：`bars` 是湖里这个区间的根数，`gaps` 是湖没覆盖到的区间。 */
export interface FeedCoverage {
  readonly complete: boolean;
  readonly bars: number;
  readonly gaps: readonly { readonly from: number; readonly to: number }[];
}

/** 宿主行情缓存。 */
export interface HostFeed {
  /**
   * 单飞账本的入口。Router 用它把「同一窗口只打一次上游」并进同一本账；
   * 没有它（测试替身）时调用方自己退化为直接调用。
   */
  fly?<T>(key: string, work: () => Promise<T>): Flight<T>;
  /**
   * 单飞账本快照。
   *
   * **当前没有生产消费者**（`/health` 的 `singleFlight` 由 Router 计数）。留着是
   * 给测试与本地诊断的观察口；不要把它当成运维接口的承诺。
   */
  flightStats?(): { readonly inflight: number; readonly joined: number; readonly completed: number };
  /** 读一段序列。失败以 `FeedError` reject。 */
  bars(query: FeedQuery): Promise<FeedResult>;
  /**
   * 列一个 venue 的标的(供图表的选择器搜索)。
   *
   * 失败以 `FeedError` reject:源不可枚举是 `not-covered`,上游挂了是
   * `upstream-error` —— 两者在界面上是「这个源没有列表」与「稍后重试」的区别。
   */
  symbols(venue: string): Promise<FeedSymbolsResult>;
  /**
   * 一个标的的元数据(最小价格变动等),给引擎的 `syminfo.*` 与价格轴小数位用。
   *
   * 有目录时从**同一份**标的列表缓存里查,不额外打上游;没有目录时,只要 venue
   * 声明了时钟,也能回答 `{ticker, clock}`(长桥按 `.HK/.US/.SG` 给时钟,没有
   * 标的目录)。两者都没有时 `not-covered`。
   *
   * 可选:没有标的目录也没有时钟的宿主实现答不了这个问题,路由据此回 404 —— 与
   * 「源不认识这个标的」同一个状态码,引擎在两种情况下都自己兜底。
   *
   * `market` 是多市场 venue 的身份轴:同一个 ticker 可能同时挂在 stock 与 etf
   * 下(腾讯就是这样),不给它就只能取目录里第一条,和用户选的市场无关。
   */
  symbolInfo?(venue: string, ticker: string, market?: string): Promise<VenueSymbol>;
  /**
   * 一个标的的开市窗口(可选能力)。
   *
   * `session` 选择常规/扩展时段;返回升序、两端半开的 `[start, end)` 窗口。
   * 没有时钟的 venue(连续市场)回整段区间。Vela 只在
   * `SymbolInfo.session !== '24x7'` 时调用它,用来推导开市/休市状态。
   */
  calendar?(venue: string, ticker: string, range: {
    readonly from: number;
    readonly to: number;
    readonly session: 'regular' | 'extended';
  }): Promise<{ readonly windows: ReadonlyArray<readonly [number, number]> }>;
  /** 这个实例认识的 venue(含 `lake` 映射);共享层据此把读请求翻成湖里的序列键。 */
  readonly venues?: readonly Venue[];
  /**
   * 一个 venue 的 24 小时快照(可选能力)。
   *
   * 60 秒缓存 + 单飞:一份全市场快照是几百 KB 到 2 MB,而页面上的筛选一分钟只
   * 需要一次。「前端不取数」之后这就是唯一的来源。
   */
  tickers?(venue: string): Promise<FeedTickersResult>;
  /**
   * 冷段（行情湖）在 `[from, to]` 内的覆盖（可选能力）。
   *
   * 刻意**只读湖**：不补缺口、不触发上游、不写盘。Router 的 `coverage()` 用它
   * 回答「这段值不值得回源」，而不是让一次覆盖查询自己变成一次上游读。
   */
  coverage?(query: FeedCoverageQuery): Promise<FeedCoverage>;
}

/** 构造参数。 */
export interface HostFeedOptions {
  /** 上游读取面(没有 per-venue 时的缺省)。 */
  readonly fetchJson?: FetchJson;
  /** 按 venue 选上游读取面;用于每个源自己的代理。 */
  readonly fetchJsonForVenue?: (venueId: string) => FetchJson;
  /** 覆盖 venue 集合(测试/扩展用),缺省是三个内置 venue。 */
  readonly venues?: readonly Venue[];
  /** 时钟(测试注入)。 */
  readonly now?: () => number;
  /** LRU 容量(条序列),缺省 256。 */
  readonly capacity?: number;
  /** 含形成中那根的窗口能复用多久(毫秒),缺省 {@link DEFAULT_LIVE_TTL_MS}。 */
  readonly liveTtlMs?: number;
  /** 标的列表能复用多久(毫秒),缺省 {@link DEFAULT_SYMBOLS_TTL_MS}。 */
  readonly symbolsTtlMs?: number;
  /**
   * 同一次读(同窗口)刚因上游不可用失败后,多久之内直接复用同一个错误而不重跑
   * 链路(毫秒),缺省 {@link DEFAULT_NEGATIVE_TTL_MS};0 关闭。
   *
   * 只记 `upstream-error`(连接被掐断/解析不了):429 是上游明说「别来了」,由
   * 出站守卫按端点回答更准确,也不该让一次限速把窗口冻住 5 秒。
   */
  readonly negativeTtlMs?: number;
  /**
   * 落盘缓存(按源/标的/周期分文件)。读路径**只读**它（上游失败时回退）；
   * 写者是实时 live recorder（`live-bar-recorder.ts`），不是这里。
   * 不给则完全不碰磁盘。缓存永远不是权威，所以它的失败只走 `warn`。
   */
  readonly diskCache?: BarsDiskCache;
  /** 目录快照优先；返回 undefined 才走旧的 /symbols 缓存。 */
  readonly catalogSymbols?: (venue: string) => Promise<FeedSymbolsResult | undefined>;
  /**
   * 湖里的标的目录(`_cache/lake.sqlite` 的 `instrument` 表)。
   *
   * 给了就**先读它**(目录与 K 线同一个来源),空/失败才落回磁盘与上游 —— 否则会
   * 出现「图上能画、选择器里搜不到」的两份缓存。
   */
  readonly lakeIndex?: (query: {
    readonly venue: string;
    readonly marketType: string;
  }) => Promise<readonly LakeInstrumentRow[] | undefined>;
};

/** 湖里的一行标的(只取目录需要的字段)。 */
export interface LakeInstrumentRow {
  readonly symbol: string;
  readonly marketType: string;
  readonly status: string;
  /** 展示名;缺省时用 symbol 当描述(与旧行为一致)。 */
  readonly name?: string;
  readonly tickSize?: number;
}

/** `limit` 的缺省值与上限;路由也按上限校验。 */
export const DEFAULT_LIMIT = 300;
/** 单次请求的 K 线上限。 */
export const MAX_LIMIT = 5000;
/** 缺省 LRU 容量(条序列)。 */
const DEFAULT_CAPACITY = 256;
/**
 * 含「正在形成的那根 K 线」的窗口能复用多久。
 *
 * 必须明显小于调用方的轮询间隔:Vela 在没有 `subscribe` 的 provider 上每 3 秒拉一次
 * 尾巴,TTL 若覆盖整个周期,那 3 秒一次拿到的全是同一份快照。1 秒的意思是「同一秒
 * 内多个消费方共享一次上游」,而不是「一分钟一次」。
 */
const DEFAULT_LIVE_TTL_MS = 1_000;
/**
 * 标的列表能复用多久。
 *
 * 交易所的标的清单是一天变几次的东西,而一次 `exchangeInfo` 是几 MB:每次图表挂载
 * 都重拉既慢又容易被限速。一小时是「新上架的币最多一小时就能搜到」与请求量之间的
 * 折中;失败不缓存,所以上游恢复后下一次查询立刻生效。
 */
const DEFAULT_SYMBOLS_TTL_MS = 60 * 60 * 1000;

/** 校验并夹紧 `limit`;上限取传输层与 venue 两者更小的那个。 */
function normalizeLimit(limit: number | undefined, venue: Venue): number {
  if (limit === undefined) return Math.min(DEFAULT_LIMIT, venue.maxLimit);
  if (!Number.isFinite(limit)) {
    throw new FeedError('bad-args', 'limit 必须是有限数。');
  }
  return Math.min(MAX_LIMIT, venue.maxLimit, Math.max(1, Math.floor(limit)));
}

/**
 * 把时刻对齐到它所在 bar 的开盘时间。
 *
 * 只对**调用方没给**的窗口用:显式 from/to 原样透传(调用方说了算),而缺省窗口
 * 必须按周期取整,否则每一毫秒的 `now()` 都是新键,缓存永远命中不了 —— 反过来
 * 用原始 query(空窗口)做键,则永远命中第一根 bar。取整后同一根 bar 内共享缓存,
 * 跨到下一根自然重拉。
 * @param time - 时刻(epoch ms)。
 * @param barMs - 一根 bar 的毫秒数。
 * @returns bar 开盘时间。
 */
function bucketOf(time: number, barMs: number): number {
  return Math.floor(time / barMs) * barMs;
}

/**
 * 一个 venue 对某个标的的时钟。
 *
 * `clockOf` 是外部代码：它抛错只该让这个标的退回 venue 级时钟，不该冒到路由。
 * 返回值再规整一次；坏时钟按「没有时钟」处理（连续市场）。
 */
function clockOfVenue(venue: Venue, ticker: string): VenueClock | undefined {
  let resolved = venue.clock;
  if (venue.clockOf !== undefined) {
    try {
      resolved = venue.clockOf(ticker) ?? venue.clock;
    } catch {
      resolved = venue.clock;
    }
  }
  return normalizeVenueClock(resolved);
}

/**
 * 缺省窗口的 `to`。
 *
 * 交易所收盘后，「最近 N 根」按墙钟往前推会整段落在闭市时间：1m 的 320 根只覆盖
 * 五小时，收盘后一根都不剩。图上是空的，但源并没有坏。有时钟的源改从最后一场
 * 已收盘的交易时段结尾往回取，盘前 / 午休 / 周末 / 假期都落回同一场。
 *
 * 显式 `from` / `to` 不走这里：那是调用方钉死的窗口，不由宿主猜。
 */
function defaultTo(
  venue: Venue,
  ticker: string,
  session: 'regular' | 'extended',
  at: number,
  barMs: number,
): number {
  const bucket = bucketOf(at, barMs);
  const end = bucket + barMs - 1;
  // 扩展时段有自己的收盘时间，`sessionAt` 只认常规场。
  if (session !== 'regular') return end;
  const last = sessionAt(clockOfVenue(venue, ticker), at);
  if (last === undefined || last.open) return end;
  return last.end;
}

/** 校验后的请求,内部用。 */
interface NormalizedQuery {
  readonly venue: Venue;
  readonly ticker: string;
  /** 显式市场；缺省由 venue 按 ticker 唯一匹配。 */
  readonly market?: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
  readonly limit: number;
  /** `to` 所在那根 bar 的收盘时刻:判断这一份里有没有"还在形成中"的那根。 */
  readonly barEnd: number;
  /** 归一后的时段；缺省 `regular`。 */
  readonly session: 'regular' | 'extended';
  /** 只在 `requiresApiKey` 的 venue 上有值；不参与缓存键。 */
  readonly credentials?: Readonly<Record<string, string>>;
  readonly cacheKey: string;
  readonly windowKey: string;
  readonly ttlMs?: number;
  /** 只读线上：不读湖、不回退落盘缓存。 */
  readonly online: boolean;
}

/** 校验参数;任何不合规都折成 `FeedError`。 */
function normalizeQuery(
  query: FeedQuery,
  venues: readonly Venue[],
  now: () => number,
): NormalizedQuery {
  const venue = venues.find((candidate) => candidate.id === query.venue);
  if (venue === undefined) {
    throw new FeedError('not-covered', `没有这个 venue:${String(query.venue)}。`);
  }
  const ticker = typeof query.ticker === 'string' ? query.ticker.trim() : '';
  if (ticker === '') {
    throw new FeedError('bad-args', 'ticker 不能为空。');
  }
  if (venue.accepts !== undefined) {
    /*
     * 插件 venue 的 `accepts` 是外部代码:它抛错只该让这一只票变成 not-covered,
     * 不该以裸异常冒到路由。`accepts` 只回答形状,不回答「代码存不存在」——
     * 后者仍然由上游的空数据回答(upstream-error)。
     */
    let accepted = false;
    try {
      accepted = venue.accepts(ticker);
    } catch {
      accepted = false;
    }
    if (!accepted) {
      throw new FeedError('not-covered', `${venue.id} 不认识标的 ${ticker}。`);
    }
  }
  if (typeof query.timeframe !== 'string' || !venue.timeframes.includes(query.timeframe)) {
    throw new FeedError('not-covered', `${venue.id} 不支持周期 ${String(query.timeframe)}。`);
  }
  const session = query.session ?? 'regular';
  if (session !== 'regular' && session !== 'extended') {
    throw new FeedError('bad-args', `session 只能是 regular 或 extended，收到 ${String(query.session)}。`);
  }
  const limit = normalizeLimit(query.limit, venue);
  const barMs = timeframeMs(query.timeframe);
  /*
   * 缺省窗口的 `to` 是**当前这根 bar 的最后一毫秒**,不是它的开盘时间。
   *
   * 交易所把 `endTime` 恰好吃在开盘时刻上时**不含**那根(实测 Binance:endTime =
   * 当前 bar 的 openTime 时,正在形成的那根不在响应里)—— 于是窗口里最新的永远是
   * 上一根已收盘的 bar,图上没有形成中的蜡烛:最新价只在每根收盘时跳一次,看起来
   * 就是"静态的"。`to` 取到 bar 末尾就把它包进来。
   *
   * 键仍然按 bar 稳定(同一个桶里 `to` 不变),一根之内的"它会变"由 `freshUntil`
   * 表达(见文件头不变量 3)。
   *
   * 「最近 N 根」且 `from` 也没给时，闭市中的源按最后一场已收盘的时段取 `to`
   * (见 {@link defaultTo})。
   */
  const at = now();
  const bucketEnd = bucketOf(at, barMs) + barMs - 1;
  const to = query.to ?? (query.from === undefined ? defaultTo(venue, ticker, session, at, barMs) : bucketEnd);
  if (!Number.isFinite(to)) {
    throw new FeedError('bad-args', 'to 必须是有限数。');
  }
  const from = query.from ?? to - limit * barMs;
  if (!Number.isFinite(from)) {
    throw new FeedError('bad-args', 'from 必须是有限数。');
  }
  if (from > to) {
    // 反过来的窗口到了 Binance 会变成一个 400,而 400 已被映射成
    // not-covered(未知标的)—— 那会把「参数写反」误报成「没有这只票」。
    throw new FeedError('bad-args', 'from 不能晚于 to。');
  }
  return {
    venue,
    ticker,
    ...(query.market === undefined ? {} : { market: query.market }),
    timeframe: query.timeframe,
    from,
    to,
    limit,
    barEnd: bucketOf(to, barMs) + barMs,
    session,
    ...(query.credentials === undefined ? {} : { credentials: query.credentials }),
    // 缓存键:**不含窗口**。窗口记在缓存值上(见文件头不变量 3)。
    // 时段必须进键:同一根 bar 的 regular 与 extended 是两份不同的答案。
    // 线上/湖上两份答案也不能互相顶掉:湖那根可能停在前几天。
    cacheKey: [venue.id, query.market ?? '', ticker, query.timeframe, session, query.online === true ? 'online' : ''].join('\u0000'),
    // 调用方声明的「可以旧多久」;非法值忽略(不因为一个提示字段把读打回 400)。
    ...(typeof query.ttlMs === 'number' && Number.isFinite(query.ttlMs) && query.ttlMs >= 0
      ? { ttlMs: query.ttlMs }
      : {}),
    // 键用**生效窗口**:缺省窗口已按 bar 取整,显式窗口原样。limit 也进键,
    // 所以「只改 limit」同样会重拉,而不是把宽窗口的答案当窄窗口的。
    windowKey: `${from}:${to}:${limit}`,
    online: query.online === true,
  };
}

/** 复制 bar 数组与每个 bar:调用方改了返回值也不能污染缓存。 */
function cloneBars(bars: readonly FeedBar[]): FeedBar[] {
  return bars.map((bar) => ({ ...bar }));
}

/**
 * 把落盘缓存的全部内容裁成这次请求要的窗口。
 *
 * 缓存文件里是一整段滚动历史(可能几千根),直接回给「要最近 5 根」的轮询会让
 * 图表多画一大截;裁窗口与 `normalizeQuery` 用的是同一组 from/to/limit,所以
 * 回退结果与上游结果的形状一致 —— 调用方不需要为「这份是旧的」多写一条分支。
 * @param bars - 缓存里的 K 线(按时间升序)。
 * @param request - 已归一化的请求。
 * @returns 落在窗口内的副本。
 */
function windowOf(bars: readonly FeedBar[], request: NormalizedQuery): FeedBar[] {
  const inside = bars.filter((bar) => bar.time >= request.from && bar.time <= request.to);
  const sliced = inside.length > request.limit ? inside.slice(inside.length - request.limit) : inside;
  return cloneBars(sliced);
}

/** 缓存条目。`windowKey` 让「同 key 不同窗口」能被识别出来。 */
interface CacheEntry {
  readonly bars: FeedBar[];
  readonly asOf: number;
  readonly windowKey: string;
  /** 过了这个时刻就重拉;`Infinity` = 已收盘的窗口,永不重拉。 */
  readonly freshUntil: number;
}

/**
 * 这一份结果能复用多久。
 *
 * 窗口的 `barEnd` 还没到 = 里面那根**正在形成**,它会随成交改写,所以只新鲜到
 * 「下次轮到它变化」为止。已收盘的窗口(`barEnd` 已经过去)一个字节都不会再变,
 * 用 `Infinity` 让缓存对它们真正生效。
 * @param request - 生效窗口与周期。
 * @param asOf - 这次真正打到上游的时刻。
 * @param liveTtlMs - 形成中窗口的复用上限。
 * @returns 缓存条目的过期时刻。
 */
function freshUntilOf(request: NormalizedQuery, asOf: number, liveTtlMs: number): number {
  if (request.barEnd <= asOf) return Number.POSITIVE_INFINITY;
  // 调用方能声明「这份快照可以旧多久」;形成中的那根仍然只新鲜到它结束。
  const ttl = Math.max(liveTtlMs, request.ttlMs ?? 0);
  return Math.min(asOf + ttl, request.barEnd);
}

/** 打一次上游并把一切失败折成 `FeedError`。 */
async function fetchBars(
  request: NormalizedQuery,
  fetchJson: FetchJson,
  now: () => number,
): Promise<FeedResult> {
  /*
   * SDK 型源(ccxt 这类有状态客户端)走这里:它拿核心的出站面自己发请求,
   * 核心只负责排序去重与错误分类。纯 REST 源继续走 request/parse。
   */
  if (request.venue.bars !== undefined) {
    let sdkBars: readonly FeedBar[];
    try {
      sdkBars = await request.venue.bars({
        ticker: request.ticker,
        ...(request.market === undefined ? {} : { market: request.market }),
        timeframe: request.timeframe,
        from: request.from,
        to: request.to,
        limit: request.limit,
        session: request.session,
        ...(request.credentials === undefined ? {} : { credentials: request.credentials }),
      }, { fetchJson });
    } catch (error) {
      /*
       * 已经带分类的 FeedError 原样保留:核心的出站守卫(退避)抛的就是
       * `rate-limited`,再折一次会让「稍后重试」变成 `upstream-error`。
       * 其余错误交给 SDK 源自己的分类器。
       */
      const code = error instanceof FeedError
        ? error.code
        : (request.venue.classifyError?.(error) ?? 'upstream-error');
      throw new FeedError(code, `${request.venue.id} 取数失败:${describeError(error)}`);
    }
    try {
      return { bars: normalizeBars(sdkBars), asOf: now() };
    } catch (error) {
      throw new FeedError('upstream-error', `${request.venue.id} 响应解析失败:${describeError(error)}`);
    }
  }
  const requestOf = request.venue.request;
  const parseOf = request.venue.parse;
  if (requestOf === undefined || parseOf === undefined) {
    throw new FeedError('upstream-error', `${request.venue.id} 既没有 request/parse,也没有 bars。`);
  }
  let response: { status: number; body: unknown };
  try {
    // 构造请求也算这一步:超大日期会让 `Date#toISOString` 抛 RangeError,
    // 那同样是上游层失败,不该以裸异常冒到路由。
    const upstream = requestOf({
      ticker: request.ticker,
      timeframe: request.timeframe,
      from: request.from,
      to: request.to,
      limit: request.limit,
      session: request.session,
    });
    response = await fetchJson(upstream.url, upstream.init);
  } catch (error) {
    throw new FeedError(
      'upstream-error',
      `${request.venue.id} 请求失败:${describeError(error)}`,
    );
  }
  if (response.status === 429) {
    throw new FeedError('rate-limited', `${request.venue.id} 上游限速(HTTP 429),请稍后再试。`);
  }
  if (request.venue.notCoveredStatus.includes(response.status)) {
    // 参数已经校验过,所以这里的 4xx 只可能是「上游不认识这个标的」。
    throw new FeedError(
      'not-covered',
      `${request.venue.id} 没有这个标的(symbol=${request.ticker},HTTP ${response.status})。`,
    );
  }
  if (response.status < 200 || response.status >= 300) {
    throw new FeedError(
      'upstream-error',
      `${request.venue.id} 上游返回 HTTP ${response.status}。`,
    );
  }
  let bars: FeedBar[];
  try {
    bars = normalizeBars(parseOf(response.body));
  } catch (error) {
    throw new FeedError(
      'upstream-error',
      `${request.venue.id} 响应解析失败:${describeError(error)}`,
    );
  }
  return { bars, asOf: now() };
}

/**
 * 湖的市场类型 → 标的的大类。
 *
 * 湖只存代码,不存资产类别;但市场类型本身带着大类。加密永续的 `linear-usdt` /
 * `inverse-btc` 必须归 `crypto`,不能落进传统期货 `futures` —— 否则它们会和
 * A50 这类合约混在同一个页签,而 A50 又会被旧特例塞进加密货币。
 *
 * 认不出的市场类型仍按合约处理(旧行为),不为新增的 stock/etf/prediction
 * 改变其它市场的归类。
 * @param marketType - 湖里的市场类型(`spot` / `stock` / `etf` / `linear-usdt` …)。
 * @returns `VenueSymbol.type` 的粗粒度值。
 */
function lakeSymbolType(marketType: string): string {
  const type = marketType.trim().toLowerCase();
  if (type === 'spot' || type === 'margin') return 'crypto';
  if (type === 'stock') return 'stock';
  if (type === 'etf') return 'etf';
  if (type === 'prediction') return 'prediction';
  if (type === 'perp' || type === 'swap' || type === 'usdm' || type === 'coinm'
    || type.startsWith('linear-') || type.startsWith('inverse-')) return 'crypto';
  return 'futures';
}

/** 标的列表的缓存条目。 */
interface SymbolCacheEntry {
  readonly symbols: VenueSymbol[];
  readonly asOf: number;
  readonly expiresAt: number;
}

/**
 * 目录里有没有「名字」:至少一行的 description 不是 ticker 本身。
 *
 * 湖只存代码,所以有湖的源拿到的目录行可能全是代码;声明了 `catalogNames` 的源
 * 遇到这种目录要改走 provider 的目录切面(A 股/ETF 的名字只在那里)。
 * @param symbols - 一组目录行。
 * @returns 至少一行带可读名称时为 true。
 */
function symbolsHaveNames(symbols: readonly VenueSymbol[]): boolean {
  return symbols.some((one) => one.description !== undefined && one.description !== one.ticker);
}

/** 复制标的列表:调用方改了返回值也不该污染缓存(与 `cloneBars` 同一个理由)。 */
function cloneSymbols(symbols: readonly VenueSymbol[]): VenueSymbol[] {
  return symbols.map((symbol) => ({ ...symbol }));
}

/**
 * 一次列标的请求的身份:缓存与单飞都按它归一,而不是按 venue.id。
 *
 * 交易所 Key 派生源(`binance_spot_*` / `binance_perp_*`)是**同一个**上游的多个身份
 * (同一个 baseUrl):按 id 缓存会让同一份 `exchangeInfo` 被每个派生源各拉一遍。
 * 也不能按 provider 归——同一个 provider 可以配不同的 baseUrl。URL(+ 方法/请求体,
 * Hyperliquid 的 `meta` 与 K 线共用同一个 URL)才是真正决定响应内容的东西。
 * @param request - venue 构造出来的列标的请求。
 * @returns 稳定的缓存键。
 */
function symbolKeyOf(request: { url: string; init?: VenueInit }): string {
  return [request.url, request.init?.method ?? 'GET', request.init?.body ?? ''].join('\n');
}

/**
 * 打一次上游,把一个 venue 的标的列表读回来。
 *
 * 失败映射与 K 线完全一致(429 → rate-limited、venue 的 4xx 集合 → not-covered、
 * 其余 → upstream-error):同一套 `FeedErrorCode` 才能让路由只写一份状态码表。
 * @param venue - 目标 venue(必须实现了 `symbolsRequest` / `parseSymbols`)。
 * @param request - 已经构造好的列标的请求(缓存键也由它算)。
 * @param fetchJson - 这个 venue 的出站读取面(与 K 线共用,代理设置因此一致)。
 * @param now - 时钟。
 * @returns 标的列表与缓存时刻。
 */
async function fetchSymbols(
  venue: Venue,
  request: { url: string; init?: VenueInit },
  fetchJson: FetchJson,
  now: () => number,
): Promise<FeedSymbolsResult> {
  if (venue.parseSymbols === undefined) {
    throw new FeedError('not-covered', `${venue.id} 不提供标的列表。`);
  }
  let response: { status: number; body: unknown };
  try {
    response = await fetchJson(request.url, request.init);
  } catch (error) {
    throw new FeedError(
      'upstream-error',
      `${venue.id} 请求标的列表失败:${describeError(error)}`,
    );
  }
  if (response.status === 429) {
    throw new FeedError('rate-limited', `${venue.id} 上游限速(HTTP 429),请稍后再试。`);
  }
  if (venue.notCoveredStatus.includes(response.status)) {
    throw new FeedError(
      'not-covered',
      `${venue.id} 没有标的列表(HTTP ${response.status})。`,
    );
  }
  if (response.status < 200 || response.status >= 300) {
    throw new FeedError('upstream-error', `${venue.id} 上游返回 HTTP ${response.status}。`);
  }
  let symbols: VenueSymbol[];
  try {
    symbols = venue.parseSymbols(response.body);
  } catch (error) {
    throw new FeedError(
      'upstream-error',
      `${venue.id} 标的列表解析失败:${describeError(error)}`,
    );
  }
  return { symbols, asOf: now() };
}

/**
 * 打一次 SDK 型源的标的枚举。
 * @param venue - 目标 venue。
 * @param symbols - 源自己的枚举函数。
 * @param now - 时钟。
 * @returns 标的列表与缓存时刻。
 */
async function fetchSymbolsSdk(
  venue: Venue,
  symbols: (ports: { readonly fetchJson: FetchJson }) => Promise<readonly VenueSymbol[]>,
  fetchJson: FetchJson,
  now: () => number,
): Promise<FeedSymbolsResult> {
  let list: readonly VenueSymbol[];
  try {
    list = await symbols({ fetchJson });
  } catch (error) {
    const code = venue.classifyError?.(error) ?? 'upstream-error';
    throw new FeedError(code, `${venue.id} 取标的列表失败:${describeError(error)}`);
  }
  if (!Array.isArray(list)) {
    throw new FeedError('upstream-error', `${venue.id} 的标的列表不是数组。`);
  }
  return { symbols: cloneSymbols(list), asOf: now() };
}

/**
 * 造一个宿主行情缓存。
 * @param options - 上游读取面、venue 集合、时钟与容量。
 * @returns 缓存面。
 */
/**
 * 湖里的 symbol → 行情面的 ticker。
 *
 * `encodeLakeSymbol` 的反向操作;不是合法编码时原样返回(坏行不该让整份目录失败)。
 * @param symbol - 湖里存的 symbol。
 * @returns 解码后的 ticker。
 */
function decodeLakeSymbolText(symbol: string): string {
  try {
    return decodeURIComponent(symbol);
  } catch {
    return symbol;
  }
}

/** 24 小时快照的复用期:一分钟一次足够筛选,而一份快照是几百 KB。 */
const TICKERS_TTL_MS = 60_000;

/**
 * 上游不可用的读在多长时间内直接复用同一个错误。
 *
 * 与调用方 5 秒一轮的节奏同量级:够把同一窗口的重复读并掉,又不至于让一次闪断
 * 遮住十秒后的恢复。
 */
const DEFAULT_NEGATIVE_TTL_MS = 5_000;


export function createHostFeed(options: HostFeedOptions): HostFeed {
  const fallbackFetchJson = options.fetchJson;
  const fetchJsonFor = options.fetchJsonForVenue
    ?? (() => fallbackFetchJson
      ?? (() => { throw new Error('HostFeed 没有配置上游读取面。'); }));
  const venues = options.venues ?? VENUES;
  const now = options.now ?? (() => Date.now());
  const liveTtlMs = options.liveTtlMs ?? DEFAULT_LIVE_TTL_MS;
  const symbolsTtlMs = options.symbolsTtlMs ?? DEFAULT_SYMBOLS_TTL_MS;
  const negativeTtlMs = options.negativeTtlMs ?? DEFAULT_NEGATIVE_TTL_MS;
  const cache = createLru<string, CacheEntry>({ capacity: options.capacity ?? DEFAULT_CAPACITY });
  /** 刚失败过的窗口 → 错误与到期时刻。失败不是数据,所以单独一本账。 */
  const negative = createLru<string, { readonly error: FeedError; readonly until: number }>({ capacity: 128 });
  const flights = createFlightLedger();
  /** 标的列表按 venue 各一份(不进 LRU:venue 就那么多,而列表体积不该挤掉 K 线)。 */
  const symbolCache = new Map<string, SymbolCacheEntry>();

  /**
   * 列某个 venue 的标的(带缓存与单飞)。
   *
   * 写成局部函数而不是对象方法:`symbolInfo` 也要用它,而对象方法里的 `this`
   * 一旦被解构调用就会丢(测试与路由都可能在解构后调用)。
   * @param venueId - venue id。
   * @returns 标的列表与缓存时刻。
   */
  const symbolsOf = async (venueId: string): Promise<FeedSymbolsResult> => {
    if (options.catalogSymbols !== undefined) {
      const fromCatalog = await options.catalogSymbols(venueId);
      if (fromCatalog !== undefined) return fromCatalog;
    }
    const venue = venues.find((candidate) => candidate.id === venueId);
    if (venue === undefined) {
      throw new FeedError('not-covered', `没有这个 venue:${String(venueId)}。`);
    }
    const sdkSymbols = venue.symbols;
    if (sdkSymbols === undefined && (venue.symbolsRequest === undefined || venue.parseSymbols === undefined)) {
      throw new FeedError('not-covered', `${venue.id} 不提供标的列表。`);
    }
    const request = sdkSymbols === undefined ? venue.symbolsRequest!() : undefined;
    const key = request === undefined ? `sdk:${venue.id}` : symbolKeyOf(request);
    /* 没有目录快照时：同步取一次，内存缓存 1 小时。 */
    const fetchAndStore = (): Promise<FeedSymbolsResult> => flights.run(`symbols\u0000${key}`, () => (request === undefined
      ? fetchSymbolsSdk(venue, sdkSymbols!, fetchJsonFor(venue.id), now)
      : fetchSymbols(venue, request, fetchJsonFor(venue.id), now))
      .then(async (result) => {
        symbolCache.set(key, {
          symbols: cloneSymbols(result.symbols),
          asOf: result.asOf,
          expiresAt: result.asOf + symbolsTtlMs,
        });
        return result;
      })).promise;
    const cached = symbolCache.get(key);
    if (cached !== undefined && now() < cached.expiresAt) {
      return { symbols: cloneSymbols(cached.symbols), asOf: cached.asOf };
    }
    /*
     * 湖里那份目录优先:它与 K 线是同一次采集写下的,所以「选择器里有的」与
     * 「图能画的」天然一致;空或失败才落回磁盘/上游。
     */
    const lakeMap = venue.lake;
    if (lakeMap !== undefined && options.lakeIndex !== undefined) {
      try {
        const rows = await options.lakeIndex({ venue: lakeMap.venue, marketType: lakeMap.marketType });
        if (rows !== undefined && rows.length > 0) {
          const symbols = rows
            .filter((row) => row.status === '' || row.status === 'TRADING')
            .map((row): VenueSymbol => ({
              // 湖存的是编码过的 symbol(ccxt 的 `BTC/USDT` → `BTC%2FUSDT`);解回来
              // 才是行情面的 ticker。Binance 那种裸写法解码后不变。
              ticker: decodeLakeSymbolText(row.symbol),
              // 湖里带名字就用名字(A 股/ETF 只有代码时列表里认不出是什么);没有时
              // 退回 ticker —— 加密的 `BTC/USDT` 本身已经是可读写法。
              description: row.name !== undefined && row.name !== ''
                ? row.name
                : decodeLakeSymbolText(row.symbol),
              type: lakeSymbolType(lakeMap.marketType),
              ...(row.tickSize === undefined ? {} : { mintick: row.tickSize }),
            }));
          /*
           * 湖里的目录够用,除非 provider 声明「目录带名字」而这一份全是代码:
           * 那种情况下落回磁盘/上游(目录切面),别把「只有代码」的列表当成最终结果
           * 缓存一小时。
           */
          const named = venue.catalogNames !== true || symbolsHaveNames(symbols);
          if (symbols.length > 0 && named) {
            symbolCache.set(key, { symbols: cloneSymbols(symbols), asOf: now(), expiresAt: now() + symbolsTtlMs });
            return { symbols: cloneSymbols(symbols), asOf: now() };
          }
        }
      } catch {
        // 湖还没起来/索引坏了:落回磁盘与上游,不让目录读失败。
      }
    }
    return fetchAndStore();
  };

  /** 24 小时快照的缓存(按 venue);TTL 60 秒,单飞。 */
  const tickerCache = new Map<string, { result: FeedTickersResult; expiresAt: number }>();


  /**
   * 读一个 venue 的 24 小时快照。
   * @param venueId - venue id。
   * @returns 快照与拿到它的时刻。
   */
  const tickersOf = async (venueId: string): Promise<FeedTickersResult> => {
    const venue = venues.find((candidate) => candidate.id === venueId);
    if (venue === undefined) throw new FeedError('not-covered', `没有这个 venue:${String(venueId)}。`);
    if (venue.tickers === undefined && venue.tickersRead === undefined) {
      throw new FeedError('not-covered', `${venue.id} 不提供 24 小时快照。`);
    }
    const cached = tickerCache.get(venue.id);
    if (cached !== undefined && now() < cached.expiresAt) return cached.result;
    const flight = flights.run(`tickers\u0000${venue.id}`, async (): Promise<FeedTickersResult> => {
      let result: FeedTickersResult;
      if (venue.tickersRead !== undefined) {
        try {
          result = await venue.tickersRead({ fetchJson: fetchJsonFor(venue.id) });
        } catch (error) {
          if (error instanceof FeedError) throw error;
          throw new FeedError('upstream-error', `${venue.id} 读取 24 小时快照失败:${describeError(error)}`);
        }
      } else {
        const request = venue.tickers!.request();
        let response: { status: number; body: unknown };
        try {
          response = await fetchJsonFor(venue.id)(request.url, request.init);
        } catch (error) {
          throw new FeedError('upstream-error', `${venue.id} 请求 24 小时快照失败:${describeError(error)}`);
        }
        if (response.status === 429) {
          throw new FeedError('rate-limited', `${venue.id} 上游限速(HTTP 429),请稍后再试。`);
        }
        if (venue.notCoveredStatus.includes(response.status)) {
          throw new FeedError('not-covered', `${venue.id} 没有 24 小时快照(HTTP ${response.status})。`);
        }
        if (response.status < 200 || response.status >= 300) {
          throw new FeedError('upstream-error', `${venue.id} 上游返回 HTTP ${response.status}。`);
        }
        let tickers: VenueTicker[];
        try {
          tickers = venue.tickers!.parse(response.body);
        } catch (error) {
          throw new FeedError('upstream-error', `${venue.id} 快照解析失败:${describeError(error)}`);
        }
        result = { tickers, asOf: now() };
      }
      tickerCache.set(venue.id, { result, expiresAt: now() + TICKERS_TTL_MS });
      return result;
    });
    return flight.promise;
  };

  /** `accepts` 的容错版本：抛错按拒绝（与 `normalizeQuery` 同一口径）。 */
  const acceptsOf = (venue: Venue, ticker: string): boolean => {
    if (venue.accepts === undefined) return true;
    try {
      return venue.accepts(ticker);
    } catch {
      return false;
    }
  };

  /** 逐标的 capabilities；`capabilitiesFor` 抛错/形状坏按「未声明」处理。 */
  const venueCapabilitiesOf = (venue: Venue, ticker: string): ProviderVenueCapabilities | undefined => {
    if (venue.capabilitiesFor === undefined) return undefined;
    try {
      return normalizeVenueCapabilities(venue.capabilitiesFor(ticker));
    } catch {
      return undefined;
    }
  };

  /**
   * 一个标的的元数据。
   *
   * 有目录时从标的列表缓存里查，不额外打上游；没有目录时，只要 venue 声明了
   * 时钟，也能回答 `{ticker, clock}`（长桥按市场后缀给时钟）。
   * @param venueId - venue id。
   * @param ticker - 上游写法(大小写不敏感)。
   * @returns 该条目标(含 mintick 与 clock,若源给了)。
   */
  const symbolInfoOf = async (venueId: string, ticker: string, market?: string): Promise<VenueSymbol> => {
    const wanted = ticker.trim().toUpperCase();
    if (wanted === '') throw new FeedError('bad-args', 'ticker 不能为空。');
    const venue = venues.find((candidate) => candidate.id === venueId);
    if (venue === undefined) {
      throw new FeedError('not-covered', `没有这个 venue:${String(venueId)}。`);
    }
    const wantedMarket = market?.trim() === '' ? undefined : market?.trim();
    const clock = clockOfVenue(venue, ticker);
    const capabilities = venueCapabilitiesOf(venue, ticker);
    const enumerable = venue.symbols !== undefined
      || (venue.symbolsRequest !== undefined && venue.parseSymbols !== undefined);
    if (enumerable) {
      try {
        const result = await symbolsOf(venueId);
        /*
         * 目录行没声明市场的源（腾讯的 `Venue.symbols` 就是）不该因为给了市场就
         * 查不到：只有**行上写了别的市场**才算不匹配。
         */
        const found = result.symbols.find((one) => one.ticker.toUpperCase() === wanted
          && (wantedMarket === undefined || one.market === undefined || one.market === wantedMarket));
        if (found !== undefined) {
          return {
            ...found,
            ...(found.market === undefined && wantedMarket !== undefined ? { market: wantedMarket } : {}),
            ...(clock === undefined ? {} : { clock }),
            ...(capabilities === undefined ? {} : { capabilities }),
          };
        }
      } catch {
        // 目录读失败不挡住「只要时钟」的答案；没有时钟时下面统一报 not-covered。
      }
    }
    if (clock !== undefined && acceptsOf(venue, ticker)) {
      return {
        ticker,
        ...(wantedMarket === undefined ? {} : { market: wantedMarket }),
        ...(capabilities === undefined ? {} : { capabilities }),
        clock,
      };
    }
    throw new FeedError('not-covered', `${venueId} 没有这个标的:${ticker}。`);
  };

  /**
   * 开市窗口。
   *
   * 时钟从 `clockOf(ticker) ?? clock` 解析；没有时钟的源回整段（连续市场）。
   * @param venueId - venue id。
   * @param ticker - 上游写法。
   * @param range - 区间与会话。
   * @returns 升序、半开的窗口。
   */
  const calendarOf = async (
    venueId: string,
    ticker: string,
    range: { readonly from: number; readonly to: number; readonly session: 'regular' | 'extended' },
  ): Promise<{ readonly windows: ReadonlyArray<readonly [number, number]> }> => {
    if (ticker.trim() === '') throw new FeedError('bad-args', 'ticker 不能为空。');
    const venue = venues.find((candidate) => candidate.id === venueId);
    if (venue === undefined) {
      throw new FeedError('not-covered', `没有这个 venue:${String(venueId)}。`);
    }
    return { windows: openWindows(clockOfVenue(venue, ticker), range, range.session) };
  };

  return {
    fly: (key, work) => flights.run(key, work),
    flightStats: () => flights.stats(),
    async bars(query) {
      const request = normalizeQuery(query, venues, now);
      const at = now();
      const cached = cache.get(request.cacheKey);
      if (
        cached !== undefined
        && cached.windowKey === request.windowKey
        && at <= cached.freshUntil
      ) {
        return {
          bars: cloneBars(cached.bars),
          asOf: cached.asOf,
          // 内存窗口命中算热层：它不是这次的上游流量。
          sources: { lake: 0, cache: cached.bars.length, upstream: 0 },
        };
      }
      const flightKey = `${request.cacheKey}\u0000${request.windowKey}`;
      /*
       * 同一窗口刚因上游不可用失败过:原样返回那次错误,不再重跑「取数 → 分类 →
       * 落盘回退」。只记 `upstream-error`:429 交给出站守卫按端点回答,
       * `not-covered` / `bad-args` 是确定性答案,都不该被这本账挡住。
       */
      const failed = negative.get(flightKey);
      if (failed !== undefined && at < failed.until) throw failed.error;
      const disk = options.diskCache;
      /*
       * 落盘缓存一条序列只装一套时段。非 regular 的读不回退读 —— 把 extended
       * 合并进 regular 会让两份数据互相覆盖，而按 session 分键等于改 schema；
       * 扩展时段是少数，先不扩。写者同理只养 regular（见 `market-watch`）。
       */
      const diskEligible = request.session === 'regular' && !request.online;
      const key = { source: request.venue.id, symbol: request.ticker, timeframe: request.timeframe };
      const flight = flights.run(`bars\u0000${flightKey}`, () => fetchBars(request, fetchJsonFor(request.venue.id), now)
        .then((result) => {
          // 存副本:调用方拿到的数组与缓存里的是两份,改哪一份都不影响另一份。
          cache.set(request.cacheKey, {
            bars: cloneBars(result.bars),
            asOf: result.asOf,
            windowKey: request.windowKey,
            freshUntil: freshUntilOf(request, result.asOf, liveTtlMs),
          });
          /*
           * 读路径不写盘（I-09）。热窗口是 HostFeed 的唯一写者；`bars.sqlite`
           * 由盯盘/交易的 live recorder 写。这里只回退读，不回填。
           */
          return { ...result, sources: { lake: 0, cache: 0, upstream: result.bars.length } };
        }, async (error: unknown) => {
          /*
           * 上游失败时只回退到**旧数据**,而且只对「上游暂时不可用」这一类回退:
           * `not-covered` / `bad-args` 是调用方的错,拿旧数据回答会把参数错误
           * 永久伪装成成功。回退结果带 `stale`,由路由决定能不能喂价。
           */
          if (disk === undefined || !diskEligible) throw error;
          if (!(error instanceof FeedError)) throw error;
          if (error.code !== 'upstream-error' && error.code !== 'rate-limited') throw error;
          const hit = await disk.read(key);
          if (hit === undefined || hit.bars.length === 0) throw error;
          const bars = windowOf(hit.bars, request);
          /*
           * 缓存里没有**这个窗口**的数据时仍然报上游错误:拿一段更早的 K 线填进
           * 当前窗口,图上会是一段"看起来还在更新"的旧价格 —— 比空白更容易误导。
           */
          if (bars.length === 0) throw error;
          return {
            bars,
            asOf: hit.updatedAt,
            stale: true,
            // 回退读的是盘上缓存：数据旧，但没打上游。
            sources: { lake: 0, cache: bars.length, upstream: 0 },
          };
        }));
      if (negativeTtlMs > 0) {
        // 副作用挂在旁路上:调用方拿到的仍是原来那条 promise,拒绝原因不变。
        void flight.promise.catch((error: unknown) => {
          if (!(error instanceof FeedError)) return;
          if (error.code !== 'upstream-error') return;
          negative.set(flightKey, { error, until: now() + negativeTtlMs });
        });
      }
      return flight.promise;
    },

    symbolInfo(venueId, ticker, market) {
      return symbolInfoOf(venueId, ticker, market);
    },

    symbols(venueId) {
      return symbolsOf(venueId);
    },

    /*
     * 这颗 feed 认识的 venue 列表(含插件与交易所派生源)。共享层要用它查
     * `venue.lake` —— 没有它,USDⓈ-M 的 ticker 就没法映射到湖里的 `binance/linear-usdt`。
     */
    venues,
    calendar: calendarOf,
    tickers: tickersOf,
  };
}
