/**
 * 核心观测层:日志采集、结构化事件、有界落盘与只读快照。
 *
 * 它**不是**日志分发器 —— 分发是宿主 cordis 的 `ctx.logger`。这里只做宿主不做或
 * 不该做的事:
 *
 *  · 只采自己的命名空间(`dsh-invest*`),不把别的插件的日志抄进本插件的文件;
 *  · 脱敏/截断后落 JSONL(诊断不该成为泄漏面);
 *  · 维护一个有界内存环,让 `/telemetry` 在一个请求里回答「刚才怎么了」;
 *  · 可选地把结构化事件交给宿主的 OTLP 服务。
 *
 * 失败纪律:**任何一步都不抛**。文件写不进去只计数;OTLP 失败只计数;`flush()`
 * 与 `dispose()` 都有内部 catch。唯一会抛的是显式的 `writeClientLog` —— 那是一个
 * HTTP 请求的落盘动作,失败必须让调用方看见(一个说谎的诊断口比没有更糟)。
 * @module dsh-invest/host/observability
 */

import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { PLUGIN_VERSION } from '../../shared/about.ts';
import { describeError } from '../../shared/errors.ts';
import {
  createLogger,
  formatArgs,
  loggerSourceOf,
  MAX_RECORD_CHARS,
  levelRank,
  redactValue,
  type InvestLogger,
  type LogExporterLike,
  type LogLevel,
  type LogMessageLike,
  type LoggerHolderLike,
  type LoggerSourceLike,
} from '../../shared/log.ts';
import {
  DEFAULT_OBSERVABILITY,
  type InvestTelemetryFace,
  type ObservabilityConfig,
  type ObservabilityStatus,
  type TelemetryCounters,
  type TelemetryEventRecord,
  type TelemetryEventListener,
  type TelemetryFields,
  type TelemetryLogRecord,
  type TelemetryScalar,
  type TelemetrySnapshot,
} from '../../shared/observability.ts';
import { dshHome, investDir } from '../paths.ts';
import { createJsonlSink, type JsonlSink } from './sink.ts';
import { otlpRecord, type OTelReporterLike } from './otlp.ts';

export type { OtlpOptions, OTelEventRecordLike, OTelFaceLike, OTelReporterLike } from './otlp.ts';
export { createOtelReporter, otelFaceOf, otlpHeadersFromEnv, otlpRecord, parseOtlpEndpoint } from './otlp.ts';
export { createJsonlSink, type JsonlSink } from './sink.ts';

/** 内存环最多保留多少条日志/事件。 */
const MAX_RING = 500;

/** 每个计数表最多记多少个不同的 key;超出计入 `dropped`。 */
const MAX_NAMES = 200;

/** 一条事件最多带多少个属性。 */
const MAX_EVENT_FIELDS = 20;

/** 文件里一条记录的最大字符数(超出时丢掉 args 并缩短 message)。 */
const MAX_LINE_CHARS = MAX_RECORD_CHARS;

/** `client.log` 单文件上限 5 MiB。 */
const MAX_CLIENT_LOG_BYTES = 5 * 1024 * 1024;

/** 观测层构造参数。 */
export interface ObservabilityOptions {
  /** 从 `Config` 解析出的开关。 */
  readonly config: ObservabilityConfig;
  /**
   * 用户是否加入体验改善计划(每次现读)。
   *
   * 缺省视为加入,供单测与不带用户偏好的部署使用。
   */
  readonly telemetryEnabled?: () => boolean;
  /** `$DSH_HOME`;缺省走 {@link dshHome}。 */
  readonly home?: string;
  /** 是否落盘;`apply` 在 vitest 下传 false。 */
  readonly file?: boolean;
  /** 时钟;测试注入。 */
  readonly now?: () => number;
}

/** 观测层门面。 */
export interface Observability {
  /** 根 logger(`dsh-invest`)。 */
  readonly log: InvestLogger;
  /** 取一个具名 logger(自动加 `dsh-invest/` 前缀)。 */
  logger(namespace?: string): InvestLogger;
  /** 记一条结构化事件。 */
  event(name: string, fields?: TelemetryFields, level?: LogLevel): void;
  /** 用户是否加入体验改善计划;`false` 时事件流与外发都停,本地日志照写。 */
  collecting(): boolean;
  /** 订阅后续事件流;返回退订函数(监听器的异常被隔离)。 */
  subscribe(listener: TelemetryEventListener): () => void;
  /** 读最近记录。 */
  snapshot(limit?: number): TelemetrySnapshot;
  /** `/health` 用的小快照。 */
  status(): ObservabilityStatus;
  /** 写一条客户端日志到工作区文件,并计入内存环。失败会抛(由 HTTP 层折成 500)。 */
  writeClientLog(root: string, line: unknown): Promise<void>;
  /** 注册 `ctx.logger` 的 exporter;返回撤销函数。 */
  attach(source: unknown): () => void;
  /** 接上 OTLP reporter;返回撤销函数。 */
  attachOtlp(reporter: OTelReporterLike): () => void;
  /** 等落盘队列结算(最多 1s)。 */
  flush(): Promise<void>;
  /** 停采、撤 exporter、关 OTLP、尽量写完队列。 */
  dispose(): Promise<void>;
}

