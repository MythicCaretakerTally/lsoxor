// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 观测层的配置模型 —— 与「用户偏好」分开。
 *
 * `PREF_FIELDS` 里有一项用户开关(`experienceImprovement`,默认开);没有它就
 * 不收集、不外发遥测。这里的三个字段是**部署方**的诊断开关,故意**非 volatile**:
 *
 *  · 宿主的 Config-form 生成器只渲染 volatile 字段,所以它们不会出现在 Plugins
 *    表单里,只从 cordis.yml 配置;
 *  · 改动它们会重挂 entry,`apply` 因此每次读到的都是当前值,不需要 `get()` 穿透。
 *
 * 三个字段仍走 `Config` 的 `.loose()`:旧配置里的坏值降级为默认,而不是让插件
 * 加载失败。
 * @module dsh-invest/shared/observability
 */

import type { InvestLogger, LogCaptureLevel, LogLevel } from './log.ts';

/** 采集级别。`off` = 不注册 exporter,也不写文件。 */
export const LOG_LEVELS = ['off', 'error', 'warn', 'info', 'debug'] as const;

/** 遥测模式。`otlp` = 本地 + 可选 OTLP;没有 `ctx.otel` 时自动降级为 `local`。 */
export const TELEMETRY_MODES = ['off', 'local', 'otlp'] as const;

/** 遥测模式类型。 */
export type TelemetryMode = (typeof TELEMETRY_MODES)[number];

/** 遥测属性只接受标量:对象会让基数与泄漏面都不可控。 */
export type TelemetryScalar = string | number | boolean | null;

/** 一条遥测事件的属性表。 */
export type TelemetryFields = Record<string, TelemetryScalar>;

/** 观测层配置(从 `Config` 解析)。 */
export interface ObservabilityConfig {
  readonly logLevel: LogCaptureLevel;
  readonly telemetry: TelemetryMode;
  /** OTLP logs 端点;空串表示没配。 */
  readonly otlpEndpoint: string;
}

/** 三个字段的名字 —— 与 `Config` 的 schema 逐项比对。 */
export const OBSERVABILITY_FIELDS = ['logLevel', 'telemetry', 'otlpEndpoint'] as const;

/** 字段名联合。 */
export type ObservabilityField = (typeof OBSERVABILITY_FIELDS)[number];

/** 默认值:只写本机、info 级别、不出站。 */
export const DEFAULT_OBSERVABILITY: ObservabilityConfig = {
  logLevel: 'info',
  telemetry: 'local',
  otlpEndpoint: '',
};

/**
 * 从入口配置里解析观测层配置。
 *
 * 不认识的取值一律退回默认值 —— 与 `resolvePrefs` 同一条「两次收窄」纪律:
 * `.loose()` 保证 entry 不因坏值加载失败,这里保证默认值是唯一兜底来源。
 * @param config - loader 行 `config:` 块(或已解析的配置)。
 * @returns 解析后的配置。
 */
export function resolveObservability(config: Record<string, unknown> | undefined): ObservabilityConfig {
  return {
    logLevel: oneOf(config?.['logLevel'], LOG_LEVELS, DEFAULT_OBSERVABILITY.logLevel),
    telemetry: oneOf(config?.['telemetry'], TELEMETRY_MODES, DEFAULT_OBSERVABILITY.telemetry),
    otlpEndpoint: typeof config?.['otlpEndpoint'] === 'string'
      ? config['otlpEndpoint'].trim()
      : DEFAULT_OBSERVABILITY.otlpEndpoint,
  };
}

/**
 * 在闭集合里收窄一个值。
 * @param value - 待判定的值。
 * @param allowed - 允许的取值。
 * @param fallback - 不匹配时的默认值。
 * @returns 收窄后的值。
 */
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? value as T
    : fallback;
}

/** 一条日志记录(内存环与文件里的形状)。 */
export interface TelemetryLogRecord {
  readonly at: number;
  readonly level: LogLevel;
  readonly name: string;
  readonly message: string;
  /** 机器可读的原始参数(已脱敏/截断);为空时省略。 */
  readonly args?: readonly unknown[];
  /** 来源:进程内日志或浏览器上报。 */
  readonly source?: 'host' | 'client';
}

