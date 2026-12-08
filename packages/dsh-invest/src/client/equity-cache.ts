// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 更早的权益分页在浏览器里留一份：重开会话或切回账户时先画出来，再去宿主补缺口。
 *
 * 只是加速层：缓存读不到、形状不认或过期时照常从实时窗口开始翻页。历史页面在
 * 会话日志追加后可能和实时窗口之间出现缺口，页面负责用 `before` 补齐，这里
 * 只存「已经拿到的更早的点」。
 *
 * @module dsh-invest/client/equity-cache
 */

import type { EquityPoint } from '../shared/trading/index.ts';

/** 一份缓存下来的更早分页。 */
export interface CachedEquityPages {
  readonly points: readonly EquityPoint[];
  /** 这份缓存之外还有更早的点。 */
  readonly hasOlder: boolean;
  readonly savedAt: number;
}

/** 键里带版本与账户：形状变了就换前缀，不同筛选不互相冒充。 */
const KEY_PREFIX = 'dsh-invest:equity-pages:v1:';
const TTL_MS = 24 * 60 * 60 * 1000;
/** 分页总量远小于这个数（宿主整条序列最多 2000 个点）；留余量防止旧数据失控。 */
const MAX_POINTS = 4_000;

function keyOf(workspace: string | undefined, sessionId: string, account: string | undefined): string {
  // JSON 避免 workspace / sessionId 里的分隔符撞键。
  return `${KEY_PREFIX}${JSON.stringify([workspace ?? '', sessionId, account ?? ''])}`;
}

function storageOf(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage | null }).localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * 读缓存。
 * @param workspace - 当前工作区绝对路径。
 * @param sessionId - 执行会话 id。
 * @param account - 账户筛选；省略 = 全部账户。
 * @returns 未过期且形状正确的一页；否则 undefined。
 */
export function readEquityCache(
  workspace: string | undefined,
  sessionId: string,
  account: string | undefined,
): CachedEquityPages | undefined {
  const storage = storageOf();
  if (storage === null) return undefined;
  let raw: string | null;
  try {
    raw = storage.getItem(keyOf(workspace, sessionId, account));
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const cached = cachedOf(parsed);
  if (cached === undefined) return undefined;
  return Date.now() - cached.savedAt > TTL_MS ? undefined : cached;
}

/**
 * 写缓存。写不进去（配额/禁用）只丢这一次加速。
 * @param workspace - 当前工作区绝对路径。
 * @param sessionId - 执行会话 id。
 * @param account - 账户筛选；省略 = 全部账户。
 * @param points - 已拿到的更早的点，升序。
 * @param hasOlder - 这些点之外是否还有更早的点。
 */
export function writeEquityCache(
  workspace: string | undefined,
  sessionId: string,
  account: string | undefined,
  points: readonly EquityPoint[],
  hasOlder: boolean,
): void {
  const storage = storageOf();
  if (storage === null) return;
  const kept = points.length > MAX_POINTS ? points.slice(-MAX_POINTS) : points;
  const frame: CachedEquityPages = {
    points: kept,
    // 截掉最老的一段之后必须重新说「还有更早的」，否则页面会以为已经到底。
    hasOlder: hasOlder || kept.length < points.length,
    savedAt: Date.now(),
  };
  try {
    storage.setItem(keyOf(workspace, sessionId, account), JSON.stringify(frame));
  } catch {
    /* 缓存是加速层，不是正确性的一部分 */
  }
}

/** 清掉一条缓存；测试与手动失效用。 */
export function clearEquityCache(
  workspace: string | undefined,
  sessionId: string,
  account: string | undefined,
): void {
  const storage = storageOf();
  if (storage === null) return;
  try {
    storage.removeItem(keyOf(workspace, sessionId, account));
  } catch {
    /* 读不到存储就没有可清的 */
  }
}

/** 只收展示会用到的字段；坏一条整份作废，不画半份曲线。 */
function cachedOf(value: unknown): CachedEquityPages | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const savedAt = record['savedAt'];
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return undefined;
  const hasOlder = record['hasOlder'];
  if (typeof hasOlder !== 'boolean') return undefined;
  const points = record['points'];
  if (!Array.isArray(points)) return undefined;
  const rows: EquityPoint[] = [];
  for (const entry of points) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const row = entry as Record<string, unknown>;
    const at = row['at'];
    const equity = row['equity'];
    const cash = row['cash'];
    const positionsValue = row['positionsValue'];
    if (typeof at !== 'number' || !Number.isFinite(at)) return undefined;
    if (typeof equity !== 'number' || !Number.isFinite(equity)) return undefined;
    if (typeof cash !== 'number' || !Number.isFinite(cash)) return undefined;
    if (typeof positionsValue !== 'number' || !Number.isFinite(positionsValue)) return undefined;
    rows.push({ at, equity, cash, positionsValue });
  }
  return { points: rows, hasOlder, savedAt };
}
