// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 结构性 logger 面与安全序列化 —— 双半共享。
 *
 * 宿主已经内建了一个日志服务(cordis 的 `ctx.logger`),所以这里**不实现分发**,
 * 只做三件宿主不做的事:
 *
 *  1. **形状再证**:`ctx.logger` 来自宿主,可能缺席或形状随版本漂移。探不到时退回
 *     `console`,而不是让一个诊断能力变成插件的加载失败。
 *  2. **文件落盘用的格式化**:`Logger.format` 在宿主内部,我们的 JSONL sink 与浏览器
 *     上报都需要同一套 `%s/%d/%o` 语义,所以在这里复刻一遍并钉住。
 *  3. **脱敏与截断**:日志会离开进程(写文件、POST 给宿主),而这里最容易被写进
 *     令牌、URL query 或巨大的对象。键名脱敏、循环引用、长度上限都在这一层做,
 *     调用点就不需要各写一遍。
 *
 * 浏览器半也会 import 本模块,因此**不能出现任何 `node:*`**。
 * @module dsh-invest/shared/log
 */

/** 记录级别(不含 `off`)。 */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

/** 采集级别:`off` 表示不注册 exporter。 */
export type LogCaptureLevel = LogLevel | 'off';

/** 一条日志记录里我们会用到的字段(与 cordis 的 `Message` 结构一致)。 */
export interface LogMessageLike {
  ts: number;
  name: string;
  type: LogLevel;
  level?: number;
  args: unknown[];
}

/** exporter 面(与 cordis 的 `Exporter` 结构一致)。 */
export interface LogExporterLike {
  levels?: Record<string, number>;
  maxLength?: number;
  export(message: LogMessageLike): void;
}

/** 宿主 logger 服务:可调用,并带 exporter 注册与四个级别方法。 */
export interface LoggerSourceLike {
  (name?: string): LoggerMethods;
  exporter?(exporter: LogExporterLike): unknown;
}

/** 只有四个级别方法、不可调用的持有者(测试替身可能长这样)。 */
export interface LoggerHolderLike extends LoggerMethods {
  exporter?(exporter: LogExporterLike): unknown;
}

/** 一个具名 logger。 */
export interface InvestLogger extends LoggerMethods {
  /** 记录里显示的名字(`dsh-invest`、`dsh-invest/lake`……)。 */
  readonly name: string;
}

/** 四个级别方法的最小形状。 */
export interface LoggerMethods {
  error(message: unknown, ...args: unknown[]): void;
  warn(message: unknown, ...args: unknown[]): void;
  info(message: unknown, ...args: unknown[]): void;
  debug(message: unknown, ...args: unknown[]): void;
}

/** 一条记录最多保留多少字符。超过就截断并加省略号。 */
export const MAX_RECORD_CHARS = 4096;

/** 一次序列化最多下钻多少层。 */
const MAX_DEPTH = 4;

/** 对象/数组最多保留多少项。 */
const MAX_ITEMS = 50;

/** 单个字符串最多保留多少字符。 */
const MAX_STRING = 2048;

/**
 * 键名脱敏表。
 *
 * 这是**保守匹配**:宁可少记一个有用字段,也不把凭据写进日志。键名大小写与
 * `-`/`_` 写法都归一化后比较。
 */
const SECRET_KEY = /^(?:authorization|proxy-authorization|api[-_]?key|apikey|secret|client[-_]?secret|token|access[-_]?token|refresh[-_]?token|password|passphrase|cookie|set-cookie|x-api-key)$/i;