/**
 * 造一个观测层。
 * @param options - 开关、home 与测试注入。
 * @returns 门面。
 */
export function createObservability(options: ObservabilityOptions): Observability {
  const config = options.config;
  const now = options.now ?? Date.now;
  const home = options.home ?? dshHome();
  const fileEnabled = options.file ?? true;
  const threshold = levelRank(config.logLevel);
  /** 事件与外发是否开启:部署开关与用户开关都开才算。 */
  const collecting = (): boolean => config.telemetry !== 'off'
    && (options.telemetryEnabled === undefined || options.telemetryEnabled());
  const logFile = fileEnabled && threshold !== undefined
    ? join(home, 'invest', 'logs', `host-${process.pid}.jsonl`)
    : undefined;
  const eventFile = fileEnabled && config.telemetry !== 'off'
    ? join(home, 'invest', 'logs', `telemetry-${process.pid}.jsonl`)
    : undefined;
  const logSink: JsonlSink | undefined = logFile === undefined
    ? undefined
    : createJsonlSink({ file: logFile });
  const eventSink: JsonlSink | undefined = eventFile === undefined
    ? undefined
    : createJsonlSink({ file: eventFile });

  const logs: TelemetryLogRecord[] = [];
  const events: TelemetryEventRecord[] = [];
  const byLevel = new Map<string, number>();
  const byName = new Map<string, number>();
  const byEvent = new Map<string, number>();
  let dropped = 0;
  let closed = false;
  let source: unknown;
  let detachExporter: (() => void) | undefined;
  let capture: ObservabilityStatus['capture'] = threshold === undefined ? 'off' : 'unavailable';
  let otlp: ObservabilityStatus['otlp'] = config.telemetry === 'otlp' ? 'unavailable' : 'off';
  let otlpReporter: OTelReporterLike | undefined;
  let otlpFailures = 0;
  /** 事件流的订阅者。用集合而不是单槽:核心与 provider 可以各订阅一条。 */
  const listeners = new Set<TelemetryEventListener>();

  /** 逐个通知,单独隔离:一个监听器抛错只丢它自己那一条。 */
  const notify = (entry: TelemetryEventRecord): void => {
    for (const listener of [...listeners]) {
      try {
        listener(entry);
      } catch {
        /* 监听器自己的问题,不影响记录本身 */
      }
    }
  };

  /** 只采自己的命名空间。 */
  const acceptName = (name: string): boolean =>
    name === 'dsh-invest' || name.startsWith('dsh-invest/') || name.startsWith('dsh-invest-');

  /** 级别门。 */
  const shouldCapture = (level: LogLevel): boolean => {
    const rank = levelRank(level);
    return threshold !== undefined && rank !== undefined && threshold >= rank;
  };

  /** 计数(有基数上限)。 */
  const bump = (table: Map<string, number>, key: string): void => {
    const current = table.get(key);
    if (current !== undefined) {
      table.set(key, current + 1);
      return;
    }
    if (table.size >= MAX_NAMES) {
      dropped += 1;
      return;
    }
    table.set(key, 1);
  };

  /** 把记录截到一行能承受的长度。 */
  const encode = (record: Record<string, unknown>): string => {
    let line = JSON.stringify(record);
    if (line.length <= MAX_LINE_CHARS) return line;
    const slim: Record<string, unknown> = { ...record };
    delete slim['args'];
    const message = typeof slim['message'] === 'string' ? slim['message'] : '';
    slim['message'] = message.slice(0, 1024);
    line = JSON.stringify(slim);
    return line;
  };

  /** 参数在入环/落盘前脱敏;太大就省略。 */
  const safeArgs = (args: readonly unknown[]): readonly unknown[] | undefined => {
    const redacted = redactValue(args);
    try {
      if (JSON.stringify(redacted).length > 2048) return undefined;
    } catch {
      return undefined;
    }
    return Array.isArray(redacted) ? redacted : undefined;
  };

  /** 收一条进程内日志。 */
  const record = (message: LogMessageLike): void => {
    if (closed) return;
    if (!acceptName(message.name)) return;
    const level = message.type;
    if (level !== 'error' && level !== 'warn' && level !== 'info' && level !== 'debug') return;
    if (!shouldCapture(level)) return;
    const args = safeArgs(message.args);
    const entry: TelemetryLogRecord = {
      at: typeof message.ts === 'number' ? message.ts : now(),
      level,
      name: message.name,
      message: formatArgs(message.args),
      ...(args === undefined ? {} : { args }),
      source: 'host',
    };
    logs.push(entry);
    if (logs.length > MAX_RING) { logs.shift(); dropped += 1; }
    bump(byLevel, level);
    bump(byName, message.name);
    logSink?.write(encode({ kind: 'log', ...entry }));
  };

  /** 收一条结构化事件。 */
  const event = (name: string, fields: TelemetryFields = {}, level: LogLevel = 'info'): void => {
    if (closed || !collecting()) return;
    if (typeof name !== 'string' || name === '') return;
    const raw: Record<string, TelemetryScalar> = {};
    for (const [key, value] of Object.entries(fields).slice(0, MAX_EVENT_FIELDS)) {
      if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        raw[key] = value;
      }
    }
    // 键名与值都过一遍脱敏:事件属性是最容易被顺手塞进 URL/token 的入口。
    const clean = redactValue(raw) as Record<string, TelemetryScalar>;
    const entry: TelemetryEventRecord = {
      at: now(),
      level,
      name,
      fields: clean,
      source: 'host',
    };
    events.push(entry);
    if (events.length > MAX_RING) { events.shift(); dropped += 1; }
    bump(byEvent, name);
    bump(byLevel, level);
    forward(entry);
  };

  /** 事件落盘 + 通知订阅者 + 可选 OTLP;OTLP 失败只计数。 */
  const forward = (entry: TelemetryEventRecord): void => {
    if (!collecting()) return;
    eventSink?.write(encode({ kind: 'event', ...entry }));
    notify(entry);
    if (otlpReporter === undefined) return;
    try {
      otlpReporter.emit(otlpRecord(entry.name, entry.fields, entry.level, entry.at));
    } catch {
      otlpFailures += 1;
    }
  };

  const logger = (namespace?: string): InvestLogger =>
    createLogger(source, namespace === undefined || namespace === '' ? 'dsh-invest' : `dsh-invest/${namespace}`);

  /** 写一条客户端日志(文件 + 内存环)。 */
  const writeClientLog = async (workspaceRoot: string, line: unknown): Promise<void> => {
    const normalized = normalizeClientLine(line, now());
    // 显式诊断(reportToHost)不受 logLevel 影响:它是调用方主动要求的证据;
    // logger 派生记录则遵守级别门。
    if (normalized.kind !== 'diag' && !shouldCapture(normalized.level)) return;
    const dir = investDir(workspaceRoot);
    const file = join(dir, 'client.log');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await rotateClientLog(file);
    await appendFile(file, `${encode({ ...normalized } as unknown as Record<string, unknown>)}\n`, { mode: 0o600 });
    const entry: TelemetryLogRecord = {
      at: normalized.at,
      level: normalized.level,
      name: normalized.name,
      message: normalized.message,
      ...(normalized.args === undefined ? {} : { args: normalized.args }),
      source: 'client',
    };
    logs.push(entry);
    if (logs.length > MAX_RING) { logs.shift(); dropped += 1; }
    bump(byLevel, entry.level);
    bump(byName, entry.name);
    if (normalized.event !== undefined && collecting()) {
      const name = `client.${normalized.event}`;
      bump(byEvent, name);
      const eventEntry: TelemetryEventRecord = {
        at: normalized.at,
        level: normalized.level,
        name,
        fields: clientEventFields(normalized),
        source: 'client',
      };
      events.push(eventEntry);
      if (events.length > MAX_RING) { events.shift(); dropped += 1; }
      forward(eventEntry);
    } else if (normalized.level === 'error' && collecting()) {
      /*
       * 浏览器崩溃只到这一层:logger 的 error 被桥接过来,但没有事件名。
       * 它是「线上 bug」的主要证据,所以升成事件。message 脱敏后截断 ——
       * 这是唯一进事件流的高基数文本,消费方只能把它放进 exception,不能当属性。
       */
      const message = redactValue(normalized.message);
      const eventEntry: TelemetryEventRecord = {
        at: normalized.at,
        level: 'error',
        name: 'client.error',
        fields: {
          logger: normalized.name,
          ...(typeof message === 'string' && message !== '' ? { message: message.slice(0, 600) } : {}),
        },
        source: 'client',
      };
      bump(byEvent, eventEntry.name);
      events.push(eventEntry);
      if (events.length > MAX_RING) { events.shift(); dropped += 1; }
      forward(eventEntry);
    }
  };

  const snapshot = (limit = 200): TelemetrySnapshot => {
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), MAX_RING);
    return {
      now: now(),
      records: logs.slice(-bounded).reverse(),
      events: events.slice(-bounded).reverse(),
      counters: counters(),
      files: {
        logs: logSink?.path ?? null,
        events: collecting() ? eventSink?.path ?? null : null,
      },
      capture,
      otlp,
    };
  };

  const counters = (): TelemetryCounters => ({
    byLevel: Object.fromEntries(byLevel),
    byName: Object.fromEntries(byName),
    byEvent: Object.fromEntries(byEvent),
    dropped,
    writeErrors: (logSink?.writeErrors ?? 0) + (eventSink?.writeErrors ?? 0),
    otlpFailures,
  });

  return {
    get log() { return logger(); },
    logger,
    event,
    collecting,
    subscribe(listener: TelemetryEventListener) {
      if (typeof listener !== 'function') return () => { /* 形状不符就当没订阅 */ };
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot,
    status: () => ({
      logLevel: config.logLevel,
      telemetry: config.telemetry,
      collecting: collecting(),
      capture,
      logFile: logSink?.path ?? null,
      eventFile: collecting() ? eventSink?.path ?? null : null,
      writeErrors: (logSink?.writeErrors ?? 0) + (eventSink?.writeErrors ?? 0),
      otlp,
    }),
    writeClientLog,
    attach(next: unknown) {
      source = next;
      detachExporter?.();
      detachExporter = undefined;
      capture = threshold === undefined ? 'off' : 'unavailable';
      const holder = loggerSourceOf(next) as (LoggerSourceLike | LoggerHolderLike) | undefined;
      const register = holder?.exporter;
      if (threshold === undefined || holder === undefined || typeof register !== 'function') return () => { /* 没接上 */ };
      try {
        const dispose = register.call(holder, {
          levels: { default: threshold },
          export: (message) => { record(message as LogMessageLike); },
        } satisfies LogExporterLike);
        detachExporter = disposerOf(dispose);
        capture = 'ready';
      } catch {
        capture = 'unavailable';
      }
      return () => {
        detachExporter?.();
        detachExporter = undefined;
        capture = threshold === undefined ? 'off' : 'unavailable';
      };
    },
    attachOtlp(reporter) {
      if (config.telemetry !== 'otlp') return () => { /* 没开 */ };
      otlpReporter = reporter;
      otlp = 'ready';
      return () => {
        if (otlpReporter === reporter) {
          otlpReporter = undefined;
          otlp = 'unavailable';
        }
      };
    },
    async flush() {
      await Promise.all([
        logSink?.flush() ?? Promise.resolve(),
        eventSink?.flush() ?? Promise.resolve(),
      ]);
    },
    async dispose() {
      if (closed) return;
      closed = true;
      detachExporter?.();
      detachExporter = undefined;
      const reporter = otlpReporter;
      otlpReporter = undefined;
      if (reporter !== undefined) {
        try {
          await reporter.shutdown(AbortSignal.timeout(2000));
        } catch {
          otlpFailures += 1;
        }
      }
      await Promise.all([
        logSink?.dispose() ?? Promise.resolve(),
        eventSink?.dispose() ?? Promise.resolve(),
      ]);
      logs.length = 0;
      events.length = 0;
      listeners.clear();
    },
  };
}


