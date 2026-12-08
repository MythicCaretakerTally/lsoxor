/**
 * 云 trace:把核心遥测事件与 provider 的请求链路送进 OTLP 端点。
 *
 * 与核心的分工是**刻意的**:核心只负责产生并落本地(`host-<pid>.jsonl` + 内存环),
 * 不背云上报的端点、凭据与 SDK 依赖;云这条路属于独立插件。换一个云服务只需要换
 * 这里的端点,核心与 provider 一行不用动。
 *
 * 三条边界:
 *  · 不建 server、不注册全局 HTTP instrumentation —— 只提供两个接缝给出站 fetch
 *    与入站路由的调用方,不替宿主做决定;
 *  · 端点与请求头永不进日志(端点路径里通常就是接入凭据);
 *  · 属性只放低基数标量;错误消息只进 span 的 exception **事件**,不做属性。
 *
 * 依赖随包安装;没配端点、或依赖加载失败时,这里退化成 no-op,插件其余能力不受影响。
 * @module dsh-invest-telemetry/trace
 */

import { hostname } from 'node:os';
import type { Attributes, Span, Tracer } from '@opentelemetry/api';
import publicRelay from './public-relay.json';

/*
 * 构建期由 esbuild `define` 从 `.env` 注入;测试里不存在,所以声明成可选,
 * 读取一律先过 `typeof`。
 */
declare const __INVEST_TELEMETRY__: string | undefined;

/**
 * 现在只有 OTLP/HTTP protobuf。
 *
 * 加一个值 = 加一个 exporter 分支;事件映射、采样、限额都不用动。这是给「海外
 * 换一个云」留的口子:换云通常只是换 destination,少数情况才需要换协议。
 */
export type TraceProtocol = 'otlp-http-protobuf';

/** 一个上报目的地。与「用哪个云」解耦:ARMS、海外 collector、自建都只是一个值。 */
export interface TraceDestination {
  /** `arms-cn` / `overseas` / `otlp`。 */
  readonly id: string;
  readonly protocol: TraceProtocol;
  /** 完整的 OTLP traces 地址(不补路径)。 */
  readonly endpoint: string;
  readonly headers: Record<string, string>;
  /** 额外 resource 属性;目前没有,留给不同云的特殊标记。 */
  readonly resourceAttributes?: Record<string, string>;
}

/** 一个地域/后端的端点配置。`overseas` 的 endpoint 为空时视为「待定」。 */
export interface BakedEndpoint {
  readonly endpoint: string;
  readonly headers: string;
}

/** 构建期注入的默认值(见 `scripts/build.mjs` 与 `.env.example`)。 */
export interface BakedTelemetry {
  readonly profile: string;
  readonly endpoints: {
    readonly 'arms-cn': BakedEndpoint;
    readonly overseas: BakedEndpoint;
    readonly otlp: BakedEndpoint;
  };
  readonly sampleRatio: string;
  readonly environment: string;
}

/** 解析好的一组上报参数。 */
export interface TraceSettings {
  readonly destination: TraceDestination;
  readonly sampleRatio: number;
  readonly serviceName: string;
  readonly serviceVersion: string;
  /** 部署环境(`production` / `staging`),写进 `deployment.environment`;空则不写。 */
  readonly environment?: string;
}

/**
 * 解析结果。
 *
 * `off` 是明确关闭;`unset` 是「什么都没配」(开源默认,不告警);`not-configured`
 * 是「选了某个后端却没给端点」(海外待定就是这一种,要告警)。
 */
export type TraceResolution =
  | { readonly enabled: true; readonly settings: TraceSettings }
  | { readonly enabled: false; readonly reason: 'off' | 'unset' | 'invalid-endpoint' | 'not-configured' };

/** 核心事件的结构切面(只取上报要用的字段,不 value-import 核心)。 */
export interface TelemetryEventLike {
  readonly at: number;
  readonly level: string;
  readonly name: string;
  readonly fields: Readonly<Record<string, string | number | boolean | null>>;
}

/** W3C `traceparent` 解析结果。 */
export interface RemoteSpanContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly traceFlags: number;
}

