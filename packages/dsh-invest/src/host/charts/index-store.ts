// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `.dsh/invest/charts/index.json`：每个 **agent session** 开着哪些 tab、当前是哪一个。
 *
 * 与 `chart.json` 刻意不同的三条纪律，理由是同一条：**它是可重建的投影**。
 *  · 坏了当没有（读失败/版本不认识 → undefined），而不是当损坏去抢救；
 *  · 不建 `.bak`（可重建的数据不值得两条备份纪律）；
 *  · 不设 CAS（冲突最坏是「关掉的 tab 又出现了」，不值得为此制造第二种提交失败）。
 *
 * 文件里按 agent session 分桶：
 *
 * ```json
 * { "schemaVersion": 2, "sessions": { "": { "open": [], "active": null } } }
 * ```
 *
 * 空串桶是无会话时的兜底；旧版 `{ schemaVersion: 1, open, active }` 读进来就是
 * 这个兜底桶。**有会话 id 的读取只看自己的桶**，不继承兜底 —— 否则换 agent session
 * 后会把上一个会话的 tablist 带过去。图库本身（`charts/<slug>/chart.json`）仍是
 * 工作区级：换会话看到的是同一批图，只是各会话自己的 tab 集合不同。
 *
 * 写入仍是「临时文件 → fsync → rename」：半份 JSON 会让下次启动读到一个假的
 * 「一张图都没开」，而修复它要用户重新点一遍。多个会话写同一个文件时按文件串行，
 * 否则读-改-写会丢掉另一个会话刚写的桶。
 *
 * @module dsh-invest/host/charts/index-store
 */

import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isValidSlug } from './slug.ts';
import type { ChartIndex } from '../../shared/charts.ts';

export type { ChartIndex } from '../../shared/charts.ts';

/** 空索引：一张图都没打开。 */
export const EMPTY_INDEX: ChartIndex = { schemaVersion: 1, open: [], active: null };

/** 一个 agent session 的 tablist。 */
export interface ChartSessionBucket {
  readonly open: string[];
  readonly active: string | null;
}

/** `index.json` 的文件形状：按 agent session 分桶。 */
export interface ChartIndexFile {
  readonly schemaVersion: 2;
  readonly sessions: Readonly<Record<string, ChartSessionBucket>>;
}

/** 空文件：没有任何会话的桶。 */
export const EMPTY_INDEX_FILE: ChartIndexFile = { schemaVersion: 2, sessions: {} };

/** 只有普通对象才算对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** agent session → 桶键；空值统一落到兜底桶。 */
export function indexSessionKey(sessionId: string | undefined): string {
  return sessionId === undefined || sessionId.trim() === '' ? '' : sessionId;
}

/**
 * 校验一份不可信的单会话索引。
 * @param raw - 任何 JSON 值。
 * @returns 合法时返回归一化后的索引；不合法返回 undefined（调用方当「没有索引」）。
 */
function parseBucket(raw: unknown): ChartSessionBucket | undefined {
  if (!isRecord(raw)) return undefined;
  if (!Array.isArray(raw.open)) return undefined;
  const open: string[] = [];
  for (const entry of raw.open) {
    // 索引来自磁盘，可能是手改过的；非法 slug 一律丢掉，别让它进列表。
    if (typeof entry !== 'string' || !isValidSlug(entry)) continue;
    if (!open.includes(entry)) open.push(entry);
  }
  const active = typeof raw.active === 'string' && open.includes(raw.active) ? raw.active : null;
  return { open, active };
}

/**
 * 校验一份不可信的索引（旧版单会话形状）。
 * @param raw - 任何 JSON 值。
 * @returns 合法时返回归一化后的索引；不合法返回 undefined。
 */
export function parseIndex(raw: unknown): ChartIndex | undefined {
  if (!isRecord(raw) || raw.schemaVersion !== 1) return undefined;
  const bucket = parseBucket(raw);
  return bucket === undefined
    ? undefined
    : { schemaVersion: 1, open: [...bucket.open], active: bucket.active };
}

/**
 * 校验一份不可信的 `index.json`。
 *
 * 旧版 `schemaVersion: 1` 被读成无会话的兜底桶：那正是升级前那份全局 tablist 的
 * 位置，有会话 id 的读取不会去读它。
 * @param raw - 任何 JSON 值。
 * @returns 合法时返回分桶后的文件；不合法返回 undefined。
 */