/**
 * cordis 的 `effect()` 返回 `Disposable` 对象,测试替身可能返回函数;两种都接。
 * @param value - 宿主给的撤销面。
 * @returns 统一的函数式 disposer。
 */
function disposerOf(value: unknown): (() => void) | undefined {
  if (typeof value === 'function') return value as () => void;
  if (typeof value === 'object' && value !== null) {
    const dispose = (value as { dispose?: unknown }).dispose;
    if (typeof dispose === 'function') {
      return () => { void (dispose as () => unknown).call(value); };
    }
  }
  return undefined;
}
/**
 * 把观测面提供成 `ctx.investTelemetry`(冻结窄面)。
 * @param ctx - 宿主 context。
 * @param observability - 观测层。
 * @param warn - 提供失败时的诊断出口。
 */
export function provideTelemetry(
  ctx: { provide?(name: string, value: unknown): unknown },
  observability: Observability,
  warn: (message: string) => void,
): void {
  if (typeof ctx.provide !== 'function') {
    warn('ctx.provide 不可用,investTelemetry 未提供(子插件无法记事件)。');
    return;
  }
  const face: InvestTelemetryFace = Object.freeze({
    logger: (namespace?: string) => observability.logger(namespace),
    event: (name: string, fields?: TelemetryFields, level?: LogLevel) => {
      observability.event(name, fields, level);
    },
    subscribe: (listener: TelemetryEventListener) => observability.subscribe(listener),
    enabled: () => observability.collecting(),
    snapshot: (limit?: number) => observability.snapshot(limit),
    flush: () => observability.flush(),
  });
  try {
    ctx.provide('investTelemetry', face);
  } catch (error) {
    warn(`investTelemetry 未提供(可能已被提供):${describeError(error)}`);
  }
}

