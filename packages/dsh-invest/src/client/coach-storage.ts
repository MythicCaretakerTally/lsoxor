/**
 * 「这一页的教学卡看过没有」的浏览器落盘。
 *
 * 与 `onboarding.json` 分工不同：那份文件回答「整个引导有没有走过」（全局、跨浏览器、
 * 权威）；这里回答「这个用户在这个浏览器里看过哪张卡」。教学卡是**提示**，丢了只是
 * 再看一遍，所以放 localStorage，键里带 `v1`。
 *
 * 读坏值/存储被拒一律当「没看过」——最坏结果是多提示一次，绝不因为一张卡把面板卡住。
 *
 * @module dsh-invest/client/coach-storage
 */

/** localStorage 键。 */
export const COACH_STORAGE_KEY = 'dsh-invest:coach:v1';

/** 已读的教学卡 id 与最后一次活跃时刻。 */
export interface CoachState {
  readonly version: 1;
  readonly seen: Record<string, boolean>;
  readonly lastActiveAt?: number;
}

const EMPTY: CoachState = { version: 1, seen: {} };

/** 读整份状态；坏值回空表。 */
export function readCoachState(): CoachState {
  try {
    const raw = globalThis.localStorage?.getItem(COACH_STORAGE_KEY);
    if (raw === null || raw === undefined || raw === '') return EMPTY;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return EMPTY;
    const record = parsed as Record<string, unknown>;
    const seenRaw = record['seen'];
    const seen: Record<string, boolean> = {};
    if (typeof seenRaw === 'object' && seenRaw !== null && !Array.isArray(seenRaw)) {
      for (const [key, value] of Object.entries(seenRaw)) if (value === true) seen[key] = true;
    }
    const lastActiveAt = typeof record['lastActiveAt'] === 'number' ? record['lastActiveAt'] : undefined;
    return {
      version: 1,
      seen,
      ...(lastActiveAt === undefined ? {} : { lastActiveAt }),
    };
  } catch {
    return EMPTY;
  }
}

/**
 * 某张卡看过没有。
 * @param id - 稳定卡片 id（例如 `receipt` / `watchlist.empty`）。
 * @returns 是否已读。
 */
export function coachSeen(id: string): boolean {
  return readCoachState().seen[id] === true;
}

/**
 * 标记一张卡已读。
 * @param id - 卡片 id。
 * @param now - 时钟（测试注入）。
 */
export function markCoachSeen(id: string, now: number = Date.now()): void {
  const state = readCoachState();
  const next: CoachState = {
    version: 1,
    seen: { ...state.seen, [id]: true },
    lastActiveAt: now,
  };
  try {
    globalThis.localStorage?.setItem(COACH_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 写不进去只影响「下次还提不提示」。
  }
}

/**
 * 记一次活跃时刻；回访提示用它判断「隔了多久」。
 * @param now - 时钟（测试注入）。
 */
export function touchCoachActive(now: number = Date.now()): void {
  const state = readCoachState();
  const next: CoachState = { version: 1, seen: state.seen, lastActiveAt: now };
  try {
    globalThis.localStorage?.setItem(COACH_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 同上。
  }
}