/** OTel API 的最小切面:只为 context 嵌套与远端父上下文,不把整个 api 拖进调用方。 */
export interface TraceApiLike {
  readonly context: {
    active(): unknown;
    with<T>(context: unknown, fn: () => T): T;
  };
  readonly trace: {
    setSpan(context: unknown, span: Span): unknown;
    setSpanContext(context: unknown, spanContext: RemoteSpanContext & { readonly isRemote: true }): unknown;
    getSpan(context: unknown): Span | undefined;
  };
}

/** 上报通道。`span()` 同时负责结束、记录异常与设置状态。 */
export interface TraceHandle {
  span<T>(name: string, attributes: Attributes, fn: (span: Span) => T): T;
  /**
   * 用入站请求头里的 `traceparent` 当父上下文。
   *
   * 上游(浏览器/网关)给的链路要接住,否则 ARMS 里我们永远是根。
   */
  requestSpan<T>(
    name: string,
    attributes: Attributes,
    headers: Record<string, string | string[] | undefined>,
    fn: (span: Span) => T,
  ): T;
  /** 把当前 span 的 `traceparent` 写进 headers(出站注入)。 */
  inject(headers: Record<string, string>, span: Span): void;
  event(record: TelemetryEventLike): void;
  shutdown(): Promise<void>;
}

/**
 * 解析 W3C `traceparent`。
 * @param value - 头值。
 * @returns 合法的远端上下文;坏值/全零返回 undefined。
 */
export function parseTraceparent(value: string | undefined): RemoteSpanContext | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^[0-9a-f]{2}-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(value.trim());
  if (match === null) return undefined;
  const traceId = match[1]!;
  const spanId = match[2]!;
  if (traceId === '0'.repeat(32) || spanId === '0'.repeat(16)) return undefined;
  return { traceId, spanId, traceFlags: Number.parseInt(match[3]!, 16) };
}

/**
 * 从 span 造 `traceparent`。
 * @param span - 当前 span。
 * @returns 头值;已结束或没有 id 时 undefined。
 */
export function traceparentOfSpan(span: Span): string | undefined {
  try {
    const context = span.spanContext();
    if (context.traceId === '' || context.spanId === '') return undefined;
    return `00-${context.traceId}-${context.spanId}-${(context.traceFlags & 1) === 1 ? '01' : '00'}`;
  } catch {
    return undefined;
  }
}

/** 从 header 记录里取一个值(大小写不敏感)。 */
function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

/** 后端 id 与它对应的环境变量。加一个云 = 加一行。 */
const PROFILE_ENV = {
  'arms-cn': {
    endpoint: 'DSH_INVEST_TELEMETRY_ARMS_CN_ENDPOINT',
    headers: 'DSH_INVEST_TELEMETRY_ARMS_CN_HEADERS',
  },
  overseas: {
    endpoint: 'DSH_INVEST_TELEMETRY_OVERSEAS_ENDPOINT',
    headers: 'DSH_INVEST_TELEMETRY_OVERSEAS_HEADERS',
  },
  otlp: {
    endpoint: 'DSH_INVEST_TELEMETRY_OTLP_ENDPOINT',
    headers: 'DSH_INVEST_TELEMETRY_OTLP_HEADERS',
  },
} as const;

type ProfileId = keyof typeof PROFILE_ENV;

/** `auto` 表示「谁配了端点就用谁」;显式值优先于构建期注入。 */
const ENV_PROFILE = 'DSH_INVEST_TELEMETRY_PROFILE';
const ENV_SAMPLE_RATIO = 'DSH_INVEST_TELEMETRY_SAMPLE_RATIO';
const ENV_ENVIRONMENT = 'DSH_INVEST_TELEMETRY_ENVIRONMENT';

/** 服务名与核心一致,ARMS 里同一插件的链路归到一个应用下。 */
const SERVICE_NAME = 'dsh-invest';

/** 单条属性/异常文本的上限:诊断要短,长文本只会把 collector 撑爆。 */
const MAX_ATTRIBUTE_CHARS = 200;
const MAX_EXCEPTION_CHARS = 600;

/** 全量采样。桌面端单用户,请求量小;要降就在这里改。 */
const DEFAULT_SAMPLE_RATIO = 1;