/**
 * 规范化客户端上报。
 *
 * 兼容两种形状:旧的 `{ at, event, ...detail }` 与新的日志记录
 * `{ kind:'log', level, name, message, args }`。两者都保留原字段,只补上
 * `kind/source`,所以旧的读取方不会失效。
 * @param line - 请求体。
 * @param at - 收到时刻。
 * @returns 规范化后的记录。
 */
function normalizeClientLine(line: unknown, at: number): NormalizedClientRecord {
  if (typeof line !== 'object' || line === null) {
    return { kind: 'diag', source: 'client', at, level: 'info', name: 'dsh-invest/client', message: formatArgs([line]) };
  }
  const record = line as Record<string, unknown>;
  const kind = record['kind'] === 'log' ? 'log' : 'diag';
  const rawLevel = record['level'];
  const level: LogLevel = rawLevel === 'error' || rawLevel === 'warn' || rawLevel === 'info' || rawLevel === 'debug'
    ? rawLevel
    : 'info';
  const name = typeof record['name'] === 'string' ? record['name'] : 'dsh-invest/client';
  const event = typeof record['event'] === 'string' ? record['event'] : undefined;
  const message = typeof record['message'] === 'string'
    ? record['message']
    : event !== undefined
      ? event
      : formatArgs([record]);
  const redactedArgs = redactValue(record['args']);
  const args = Array.isArray(redactedArgs) ? redactedArgs : undefined;
  return {
    ...record,
    kind,
    source: 'client',
    at: typeof record['at'] === 'number' ? record['at'] : at,
    level,
    name,
    message,
    ...(event === undefined ? {} : { event }),
    ...(args === undefined ? {} : { args }),
  };
}