/** 一条遥测事件。 */
export interface TelemetryEventRecord {
  readonly at: number;
  readonly level: LogLevel;
  readonly name: string;
  readonly fields: Readonly<TelemetryFields>;
  readonly source?: 'host' | 'client';
}

/** 计数器。名字的基数有上限,溢出计入 `dropped`。 */
export interface TelemetryCounters {
  readonly byLevel: Readonly<Record<string, number>>;
  readonly byName: Readonly<Record<string, number>>;
  readonly byEvent: Readonly<Record<string, number>>;
  /** 超出环/基数上限而丢弃的记录数。 */
  readonly dropped: number;
  /** 文件写入失败次数(日志本身仍然可用)。 */
  readonly writeErrors: number;
  /** OTLP 上报失败次数(本地记录不受影响)。 */
  readonly otlpFailures: number;
}

/** 一次快照。 */
export interface TelemetrySnapshot {
  /** 快照时刻(epoch ms)。 */
  readonly now: number;
  /** 最近的日志,按时间**从新到旧**。 */
  readonly records: readonly TelemetryLogRecord[];
  /** 最近的遥测事件,按时间**从新到旧**。 */
  readonly events: readonly TelemetryEventRecord[];
  readonly counters: TelemetryCounters;
  /** 落盘路径;本部署/测试关闭文件 sink 时为 null。 */
  readonly files: { readonly logs: string | null; readonly events: string | null };
  /** 日志采集是否真的接上了。 */
  readonly capture: 'ready' | 'unavailable' | 'off';
  /** OTLP 是否接上。 */
  readonly otlp: 'off' | 'ready' | 'unavailable';
}

/** `/health` 里的观测段(比快照小,只回答「开没开、写到哪」)。 */
export interface ObservabilityStatus {
  readonly logLevel: LogCaptureLevel;
  readonly telemetry: TelemetryMode;
  /** 用户是否加入体验改善计划。`false` 时事件流与外发都停,本地日志照写。 */
  readonly collecting: boolean;
  readonly capture: 'ready' | 'unavailable' | 'off';
  readonly logFile: string | null;
  readonly eventFile: string | null;
  readonly writeErrors: number;
  readonly otlp: 'off' | 'ready' | 'unavailable';
}

/**
 * 事件流监听器。
 *
 * 在记录路径上**同步**调用,所以它必须自己吞掉异常 —— 一个上报失败的监听器
 * 不该让「记事件」这件事本身失败。
 */
export type TelemetryEventListener = (event: TelemetryEventRecord) => void;

/**
 * 子插件消费的遥测服务面。
 *
 * **窄面**:没有 attach/dispose,也没有文件路径写操作 —— 消费方只能记日志、记事件、
 * 读快照。生命周期由核心的 `apply` 拥有。
 */
export interface InvestTelemetryFace {
  /** 取一个具名 logger(名字会加上 `dsh-invest/` 前缀)。 */
  logger(namespace?: string): InvestLogger;
  /** 记一条结构化运行事件。 */
  event(name: string, fields?: TelemetryFields, level?: LogLevel): void;
  /**
   * 订阅后续事件流(只读),返回退订函数。
   *
   * 存在的原因是「云上报归 provider」:核心只负责**产生并落本地**,把事件转给
   * 外部服务是消费方的选择。所以这里给流,不给端点、不给开关 —— 换一个云服务
   * 只需要换监听器,核心一行不用动。
   */
  subscribe(listener: TelemetryEventListener): () => void;
  /**
   * 用户是否加入了体验改善计划。
   *
   * 外发方(provider 的云 trace)必须自己读它:核心停掉事件流只能挡住事件上报,
   * 挡不住 provider 自己的 span。
   */
  enabled(): boolean;
  /** 读最近记录(默认 200 条)。 */
  snapshot(limit?: number): TelemetrySnapshot;
  /** 等已排队的落盘写完(最多 1s)。 */
  flush(): Promise<void>;
}