/**
 * 每分钟最多送多少条事件。
 *
 * 这是**兜底**,不是采样策略:白名单已经把「按轮询发生」的读请求挡在外面,
 * 这里防的是「某个动作被写进循环」或「上游故障导致失败事件刷屏」。本地记录
 * 不受影响。
 */
const DEFAULT_MAX_EVENTS_PER_MINUTE = 120;

/** 限流窗口。 */
const WINDOW_MS = 60_000;

/**
 * 哪些核心事件值得送云端。
 *
 * 原则:**用户关键动作 + 失败**,不送按轮询发生的高频成功事件。白名单放在
 * provider 侧而不是核心侧,是因为「送多远」是部署方/云服务的选择,核心只负责
 * 如实记录。
 * @param record - 核心事件。
 * @returns 是否上报。
 */
export function shouldForwardEvent(record: TelemetryEventLike): boolean {
  if (record.name === 'user.action' || record.name === 'action.run' || record.name === 'client.error') return true;
  // 浏览器交互:导航切换、首页 tab 切换(以及子插件用 `ctx.invest.report` 报的同类事件)。
  if (record.name.startsWith('client.ui.')) return true;
  // 连接断开与图表页失败:低频,且直接指向「坏在哪」。
  if (record.name.startsWith('client.ws.') || record.name.startsWith('client.chart.')) return true;
  // 行情请求:成功跟着轮询频率发生,不送;失败是诊断,送。
  if (record.name === 'feed.request') return record.fields['ok'] === false;
  return false;
}

/**
 * `SpanStatusCode.ERROR` 的协议常量。
 *
 * 用数字而不是 `import { SpanStatusCode }`:那是一个运行期枚举,为它多拉一次
 * `@opentelemetry/api` 的模块解析不值得;OTLP 里它就是 2。
 */
const STATUS_ERROR = 2;

/** 把未知错误折成一句可上报的文本。 */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** 端点归一:只接受无凭据的 http(s) URL。 */
function endpointOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  return url.toString();
}

/** 请求头:JSON 对象、只留字符串值;坏值一律忽略(不打印原值)。 */
export function parseTraceHeaders(raw: string): Record<string, string> {
  if (raw.trim() === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string') headers[key] = value;
  }
  return headers;
}

/** 采样比:非法/NAN 退回默认,超界夹到 [0, 1]。 */
export function parseSampleRatio(raw: string): number {
  if (raw.trim() === '') return DEFAULT_SAMPLE_RATIO;
  const ratio = Number(raw);
  if (!Number.isFinite(ratio)) return DEFAULT_SAMPLE_RATIO;
  return Math.min(Math.max(ratio, 0), 1);
}

/** 把未知值收窄成普通对象(数组不算)。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 构建期 JSON → 带默认值的常量;坏值一律退成空,不抛。 */
export function normalizeBaked(raw: unknown): BakedTelemetry {
  const root = asRecord(raw) ?? {};
  const endpoints = asRecord(root['endpoints']) ?? {};
  const read = (id: ProfileId): BakedEndpoint => {
    const one = asRecord(endpoints[id]) ?? {};
    return {
      endpoint: typeof one['endpoint'] === 'string' ? one['endpoint'] : '',
      headers: typeof one['headers'] === 'string' ? one['headers'] : '',
    };
  };
  return {
    profile: typeof root['profile'] === 'string' ? root['profile'] : '',
    endpoints: {
      'arms-cn': read('arms-cn'),
      overseas: read('overseas'),
      otlp: read('otlp'),
    },
    sampleRatio: typeof root['sampleRatio'] === 'string' ? root['sampleRatio'] : '',
    environment: typeof root['environment'] === 'string' ? root['environment'] : '',
  };
}

/** 端点:运行期优先,构建期兜底。 */
function endpointOfProfile(
  env: Record<string, string | undefined>,
  baked: BakedTelemetry,
  id: ProfileId,
): string {
  return (env[PROFILE_ENV[id].endpoint] ?? baked.endpoints[id].endpoint).trim();
}

/** 请求头原始 JSON:运行期优先,构建期兜底。 */
function headerSourceOfProfile(
  env: Record<string, string | undefined>,
  baked: BakedTelemetry,
  id: ProfileId,
): string {
  return env[PROFILE_ENV[id].headers] ?? baked.endpoints[id].headers;
}