/** URL query 里需要抹掉的值。 */
const SECRET_QUERY = /([?&](?:token|key|secret|signature|api_key|apikey|access_token)=)[^&#\s]*/gi;

/** `Bearer xxx` 这类头值。 */
const SECRET_BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi;

/** 记录级别到 cordis 数字级别的映射(与 `LoggerLevel` 一致)。 */
const LEVEL_RANK: Record<LogCaptureLevel, number | undefined> = {
  off: undefined,
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

/**
 * 把采集级别折成 cordis 的数值级别。
 * @param level - 采集级别。
 * @returns `off` 时为 undefined;其余为 0..3。
 */
export function levelRank(level: LogCaptureLevel): number | undefined {
  return LEVEL_RANK[level];
}

/**
 * 从宿主给的任意值里认出 logger 服务。
 *
 * 只做**结构探测**:可调用,或带四个级别方法。探测失败返回 undefined —— 调用方
 * 据此退回 console。
 * @param value - `ctx.logger` 或测试替身。
 * @returns 认出的服务面,或 undefined。
 */
export function loggerSourceOf(value: unknown): LoggerSourceLike | LoggerHolderLike | undefined {
  if (typeof value === 'function') return value as LoggerSourceLike;
  if (methodsOf(value) !== undefined) return value as LoggerHolderLike;
  return undefined;
}

/**
 * 造一个具名 logger。
 *
 * 服务在时把参数**原样**交给它(宿主 exporter 自己格式化);服务缺席或调用抛错时
 * 退回 console。console 后备的第一个参数是完整的一句 `[name] message`,与迁移前
 * `console.warn('[dsh-invest] ...')` 的形状一致 —— 既有测试对首个参数的断言因此
 * 不需要改。
 * @param source - `ctx.logger` 或测试替身。
 * @param name - 记录里显示的名字。
 * @returns 具名 logger(冻结)。
 */
export function createLogger(source: unknown, name: string): InvestLogger {
  const handle = resolveHandle(source, name);
  const method = (level: LogLevel) => (message: unknown, ...args: unknown[]): void => {
    if (handle !== undefined) {
      try {
        handle[level](message, ...args);
        return;
      } catch {
        /* 宿主 logger 内部抛错不该让调用点失败,退回 console 再试一次 */
      }
    }
    fallback(level, name, [message, ...args]);
  };
  return Object.freeze({
    name,
    error: method('error'),
    warn: method('warn'),
    info: method('info'),
    debug: method('debug'),
  });
}

/**
 * 取出可调用的 logger 句柄。
 * @param source - 宿主服务。
 * @param name - 名字。
 * @returns 句柄,或 undefined。
 */
function resolveHandle(source: unknown, name: string): LoggerMethods | undefined {
  if (typeof source === 'function') {
    try {
      const produced = (source as LoggerSourceLike)(name);
      const methods = methodsOf(produced);
      if (methods !== undefined) return methods;
    } catch {
      /* 服务可调用但拒绝按名字创建;继续试它自己的方法 */
    }
  }
  return methodsOf(source);
}

/**
 * 判定一个值是否带齐四个级别方法。
 * @param value - 待判定的值。
 * @returns 带齐时为 true。
 */
function methodsOf(value: unknown): LoggerMethods | undefined {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const complete = (['error', 'warn', 'info', 'debug'] as const)
    .every((level) => typeof record[level] === 'function');
  return complete ? (value as LoggerMethods) : undefined;
}

/**
 * console 后备。
 * @param level - 级别。
 * @param name - logger 名字。
 * @param args - 原始参数。
 */
function fallback(level: LogLevel, name: string, args: unknown[]): void {
  const text = `[${name}] ${formatArgs(args)}`;
  try {
    console[level](text);
  } catch {
    /* 没有 console 的宿主(或 console 被替换成不完整对象) */
  }
}

/**
 * 按宿主 `Logger.format` 的语义拼一句话。
 *
 * 支持的占位符:`%s` `%d` `%i` `%f` `%o` `%O` `%c` `%C` `%%`。未知占位符原样保留。
 * 首个参数是 `Error` 时取其 stack/message;不是字符串时按结构化值渲染。
 * @param args - 交给 logger 的原始参数。
 * @returns 一行(可能被截断)。
 */
export function formatArgs(args: readonly unknown[]): string {
  if (args.length === 0) return '';
  const first = args[0];
  if (first instanceof Error) {
    const rest = args.slice(1).map(render).join(' ');
    return clip(rest === '' ? errorText(first) : `${errorText(first)} ${rest}`);
  }
  if (typeof first !== 'string') {
    return clip(args.map(render).join(' '));
  }
  let index = 1;
  let format = first.replace(/%([a-zA-Z%])/g, (match, char: string) => {
    if (match === '%%') return '%';
    if (index >= args.length) return match;
    const value = args[index];
    index += 1;
    switch (char) {
      case 's': return rawText(value);
      case 'd':
      case 'i': return String(Math.trunc(Number(value)));
      case 'f': return String(Number(value));
      case 'o':
      case 'O': return json(value);
      case 'c':
      case 'C': return '';
      default: return match;
    }
  });
  const rest = args.slice(index).map(render).join(' ');
  format = rest === '' ? format : `${format} ${rest}`;
  return clip(format);
}

/**
 * 把一个值渲染成一句话(脱敏后)。
 * @param value - 任意值。
 * @returns 渲染结果。
 */
function render(value: unknown): string {
  if (value instanceof Error) return errorText(value);
  if (typeof value === 'string') return redactString(value);
  if (value !== null && typeof value === 'object') return json(value);
  return rawText(value);
}

/**
 * 非对象值的字符串化。
 * @param value - 任意值。
 * @returns 字符串。
 */
function rawText(value: unknown): string {
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'bigint') return `${String(value)}n`;
  if (typeof value === 'symbol') return String(value);
  return String(value);
}

/**
 * Error 的可读文本。
 * @param error - 错误。
 * @returns stack 优先,其次 message。
 */
function errorText(error: Error): string {
  const text = error.stack ?? error.message;
  return redactString(text);
}

/**
 * JSON 化一个值(脱敏 + 截断)。
 * @param value - 任意值。
 * @returns JSON 文本;失败时退回 String。
 */
function json(value: unknown): string {
  try {
    return JSON.stringify(redactValue(value)) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * 截断到记录上限。
 * @param text - 原文。
 * @returns 截断后的文本。
 */
function clip(text: string): string {
  if (text.length <= MAX_RECORD_CHARS) return text;
  return `${text.slice(0, MAX_RECORD_CHARS)}...`;
}

/**
 * 脱敏一个字符串里的 Bearer/Basic 头与 URL query 值。
 * @param value - 原文。
 * @returns 脱敏后的字符串(再截到单串上限)。
 */
export function redactString(value: string): string {
  const redacted = value
    .replace(SECRET_BEARER, '$1 [redacted]')
    .replace(SECRET_QUERY, '$1[redacted]');
  return redacted.length <= MAX_STRING ? redacted : `${redacted.slice(0, MAX_STRING)}...`;
}

/**
 * 生成一个 JSON 安全的脱敏副本(与 {@link redactValue} 同一实现)。
 *
 * 单独导出这个名字是为了在文件 sink / 浏览器上报的调用点表达意图:那里要的是
 * 「可序列化」,不是「脱敏」本身。
 * @param value - 任意值。
 * @returns 可 JSON 化的值。
 */
export function serializeValue(value: unknown): unknown {
  return redactValue(value);
}

/**
 * 生成一个 JSON 安全的脱敏副本。
 *
 * - 敏感键名 → `'[redacted]'`;
 * - 循环引用 → `'[circular]'`;
 * - 超过深度/项数/字符串长度 → 截断;
 * - `Error` → `{ name, message }`;`Date` → ISO;`Map`/`Set` → 数组。
 *
 * 同一个对象引用出现两次**不算**循环(递归返回后会从 seen 里移除),只有实际的
 * 环才是 `[circular]`。
 * @param value - 任意值。
 * @param depth - 内部递归深度。
 * @param seen - 内部环检测。
 * @returns 可 JSON 化的值。
 */
export function redactValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null) return null;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return `${String(value)}n`;
  if (typeof value === 'symbol' || typeof value === 'function') return String(value);
  if (value === undefined) return undefined;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message) };
  }
  if (depth >= MAX_DEPTH) return '[depth]';
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    const out = value.slice(0, MAX_ITEMS).map((item) => redactValue(item, depth + 1, seen));
    seen.delete(value);
    return out;
  }
  if (value instanceof Map) {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    const out = [...value.entries()]
      .slice(0, MAX_ITEMS)
      .map(([key, item]) => [redactValue(key, depth + 1, seen), redactValue(item, depth + 1, seen)]);
    seen.delete(value);
    return out;
  }
  if (value instanceof Set) {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    const out = [...value].slice(0, MAX_ITEMS).map((item) => redactValue(item, depth + 1, seen));
    seen.delete(value);
    return out;
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, MAX_ITEMS)) {
      out[key] = SECRET_KEY.test(key) ? '[redacted]' : redactValue(item, depth + 1, seen);
    }
    seen.delete(value);
    return out;
  }
  return String(value);
}
