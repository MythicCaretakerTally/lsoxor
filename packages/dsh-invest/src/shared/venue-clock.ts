// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易所时钟：Vela `SymbolInfo.session` 的领域模型与纯换算。
 *
 * 为什么单独成一个双半共享模块：宿主用它展开开市窗口（`host/feed/session.ts`），
 * 客户端用它把 `/symbol` 返回的 clock 映射成 Vela 的 `timezone` / `session` /
 * `session_extended`。两边必须是同一套校验与同一个 24x7 口径，否则会出现
 * 「宿主说闭市、图表说开市」。
 *
 * **缺席 = 连续市场**。不要用一段 `00:00–24:00` 表示 24x7：Vela 只认字面量
 * `'24x7'` 来关闭整套时段功能（见 `velaSessionOf`）。
 *
 * @module dsh-invest/shared/venue-clock
 */

/** 一段当地交易时段；`HH:MM`，`close` 允许 `24:00`。 */
export interface VenueSession {
  readonly open: string;
  readonly close: string;
}

/**
 * 一个交易所的时钟。
 *
 * `sessions` 可以多段（A 股午休）。`extended` 是盘前/盘后；只有它**包住**常规
 * 跨度时才写进 Vela 的 `session_extended` —— 否则 Vela 会判非法并退成整日。
 * `holidays` 只列额外休市日；周末由宿主按当地星期默认休市（与 lake 的
 * `MarketCalendar` 口径不同，那边要求周末也显式列进 `holidays`）。
 */
export interface VenueClock {
  /** IANA 时区，如 `Asia/Shanghai`。 */
  readonly timezone: string;
  /** 常规时段，至少一段。 */
  readonly sessions: readonly VenueSession[];
  /** 扩展时段（盘前/盘后）；缺省表示没有扩展时段。 */
  readonly extended?: readonly VenueSession[];
  /** 集合竞价时段；市价单不参与，限价单可挂。 */
  readonly auctions?: readonly VenueSession[];
  /** 额外休市日 `YYYY-MM-DD`（按 `timezone` 的当地日期）。 */
  readonly holidays?: readonly string[];
}

/** 一个 venue 实际实现了哪些 DataProvider 可选面（wire 上给 Vela 的声明）。 */
export interface ProviderVenueCapabilities {
  readonly enumerate: boolean;
  readonly stream: boolean;
  readonly symbolInfo: boolean;
}

/**
 * 校验一条能力声明。
 *
 * 三个字段必须都是布尔；坏形状返回 `undefined`（调用方回退 provider-wide），
 * 而不是把 `'yes'` 之类的字符串当真值带进 Vela。
 * @param value - 来自 wire 或 provider 的值。
 * @returns 规整后的能力；形状不认时 undefined。
 */
export function normalizeVenueCapabilities(value: unknown): ProviderVenueCapabilities | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const enumerate = record['enumerate'];
  const stream = record['stream'];
  const symbolInfo = record['symbolInfo'];
  if (typeof enumerate !== 'boolean' || typeof stream !== 'boolean' || typeof symbolInfo !== 'boolean') {
    return undefined;
  }
  return { enumerate, stream, symbolInfo };
}

/** Vela `SymbolInfo` 的时段字段。 */
export interface VelaSessionSpec {
  /** `'24x7'` 或 `HHMM-HHMM`。 */
  readonly session: string;
  /** 只有非 24x7 时出现；没有扩展时段时与 `session` 相同。 */
  readonly sessionExtended?: string;
}

const CLOCK = /^(\d{2}):(\d{2})$/;
const HOLIDAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MINUTES = 24 * 60;

/** `HH:MM` → 当天第几分钟；`24:00` = 1440。非法时 undefined。 */
function minutesOf(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = CLOCK.exec(value);
  if (match === null) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59 || hours > 24) return undefined;
  const total = hours * 60 + minutes;
  return total > DAY_MINUTES ? undefined : total;
}