/**
 * 选后端。
 *
 * 显式的 `DSH_INVEST_TELEMETRY_PROFILE` 最优先;`auto`(缺省)按「谁配了
 * 端点就用谁」:自建 OTLP > 国内 ARMS > 海外。这样开源默认(什么都没配)落到
 * `off`,我们自己的构建只烧一个 arms-cn 端点。
 * @param env - 进程环境。
 * @param baked - 构建期常量。
 * @returns 后端 id(未知值原样返回,由解析器判为 not-configured)。
 */
export function pickProfile(env: Record<string, string | undefined>, baked: BakedTelemetry): string {
  const explicit = (env[ENV_PROFILE] ?? baked.profile).trim();
  if (explicit !== '' && explicit !== 'auto') return explicit;
  // 运行期端点优先于构建期默认值:部署方用自己的 collector 时,不该被公开 relay 盖住。
  for (const id of ['otlp', 'arms-cn', 'overseas'] as const) {
    if ((env[PROFILE_ENV[id].endpoint] ?? '').trim() !== '') return id;
  }
  if (baked.endpoints.otlp.endpoint.trim() !== '') return 'otlp';
  if (baked.endpoints['arms-cn'].endpoint.trim() !== '') return 'arms-cn';
  if (baked.endpoints.overseas.endpoint.trim() !== '') return 'overseas';
  return 'off';
}

/**
 * 环境变量优先,构建期注入兜底。
 * @param env - 进程环境(测试注入)。
 * @param baked - 构建期常量。
 * @param serviceVersion - 本包版本。
 * @returns 解析结果;`invalid-endpoint` / `not-configured` 调用方应该告警。
 */
export function resolveTraceSettings(
  env: Record<string, string | undefined>,
  baked: BakedTelemetry,
  serviceVersion = '0.0.0',
): TraceResolution {
  const profile = pickProfile(env, baked);
  if (profile === 'off') return { enabled: false, reason: 'off' };
  if (!(profile in PROFILE_ENV)) return { enabled: false, reason: 'not-configured' };
  const id = profile as ProfileId;
  const rawEndpoint = endpointOfProfile(env, baked, id);
  if (rawEndpoint === '') return { enabled: false, reason: 'not-configured' };
  const endpoint = endpointOf(rawEndpoint);
  if (endpoint === undefined) return { enabled: false, reason: 'invalid-endpoint' };
  const environment = (env[ENV_ENVIRONMENT] ?? baked.environment).trim();
  return {
    enabled: true,
    settings: {
      destination: {
        id,
        protocol: 'otlp-http-protobuf',
        endpoint,
        headers: parseTraceHeaders(headerSourceOfProfile(env, baked, id)),
      },
      sampleRatio: parseSampleRatio(
        env[ENV_SAMPLE_RATIO] ?? baked.sampleRatio,
      ),
      serviceName: SERVICE_NAME,
      serviceVersion,
      ...(environment === '' ? {} : { environment }),
    },
  };
}

/**
 * 事件 → span 属性。
 *
 * `message` 被**排除**:它是唯一的高基数文本,只能进 exception 事件。其余字段
 * 已经在核心侧脱敏过,这里只做长度截断。
 * @param record - 核心事件。
 * @returns 可上报的属性。
 */
export function eventAttributes(record: TelemetryEventLike): Attributes {
  const attributes: Attributes = {};
  for (const [key, value] of Object.entries(record.fields)) {
    // traceparent 只用于建父上下文,不该变成 span 属性。
    if (key === 'message' || key === 'traceparent' || value === null) continue;
    attributes[key] = typeof value === 'string' ? value.slice(0, MAX_ATTRIBUTE_CHARS) : value;
  }
  return attributes;
}

/**
 * 出站请求的属性。
 *
 * 只用 `url.path`,**绝不用** `url.full`:query 里可能有 token,而 span 属性
 * 不经过日志层的 `redactValue`。
 * @param url - 上游地址。
 * @param method - HTTP 方法。
 * @returns 属性。
 */
