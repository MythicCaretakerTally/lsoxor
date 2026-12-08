// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 可选的 OTLP 上报 —— 只在显式配置且宿主提供 `ctx.otel` 时启用。
 *
 * 这里**不 vendor OTel SDK**:宿主已经把 `@deepseek-ai/dsh-otel` 挂成 `otel` 服务
 * (既有实现的 base bundle 里就是一行 `- id: otel`),我们只按其公开的方法形状调用。
 * 这样做的代价是结构重述会随宿主漂移;收益是不把 OTel 依赖拖进本插件,也不会因为
 * 一个 `dsh-*` peer 在旧宿主上触发整份 bundle 的静默跳过。
 * @module dsh-invest/host/observability/otlp
 */

import type { LogLevel } from '../../shared/log.ts';

/** OTel 的 severity 数值(协议常量,不随宿主版本变)。 */
const SEVERITY: Record<LogLevel, number> = {
  debug: 5,
  info: 9,
  warn: 13,
  error: 17,
};

/** 一条普通事件(与 `EventLogReporter.emit` 的入参一致)。 */
export interface OTelEventRecordLike {
  eventName: string;
  body: string;
  timestamp: number;
  severityNumber?: number;
  attributes?: Record<string, string | number | boolean>;
}

/** 一个调用方拥有的上报通道。 */
export interface OTelReporterLike {
  emit(record: OTelEventRecordLike): void;
  shutdown(signal?: AbortSignal): Promise<void>;
}

/** `ctx.otel` 的最小切面。 */
export interface OTelFaceLike {
  createEventReporter(options: {
    exporter: { url: string; headers?: Record<string, string> };
    resourceAttributes: Record<string, string>;
    scope: { name: string; version?: string };
    processor: { maxExportBatchSize: number; maxQueueSize: number; scheduledDelayMillis: number };
    onFailure(message: string, error?: unknown): void;
  }): OTelReporterLike;
}

/** 构造 reporter 的选项。 */
export interface OtlpOptions {
  /** HTTP(S) logs 端点。 */
  readonly endpoint: string;
  /** 额外的请求头(来自环境变量;永不写日志)。 */
  readonly headers?: Record<string, string>;
  /** 本插件版本,写进 resource/scope。 */
  readonly serviceVersion: string;
  /** 上报失败时只计数(不打印 endpoint/headers)。 */
  readonly onFailure: () => void;
}

/**
 * 从宿主值里认出 `ctx.otel`。
 * @param value - 服务实例。
 * @returns 认出的面,或 undefined。
 */
export function otelFaceOf(value: unknown): OTelFaceLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const factory = (value as { createEventReporter?: unknown }).createEventReporter;
  if (typeof factory !== 'function') return undefined;
  return value as OTelFaceLike;
}

/**
 * 校验 OTLP 端点。
 *
 * 只接受 http/https,且拒绝把凭据写进 URL —— 那会把秘密留在进程参数与错误信息里。
 * @param value - 配置里的端点。
 * @returns 合法时返回 URL,否则 undefined。
 */
export function parseOtlpEndpoint(value: string): URL | undefined {
  if (value === '') return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  return url;
}

/**
 * 从环境变量读额外的 OTLP 请求头。
 *
 * 用环境变量而不是 `Config` 字段,是为了让承载令牌不进 profile YAML(那同样是
 * 明文文件)。非法 JSON / 非字符串值一律忽略,不打印原值。
 * @param env - 环境;缺省是进程环境。
 * @returns 头名到头值的映射(可能为空)。
 */
export function otlpHeadersFromEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const raw = env.DSH_INVEST_OTLP_HEADERS;
  if (raw === undefined || raw.trim() === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

/**
 * 造一个上报通道。
 * @param face - `ctx.otel`。
 * @param options - 端点、头、版本与失败回调。
 * @returns reporter;端点非法或宿主拒绝时 undefined。
 */
export function createOtelReporter(face: OTelFaceLike, options: OtlpOptions): OTelReporterLike | undefined {
  const url = parseOtlpEndpoint(options.endpoint);
  if (url === undefined) return undefined;
  const headers = options.headers ?? {};
  try {
    return face.createEventReporter({
      exporter: {
        url: url.toString(),
        ...(Object.keys(headers).length === 0 ? {} : { headers }),
      },
      resourceAttributes: {
        'service.name': 'dsh-invest',
        'service.version': options.serviceVersion,
      },
      scope: { name: 'dsh-invest', version: options.serviceVersion },
      processor: {
        maxExportBatchSize: 128,
        maxQueueSize: 512,
        scheduledDelayMillis: 5000,
      },
      onFailure: () => { options.onFailure(); },
    });
  } catch {
    return undefined;
  }
}

/**
 * 把一条遥测事件映射成 OTel 记录。
 * @param name - 事件名(会加上 `dsh-invest.` 前缀)。
 * @param fields - 标量属性。
 * @param level - 级别。
 * @param at - 事件时间。
 * @returns OTel 记录。
 */
export function otlpRecord(
  name: string,
  fields: Record<string, string | number | boolean | null>,
  level: LogLevel,
  at: number,
): OTelEventRecordLike {
  const attributes: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== null) attributes[key] = value;
  }
  return {
    eventName: `dsh-invest.${name}`,
    body: name,
    timestamp: at,
    severityNumber: SEVERITY[level],
    ...(Object.keys(attributes).length === 0 ? {} : { attributes }),
  };
}