/** 分钟的 `HHMM` 写法；1440 写成 `2400`。 */
function stampOf(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`;
}

/** 规整一组时段；任何一段不合法就整组作废。 */
function normalizeSessions(value: unknown): VenueSession[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const sessions: VenueSession[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined;
    const record = entry as Record<string, unknown>;
    const open = minutesOf(record['open']);
    const close = minutesOf(record['close']);
    // 开盘不能是当天最后一刻；收盘必须晚于开盘。跨午夜（夜盘）本版不支持：
    // 它会让 `HHMM-HHMM` 的跨度倒挂，而 Vela 的 parseWindow 直接判非法。
    if (open === undefined || close === undefined || open >= DAY_MINUTES || close <= open) {
      return undefined;
    }
    sessions.push({ open: String(record['open']).trim(), close: String(record['close']).trim() });
  }
  sessions.sort((left, right) => (minutesOf(left.open) ?? 0) - (minutesOf(right.open) ?? 0));
  return sessions;
}

/** 规整 `holidays`；非法项丢弃而不是让整个时钟作废。 */
function normalizeHolidays(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((one): one is string => typeof one === 'string' && HOLIDAY.test(one)))].sort();
}

/** 一个字符串能不能被 `Intl` 当 IANA 时区。 */
function validTimezone(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const timezone = value.trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    return undefined;
  }
  return timezone;
}

/**
 * 校验并复制一个时钟。
 *
 * **失败开放**：坏时钟返回 `undefined`，调用方按 24x7 处理。一个插件把时区拼错，
 * 症状应该是「时段功能没开」，而不是整张图空白或路由 500。
 * @param value - 来自 provider 或 wire 的值。
 * @returns 规整后的时钟；不合法时 undefined。
 */
export function normalizeVenueClock(value: unknown): VenueClock | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const timezone = validTimezone(record['timezone']);
  const sessions = normalizeSessions(record['sessions']);
  if (timezone === undefined || sessions === undefined) return undefined;
  const extended = record['extended'] === undefined ? undefined : normalizeSessions(record['extended']);
  if (record['extended'] !== undefined && extended === undefined) return undefined;
  const auctions = record['auctions'] === undefined ? undefined : normalizeSessions(record['auctions']);
  if (record['auctions'] !== undefined && auctions === undefined) return undefined;
  return {
    timezone,
    sessions,
    ...(extended === undefined ? {} : { extended }),
    ...(auctions === undefined ? {} : { auctions }),
    holidays: normalizeHolidays(record['holidays']),
  };
}

/** 一组时段的首开→末收跨度。输入必须已规整（非空、升序）。 */
function spanOf(sessions: readonly VenueSession[]): { start: number; end: number } | undefined {
  const first = sessions[0];
  const last = sessions[sessions.length - 1];
  if (first === undefined || last === undefined) return undefined;
  const start = minutesOf(first.open);
  const end = minutesOf(last.close);
  if (start === undefined || end === undefined || start >= end) return undefined;
  return { start, end };
}

/** 连续市场的字面量：一段 `00:00–24:00` 且没有扩展/假期。 */
function isContinuous(clock: VenueClock): boolean {
  if (clock.extended !== undefined && clock.extended.length > 0) return false;
  if (clock.auctions !== undefined && clock.auctions.length > 0) return false;
  if ((clock.holidays?.length ?? 0) > 0) return false;
  if (clock.sessions.length !== 1) return false;
  const only = clock.sessions[0]!;
  return minutesOf(only.open) === 0 && minutesOf(only.close) === DAY_MINUTES;
}

/**
 * 时钟 → Vela 的 `session` / `session_extended`。
 *
 * `session_extended` 在非 24x7 时**总是给**：Vela 在缺省时把整日
 * `00:00–24:00` 当扩展时段，会在图上把整圈都涂成盘前/盘后。扩展时段只有
 * **包住**常规跨度时才采信；不包住的写法 Vela 会判非法并触发同一条整日回退。
 * @param clock - 规整或未规整的时钟。
 * @returns Vela 的时段字段。
 */
export function velaSessionOf(clock: VenueClock | undefined): VelaSessionSpec {
  if (clock === undefined) return { session: '24x7' };
  const normalized = normalizeVenueClock(clock);
  if (normalized === undefined || isContinuous(normalized)) return { session: '24x7' };
  const regular = spanOf(normalized.sessions);
  if (regular === undefined) return { session: '24x7' };
  const session = `${stampOf(regular.start)}-${stampOf(regular.end)}`;
  const extended = normalized.extended === undefined ? undefined : spanOf(normalized.extended);
  const wraps = extended !== undefined
    && extended.start <= regular.start
    && extended.end >= regular.end;
  const sessionExtended = wraps
    ? `${stampOf(extended.start)}-${stampOf(extended.end)}`
    : session;
  return { session, sessionExtended };
}