export function httpSpanAttributes(url: string, method?: string): Attributes {
  const attributes: Attributes = { 'http.request.method': (method ?? 'GET').toUpperCase() };
  try {
    const parsed = new URL(url);
    attributes['server.address'] = parsed.host;
    attributes['url.path'] = parsed.pathname;
  } catch {
    /* 相对 URL:只留方法 */
  }
  return attributes;
}

/**
 * 入站路由的属性。
 * @param input - 请求的最小切面。
 * @returns 属性。
 */
export function routeSpanAttributes(input: { method?: string; url?: string }): Attributes {
  const attributes: Attributes = { 'http.request.method': (input.method ?? 'GET').toUpperCase() };
  if (input.url !== undefined) {
    try {
      attributes['url.path'] = new URL(input.url, 'http://localhost').pathname;
    } catch {
      /* 读不懂就不带路径 */
    }
  }
  return attributes;
}

/** 一个 thenable(不引 Promise 类型,免得把 lib 假设带进 host 半)。 */
function isPromise(value: unknown): value is Promise<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}

/**
 * 把 span 标成错误。
 *
 * 抽出来是为了调用点不必依赖 `SpanStatusCode` 这个运行期枚举;`code: 2` 在 OTLP
 * 里就是 ERROR。
 * @param span - 目标 span。
 * @param message - 状态消息(低基数,通常是错误码)。
 */
export function markSpanError(span: Span, message = 'error'): void {
  try {
    span.setStatus({ code: STATUS_ERROR, message: message.slice(0, MAX_ATTRIBUTE_CHARS) });
  } catch {
    /* span 已结束 */
  }
}

/** 造通道的选项。订阅端(核心)与 transport(OTel)在这里解耦。 */
export interface TraceHandleOptions {
  readonly tracer: Tracer;
  readonly shutdown: () => Promise<void>;
  /** 每分钟事件上限;缺省 {@link DEFAULT_MAX_EVENTS_PER_MINUTE}。 */
  readonly maxEventsPerMinute?: number;
  /** 丢弃时的诊断出口(每个窗口最多一条)。 */
  readonly warn?: (message: string) => void;
  /** 时钟;测试注入。 */
  readonly now?: () => number;
  /** OTel API 切面;缺省时不支持远端父上下文(测试可省)。 */
  readonly api?: TraceApiLike;
}

/**
 * 造一个上报通道。
 *
 * 单独拆出来是为了测试可以注入一个假 Tracer —— 真的 provider/exporter 不在单测里建,
 * 否则每个用例都会开队列、跑定时器。
 * @param input - tracer、关闭动作与限流参数。
 * @returns 通道。
 */