export function parseIndexFile(raw: unknown): ChartIndexFile | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.schemaVersion === 1) {
    const legacy = parseIndex(raw);
    if (legacy === undefined) return undefined;
    return {
      schemaVersion: 2,
      sessions: Object.fromEntries([[indexSessionKey(undefined), { open: legacy.open, active: legacy.active }]]),
    };
  }
  if (raw.schemaVersion !== 2 || !isRecord(raw.sessions)) return undefined;
  const sessions: Array<[string, ChartSessionBucket]> = [];
  for (const [sessionId, value] of Object.entries(raw.sessions)) {
    const bucket = parseBucket(value);
    // 一个坏桶只丢那一个会话；别的会话的 tablist 不该跟着整份文件失效。
    if (bucket !== undefined) sessions.push([indexSessionKey(sessionId), bucket]);
  }
  return { schemaVersion: 2, sessions: Object.fromEntries(sessions) };
}

/**
 * 读 `index.json` 的分桶文件。
 * @param file - `index.json` 的完整路径。
 * @returns 文件内容；不存在/读不了/内容不认一律 undefined。
 */
export async function readIndexFile(file: string): Promise<ChartIndexFile | undefined> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
  try {
    return parseIndexFile(JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
}

/**
 * 读某个 agent session 的 tablist。
 * @param file - `index.json` 的完整路径。
 * @param sessionId - agent session id；缺席读兜底桶。
 * @returns 该会话的索引；没有记录时 undefined（调用方回落到默认 tablist）。
 */
export async function readIndex(file: string, sessionId?: string): Promise<ChartIndex | undefined> {
  const parsed = await readIndexFile(file);
  const key = indexSessionKey(sessionId);
  // 用 hasOwn 而不是直接取：会话键是外部字符串，`__proto__` 之类不该读到原型。
  if (parsed === undefined || !Object.hasOwn(parsed.sessions, key)) return undefined;
  const bucket = parsed.sessions[key]!;
  return { schemaVersion: 1, open: [...bucket.open], active: bucket.active };
}

/** 原子写文件（临时文件 → fsync → rename）。 */
async function writeIndexFileAtomic(file: string, index: ChartIndexFile): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(`${JSON.stringify(index, null, 2)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/**
 * 同一文件的写操作串行：读-改-写不能交叉，否则两个 agent session 同时切 tab 时
 * 后一个写入会把前一个刚写的桶覆盖回旧值。
 */
const writeQueues = new Map<string, Promise<void>>();

/**
 * 读-改-写 `index.json`（按文件串行）。
 *
 * 更新函数在队列里、基于**最新**文件内容求值；它返回新的文件内容。文件不存在时
 * 从空文件开始。
 * @param file - `index.json` 的完整路径。
 * @param update - 基于当前内容算下一份内容。
 * @returns 写入完成。
 */
export async function updateIndexFile(
  file: string,
  update: (current: ChartIndexFile) => ChartIndexFile,
): Promise<void> {
  const previous = writeQueues.get(file) ?? Promise.resolve();
  const next = previous.catch(() => { /* 上一次失败不该卡住下一次 */ }).then(async () => {
    const current = (await readIndexFile(file)) ?? EMPTY_INDEX_FILE;
    await writeIndexFileAtomic(file, update(current));
  });
  writeQueues.set(file, next);
  const settle = (): void => {
    if (writeQueues.get(file) === next) writeQueues.delete(file);
  };
  next.then(settle, settle);
  return next;
}

/**
 * 写某个 agent session 的 tablist（不会动别的会话的桶）。
 * @param file - `index.json` 的完整路径。
 * @param index - 该会话的 tablist。
 * @param sessionId - agent session id；缺席写兜底桶。
 */
export async function writeIndex(file: string, index: ChartIndex, sessionId?: string): Promise<void> {
  await updateIndexFile(file, (current) => ({
    schemaVersion: 2,
    sessions: {
      ...current.sessions,
      [indexSessionKey(sessionId)]: { open: [...index.open], active: index.active },
    },
  }));
}