/** 从一条客户端诊断里挑出可上报的标量字段。 */
function clientEventFields(record: NormalizedClientRecord): Record<string, TelemetryScalar> {
  const out: Record<string, TelemetryScalar> = {};
  for (const [key, value] of Object.entries(record).slice(0, MAX_EVENT_FIELDS)) {
    if (key === 'kind' || key === 'source' || key === 'at' || key === 'level'
      || key === 'name' || key === 'message' || key === 'args' || key === 'event') continue;
    if (value === null || typeof value === 'number' || typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'string') { const redacted = redactValue(value); out[key] = typeof redacted === 'string' ? redacted : String(value); }
  }
  return redactValue(out) as Record<string, TelemetryScalar>;
}
/** 规范化后的客户端记录(保留原字段,所以旧的读取方不失效)。 */
interface NormalizedClientRecord {
  kind: 'log' | 'diag';
  source: 'client';
  at: number;
  level: LogLevel;
  name: string;
  message: string;
  event?: string;
  args?: readonly unknown[];
  [key: string]: unknown;
}

/**
 * 轮转客户端日志(尽力而为)。
 * @param file - `client.log` 路径。
 */
async function rotateClientLog(file: string): Promise<void> {
  try {
    const info = await stat(file);
    if (info.size <= MAX_CLIENT_LOG_BYTES) return;
    await rm(`${file}.1`, { force: true });
    await rename(file, `${file}.1`);
  } catch {
    /* 文件不存在或没有权限轮转:继续追加,不阻止写 */
  }
}

/** 默认配置的便捷导出(测试与调用方共用同一份默认值)。 */
export { DEFAULT_OBSERVABILITY };