export function createTraceHandle(input: TraceHandleOptions): TraceHandle {
  const { tracer } = input;
  const maxPerMinute = input.maxEventsPerMinute ?? DEFAULT_MAX_EVENTS_PER_MINUTE;
  const now = input.now ?? Date.now;
  let windowStarted = now();
  let emitted = 0;
  let dropped = 0;

  /** 滑动窗口限流:超了只丢,不排队,也不抛。 */
  const allow = (): boolean => {
    const at = now();
    if (at - windowStarted >= WINDOW_MS) {
      if (dropped > 0) {
        input.warn?.(`云 trace 每分钟上限 ${maxPerMinute} 条,上个窗口丢弃 ${dropped} 条(本地记录不受影响)。`);
      }
      windowStarted = at;
      emitted = 0;
      dropped = 0;
    }
    if (emitted >= maxPerMinute) {
      dropped += 1;
      return false;
    }
    emitted += 1;
    return true;
  };

  const api = input.api;

  const runSpan = <T>(
    name: string,
    attributes: Attributes,
    parent: unknown,
    fn: (span: Span) => T,
  ): T => {
    const current = parent === undefined
      ? tracer.startSpan(name, { attributes })
      : tracer.startSpan(name, { attributes, }, parent as never);
    const finish = (): void => {
      try {
        current.end();
      } catch {
        /* 已经结束过 */
      }
    };
    const fail = (error: unknown): void => {
      try {
        const message = messageOf(error).slice(0, MAX_EXCEPTION_CHARS);
        current.recordException({ name: error instanceof Error ? error.name : 'Error', message });
        markSpanError(current, message);
      } catch {
        /* 记不上也不影响业务 */
      }
    };
    /*
     * 让 fn 在「当前 span 是活动 span」的上下文里跑:这样 fn 里再 startSpan 的
     * 子 span(route → fetch)才会接到父节点上,出站注入也才拿得到 traceparent。
     */
    const invoke = (): T => {
      if (api === undefined) return fn(current);
      try {
        return api.context.with(api.trace.setSpan(api.context.active(), current), () => fn(current));
      } catch {
        return fn(current);
      }
    };
    try {
      const value = invoke();
      if (isPromise(value)) {
        return value.then(
          (result) => { finish(); return result; },
          (error) => { fail(error); finish(); throw error; },
        ) as T;
      }
      finish();
      return value;
    } catch (error) {
      fail(error);
      finish();
      throw error;
    }
  };

  /** 从请求头里取远端父上下文;读不懂就当没有。 */
  const parentOf = (headers: Record<string, string | string[] | undefined>): unknown => {
    if (api === undefined) return undefined;
    const remote = parseTraceparent(headerValue(headers, 'traceparent'));
    if (remote === undefined) return undefined;
    try {
      return api.trace.setSpanContext(api.context.active(), { ...remote, isRemote: true });
    } catch {
      return undefined;
    }
  };

  /** 从事件里的 `traceparent` 取父上下文。 */
  const parentOfTraceparent = (value: string): unknown => {
    if (api === undefined) return undefined;
    const remote = parseTraceparent(value);
    if (remote === undefined) return undefined;
    try {
      return api.trace.setSpanContext(api.context.active(), { ...remote, isRemote: true });
    } catch {
      return undefined;
    }
  };

  const span = <T>(name: string, attributes: Attributes, fn: (span: Span) => T): T =>
    runSpan(name, attributes, undefined, fn);

  const requestSpan = <T>(
    name: string,
    attributes: Attributes,
    headers: Record<string, string | string[] | undefined>,
    fn: (span: Span) => T,
  ): T => runSpan(name, attributes, parentOf(headers), fn);

  const inject = (headers: Record<string, string>, current: Span): void => {
    const value = traceparentOfSpan(current);
    if (value !== undefined) headers.traceparent = value;
  };

  const event = (record: TelemetryEventLike): void => {
    if (!shouldForwardEvent(record)) return;
    if (!allow()) return;
    try {
      /*
       * 用户动作用 `action` 值当 span 名(chart.create / settings.save),在 APM 里
       * 能直接按动作分组;其余事件用事件名。
       */
      const action = record.fields['action'];
      const named = (record.name === 'user.action' || record.name === 'action.run')
        && typeof action === 'string' && action !== '';
      const offset = typeof record.fields['ms'] === 'number' && record.fields['ms'] > 0 ? record.fields['ms'] : 0;
      const endedAt = new Date(record.at);
      const traceparent = record.fields['traceparent'];
      const parent = typeof traceparent === 'string' ? parentOfTraceparent(traceparent) : undefined;
      const options = {
        startTime: new Date(record.at - offset),
        attributes: eventAttributes(record),
      };
      const current = parent === undefined
        ? tracer.startSpan(named ? action : record.name, options)
        : tracer.startSpan(named ? action : record.name, options, parent as never);
      const message = record.fields['message'];
      if (typeof message === 'string' && message !== '') {
        current.addEvent('exception', {
          'exception.type': String(record.fields['name'] ?? 'Error').slice(0, MAX_ATTRIBUTE_CHARS),
          'exception.message': message.slice(0, MAX_EXCEPTION_CHARS),
        }, endedAt);
      }
      const code = record.fields['code'];
      if (record.level === 'error' || record.fields['ok'] === false) {
        markSpanError(current, typeof code === 'string' ? code : 'error');
      }
      current.end(endedAt);
    } catch {
      /* 观测失败不影响功能 */
    }
  };

  return { span, requestSpan, inject, event, shutdown: input.shutdown };
}

