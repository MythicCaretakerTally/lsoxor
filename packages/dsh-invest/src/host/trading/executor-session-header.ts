// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import {
  parseClockSchedule,
  parseExecutorSessionHeader,
  type ClockSchedule,
  type ComposedAccount,
  type ExecutorSessionHeader,
  type ExecutorSessionPurpose,
  type SessionPolicy,
  type SessionStrategyRef,
} from 'dsh-invest-executor-session-format';

/**
 * 创建一次 会话需要调用方决定的全部出生事实；其余字段由 builder 补默认。
 *
 * `accounts` 用 header 自己的 `ComposedAccount` 形状，不是执行器侧的
 * `ExecutorAccount`：后者带 `currency`，而 header 不允许这个键（严格键集合）。
 */
export interface ExecutorSessionHeaderInput {
  readonly sessionId: string;
  readonly by: string;
  readonly timezone?: string;
  readonly restore?: 'auto' | 'manual';
  readonly createdAt?: number;
  readonly agents?: readonly string[];
  readonly accounts: readonly ComposedAccount[];
  readonly purpose?: ExecutorSessionPurpose;
  readonly strategy?: SessionStrategyRef;
  readonly policies?: Readonly<Record<string, SessionPolicy>>;
  readonly generation?: number;
}

const DEFAULT_TIMEZONE = 'UTC';
const DEFAULT_POLICY_NAMES = ['risk', 'approval', 'reconcile', 'retention'] as const;

function defaultPolicies(): Record<string, SessionPolicy> {
  const policies: Record<string, SessionPolicy> = {};
  for (const name of DEFAULT_POLICY_NAMES) policies[name] = { version: 1, value: {} };
  return policies;
}

/**
 * 组装 header，并在返回之前交给 `parseExecutorSessionHeader`。
 *
 * builder 刻意不重复格式层的校验：非空 id、重复 executorId/accountId、secret 扫描、
 * seq/生成号这些不变量只在 parser 里有一份。组装完后立刻解析，等于把「builder 产出的
 * 东西一定是合法 header」钉在类型之外；漏一道检查也会在这里响，而不是等到写日志。
 */
export function buildExecutorSessionHeader(
  input: ExecutorSessionHeaderInput,
): ExecutorSessionHeader {
  const header: ExecutorSessionHeader = {
    v: 4,
    kind: 'header',
    sessionId: input.sessionId,
    seq: 0,
    createdAt: input.createdAt ?? Date.now(),
    by: input.by,
    timezone: input.timezone ?? DEFAULT_TIMEZONE,
    restore: input.restore ?? 'auto',
    agents: input.agents ?? [],
    accounts: input.accounts,
    ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
    ...(input.strategy === undefined ? {} : { strategy: input.strategy }),
    policies: { ...defaultPolicies(), ...(input.policies ?? {}) },
    generation: input.generation ?? 1,
  };
  return parseExecutorSessionHeader(header);
}

const DAILY_KEYS = ['kind', 'time', 'timeZone'] as const;
const WEEKLY_KEYS = ['kind', 'time', 'timeZone', 'weekdays'] as const;
const CALENDAR_TIME = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?$/;
const SUNDAY_ISO = 7;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}

function calendarTime(
  value: unknown,
): { readonly hour: number; readonly minute: number } | undefined {
  if (typeof value !== 'string') return undefined;
  const match = CALENDAR_TIME.exec(value);
  const hour = match?.[1];
  const minute = match?.[2];
  if (hour === undefined || minute === undefined) return undefined;
  // cron 只到分钟；带非零秒/毫秒的 time 表达不出来，宁可返回 undefined 也不提前触发。
  if (Number(match?.[3] ?? '0') !== 0 || Number(match?.[4] ?? '0') !== 0) return undefined;
  return { hour: Number(hour), minute: Number(minute) };
}

/** ISO 星期编号（周一 1、周日 7）→ cron 的 0-6（周日 0）。 */
function calendarDays(value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const days = new Set<number>();
  for (const entry of value) {
    if (
      typeof entry !== 'number'
      || !Number.isSafeInteger(entry)
      || entry < 1
      || entry > SUNDAY_ISO
    ) {
      return undefined;
    }
    days.add(entry === SUNDAY_ISO ? 0 : entry);
  }
  return [...days].sort((left, right) => left - right).join(',');
}

function calendarZone(value: Record<string, unknown>, fallback: string): string | undefined {
  const zone = value['timeZone'];
  if (zone === undefined) return fallback;
  return typeof zone === 'string' && zone !== '' ? zone : undefined;
}

/**
 * 日志的 clock 域比 `ClockSchedule` 宽（多了 daily / weekly），而 clock 只消费
 * `ClockSchedule`。这里把日历式调度折成等价的五字段 cron，时区缺省用 header 的
 * `timezone`；表达不出或字段不合法就返回 undefined，由调用方 fail closed。
 */
function calendarSchedule(
  value: Record<string, unknown>,
  kind: 'daily' | 'weekly',
  fallbackZone: string,
): ClockSchedule | undefined {
  if (!onlyKeys(value, kind === 'daily' ? DAILY_KEYS : WEEKLY_KEYS)) return undefined;
  const time = calendarTime(value['time']);
  const timeZone = calendarZone(value, fallbackZone);
  if (time === undefined || timeZone === undefined) return undefined;
  let expression = `${time.minute} ${time.hour} * * *`;
  if (kind === 'weekly') {
    const days = calendarDays(value['weekdays']);
    if (days === undefined) return undefined;
    expression = `${time.minute} ${time.hour} * * ${days}`;
  }
  return parseClockSchedule({ kind: 'cron', expression, timeZone });
}

/**
 * 从 header 的 `policies.scheduler.value` 取时钟周期。
 *
 * 返回值刻意是 `undefined` 而不是抛错：policy 值是日志里的历史事实，attach 路径读到
 * 坏值应当表现为「这个会话没有调度」（宿主会硬拒绝启动），而不是让读 header 变成异常源。
 */
export function scheduleOfHeader(header: ExecutorSessionHeader): ClockSchedule | undefined {
  const value = header.policies['scheduler']?.value;
  if (!isPlainRecord(value)) return undefined;
  try {
    switch (value['kind']) {
      case 'every':
      case 'rrule':
        return parseClockSchedule(value);
      case 'cron':
        // cron 必须带时区；policy 省略时用 header 自己的时区。
        return parseClockSchedule(
          value['timeZone'] === undefined ? { ...value, timeZone: header.timezone } : value,
        );
      case 'daily':
        return calendarSchedule(value, 'daily', header.timezone);
      case 'weekly':
        return calendarSchedule(value, 'weekly', header.timezone);
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}