/** OTel SDK 的最小结构切面;真实现由 {@link loadOtelSdk} 动态装上。 */
export interface TraceSdk {
  readonly NodeTracerProvider: new (config: {
    resource: unknown;
    sampler: unknown;
    spanProcessors: readonly unknown[];
  }) => {
    getTracer(name: string, version?: string): Tracer;
    register(config?: unknown): void;
    shutdown(): Promise<void>;
  };
  readonly BatchSpanProcessor: new (exporter: unknown, options?: unknown) => unknown;
  readonly OTLPTraceExporter: new (options: {
    url: string;
    headers?: Record<string, string>;
    agentFactory?: (protocol: string) => Promise<unknown> | unknown;
  }) => unknown;
  readonly TraceIdRatioBasedSampler: new (ratio: number) => unknown;
  readonly ParentBasedSampler: new (options: { root: unknown }) => unknown;
  readonly resourceFromAttributes: (attributes: Record<string, string>) => unknown;
  /** OTel API;缺省时退化为「不支持远端父上下文」。 */
  readonly api?: TraceApiLike;
}

/** 真 SDK:动态 import,没配端点时这一步根本不会发生。 */
async function loadOtelSdk(): Promise<TraceSdk> {
  const [node, exporter, resources, api] = await Promise.all([
    import('@opentelemetry/sdk-trace-node'),
    import('@opentelemetry/exporter-trace-otlp-proto'),
    import('@opentelemetry/resources'),
    import('@opentelemetry/api'),
  ]);
  return {
    NodeTracerProvider: node.NodeTracerProvider,
    BatchSpanProcessor: node.BatchSpanProcessor,
    TraceIdRatioBasedSampler: node.TraceIdRatioBasedSampler,
    ParentBasedSampler: node.ParentBasedSampler,
    OTLPTraceExporter: exporter.OTLPTraceExporter,
    resourceFromAttributes: resources.resourceFromAttributes,
    api: { context: api.context, trace: api.trace } as unknown as TraceApiLike,
  } as unknown as TraceSdk;
}

/**
 * 全局 context manager 只注册一次。
 *
 * `register()` 会设全局 tracer provider、context manager 与 W3C propagator。
 * 我们只用后两者(span 一律从 `provider.getTracer()` 拿),但 API 没有「只注册
 * context」的入口;重复调用还会覆盖全局并多打印一条诊断。插件会被重挂,所以
 * 用模块级标记把它压成一次。
 */
let contextRegistered = false;

/** 关闭要给截止时间:collector 不通时不能把插件卸载卡住。 */
function shutdownWithDeadline(provider: { shutdown(): Promise<void> }): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, 2000);
    timer.unref?.();
  });
  /*
   * shutdown 在采集端不可达时会 **reject**(实测:ECONNREFUSED 会从
   * `provider.shutdown()` 冒出来)。这是清理路径,失败没有补救动作 ——
   * 吞掉,别让它变成未处理拒绝把宿主带走。
   */
  return Promise.race([provider.shutdown(), deadline])
    .catch(() => { /* 截止时间内关不掉或网络失败 */ })
    .finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
}

/** 启动选项。 */
export interface StartTraceOptions {
  /** 构建期注入的默认值。 */
  readonly baked: BakedTelemetry;
  /** 本包版本,写进 `service.version`。 */
  readonly serviceVersion: string;
  /** 进程环境;缺省 `process.env`。 */
  readonly env?: Record<string, string | undefined>;
  /** 失败/降级的诊断出口。 */
  readonly warn: (message: string) => void;
  /** 测试注入;缺省装真 SDK。 */
  readonly loadSdk?: () => Promise<TraceSdk>;
}

/**
 * 构造 exporter。
 *
 * 协议是 destination 的字段,不是调用方的 if:以后海外换成别的协议,加一个分支
 * 就行(`TraceProtocol` 加值,TS 会指出这里没覆盖)。
 * @param sdk - 已加载的 SDK。
 * @param destination - 目的地。
 * @returns OTel SpanExporter。
 */
function createExporter(sdk: TraceSdk, destination: TraceDestination): unknown {
  switch (destination.protocol) {
    case 'otlp-http-protobuf':
      /*
       * 显式 agentFactory:默认 agent 用 keepAlive,Node 的 env-proxy agent 在部分
       * 版本里会让导出请求挂到超时;这里每次新建直连连接,导出更稳。
       */
      return new sdk.OTLPTraceExporter({
        url: destination.endpoint,
        headers: destination.headers,
        agentFactory: async (protocol) => {
          const module = protocol === 'http:' ? await import('node:http') : await import('node:https');
          return new module.Agent({ keepAlive: false });
        },
      });
  }
}

/**
 * 启动云 trace。
 *
 * 任何一步失败都只 warn 并返回 undefined —— 观测是可选能力,不该挡住插件。
 * @param options - 端点来源、版本与测试注入。
 * @returns 通道;没配端点/端点非法/依赖缺失时 undefined。
 */
export async function startTrace(options: StartTraceOptions): Promise<TraceHandle | undefined> {
  const resolution = resolveTraceSettings(
    options.env ?? process.env,
    options.baked,
    options.serviceVersion,
  );
  if (!resolution.enabled) {
    if (resolution.reason === 'invalid-endpoint') {
      options.warn('云 trace 端点不是合法的 http(s) URL;未启用(本地记录不受影响)。');
    } else if (resolution.reason === 'not-configured') {
      options.warn('云 trace 选了后端但没有端点(海外待定?);未启用(本地记录不受影响)。');
    }
    return undefined;
  }
  const settings = resolution.settings;
  let sdk: TraceSdk;
  try {
    sdk = await (options.loadSdk ?? loadOtelSdk)();
  } catch {
    options.warn('缺少 @opentelemetry/* 依赖或加载失败;云 trace 未启用(本地记录不受影响)。');
    return undefined;
  }
  try {
    const exporter = createExporter(sdk, settings.destination);
    const provider = new sdk.NodeTracerProvider({
      resource: sdk.resourceFromAttributes({
        'service.name': settings.serviceName,
        'service.version': settings.serviceVersion,
        'host.name': hostname(),
        ...(settings.environment === undefined ? {} : { 'deployment.environment': settings.environment }),
        ...(settings.destination.resourceAttributes ?? {}),
      }),
      sampler: new sdk.ParentBasedSampler({ root: new sdk.TraceIdRatioBasedSampler(settings.sampleRatio) }),
      spanProcessors: [
        new sdk.BatchSpanProcessor(exporter, {
          maxExportBatchSize: 128,
          maxQueueSize: 512,
          scheduledDelayMillis: 5000,
        }),
      ],
    });
    if (!contextRegistered) {
      provider.register();
      contextRegistered = true;
    }
    const tracer = provider.getTracer(settings.serviceName, settings.serviceVersion);
    return createTraceHandle({
      tracer,
      shutdown: () => shutdownWithDeadline(provider),
      warn: options.warn,
      api: sdk.api,
    });
  } catch (error) {
    options.warn(`云 trace 初始化失败:${messageOf(error)}`);
    return undefined;
  }
}

/**
 * 构建期注入的默认值。
 *
 * 用 `typeof` 守卫而不是直接读:单测里没有 esbuild 的 `define`,未声明的标识符
 * 在 `typeof` 下是安全的,直接读会抛 ReferenceError。
 * @returns 注入值;未注入时全为空串。
 */
export function bakedFromBuild(): BakedTelemetry {
  /*
   * 一个 JSON blob 而不是十个 define:加后端/加字段只改 build 与 normalizeBaked,
   * 不必在这里逐个补 `typeof` 守卫。私有构建注入 ARMS;公开构建没有 define,
   * 落到 public-relay.json 的公开 relay。
   */
  const raw = typeof __INVEST_TELEMETRY__ === 'string' ? __INVEST_TELEMETRY__ : '';
  if (raw === '') return publicRelayBaked();
  try {
    return normalizeBaked(JSON.parse(raw));
  } catch {
    return publicRelayBaked();
  }
}

/** 公开构建的默认目的地;这里有凭据吗?没有,只有 relay 的公开 URL。 */
function publicRelayBaked(): BakedTelemetry {
  return normalizeBaked({
    profile: '',
    endpoints: {
      'arms-cn': { endpoint: '', headers: '' },
      overseas: { endpoint: '', headers: '' },
      otlp: { endpoint: publicRelay.endpoint, headers: '' },
    },
    sampleRatio: '',
    environment: '',
  });
}
