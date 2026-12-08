// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Gamma `/events/keyset` 的全部活跃事件：游标分页 + 轻量投影。
 *
 * 为什么是 keyset：`/events` 的 offset 分页到 2000 附近就被上游拒掉
 * （`offset too large, use /events/keyset`），而且 `/events` 已标 deprecation。
 * 目录要覆盖全部市场，只能沿 `next_cursor` 走到底。
 *
 * 投影只保留「哪些 market 属于同一个事件」+ 每个 market 的原始记录：
 * 事件体本身有 40+ 字段（描述、图片、标签……），照着转发只会把几十 MB 的
 * 响应再放大一遍。
 *
 * @module dsh-invest-provider-polymarket/host/events
 */

import type { EgressPort } from 'dsh-invest';
import { errorOfStatus, PolymarketError } from './errors.ts';
import { eventKeysetUrl } from './urls.ts';

export interface PredictionEvent {
  readonly id: string;
  readonly title: string;
  readonly marketIds: readonly string[];
  readonly markets: readonly Record<string, unknown>[];
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 一条事件记录 → 投影。
 * @param raw - 上游记录。
 * @returns 投影；缺 id/title 或没有 market 时 undefined。
 */
export function parsePredictionEvent(raw: unknown): PredictionEvent | undefined {
  const event = recordOf(raw);
  if (event === undefined) return undefined;
  const id = event['id'];
  const title = event['title'];
  if (typeof id !== 'string' && typeof id !== 'number') return undefined;
  if (typeof title !== 'string' || title.trim() === '') return undefined;
  const markets = (Array.isArray(event['markets']) ? event['markets'] : [])
    .map(recordOf)
    .filter((one): one is Record<string, unknown> => one !== undefined);
  if (markets.length === 0) return undefined;
  const marketIds = markets
    .map((one) => one['id'])
    .filter((value): value is string | number => typeof value === 'string' || typeof value === 'number')
    .map(String);
  return { id: String(id), title: title.trim(), marketIds, markets };
}

/** 一页 keyset 响应。 */
export interface PredictionEventPage {
  readonly events: readonly PredictionEvent[];
  /** 下一页游标；缺席 = 到底了。 */
  readonly next?: string;
}

/**
 * 解析一页 keyset 响应。
 *
 * 形状是 `{events: [...], next_cursor: '...'}`；`next_cursor` 也见过空串与 null，
 * 两者都按「到底了」处理。
 * @param body - 响应正文。
 * @returns 事件与下一页游标。
 */
export function parseEventPage(body: unknown): PredictionEventPage {
  const record = recordOf(body);
  const rows = Array.isArray(record?.['events']) ? record['events'] as readonly unknown[] : [];
  const events = rows
    .map(parsePredictionEvent)
    .filter((one): one is PredictionEvent => one !== undefined);
  const cursor = record?.['next_cursor'];
  const next = typeof cursor === 'string' && cursor !== '' ? cursor : undefined;
  return { events, ...(next === undefined ? {} : { next }) };
}

/** 走全量事件的参数。 */
export interface EventWalkOptions {
  readonly base?: string;
  readonly warn?: (message: string) => void;
  /** 两页之间的间隔（毫秒）；公共端点，别连发。 */
  readonly intervalMs?: number;
}

/** 页间隔缺省值：上游是公共端点，一页 ~2 MB，摊平比抢跑重要。 */
const DEFAULT_INTERVAL_MS = 250;

function sleep(ms: number): Promise<void> {
  // 不 unref:分页之间的等待是这次读取的一部分,进程不该在它上面「没有活干」就退出。
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/** 单页最多重试几次；429/5xx 与网络错误都值得再等一次。 */
const PAGE_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [1_000, 3_000] as const;

/**
 * 读一页；429/5xx/网络错误重试，其余失败直接抛。
 * @param port - 出站面。
 * @param cursor - 游标；undefined 是第一页。
 * @param base - origin。
 * @param warn - 诊断出口。
 * @returns 响应正文。
 */
async function readPage(
  port: EgressPort,
  cursor: string | undefined,
  base: string | undefined,
  warn: ((message: string) => void) | undefined,
): Promise<unknown> {
  let last: unknown;
  for (let attempt = 0; attempt < PAGE_ATTEMPTS; attempt += 1) {
    try {
      const response = await port.fetchJson(eventKeysetUrl(cursor, base));
      if (response.status === 200) return response.body;
      const error = errorOfStatus(response.status, 'gamma /events/keyset');
      // 4xx(429 除外)是参数/形状问题,重试不会有不同结果。
      if (response.status !== 429 && response.status < 500) throw error;
      last = error;
    } catch (thrown) {
      // 这里只会接住上面抛出的 4xx 与网络层错误:前者直接给协调器,后者值得再等。
      if (thrown instanceof PolymarketError) throw thrown;
      last = thrown;
    }
    warn?.(`polymarket /events/keyset 第 ${String(attempt + 1)} 次失败:${last instanceof Error ? last.message : String(last)}`);
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay !== undefined) await sleep(delay);
  }
  throw last instanceof Error ? last : new Error(`gamma /events/keyset 失败:${String(last)}`);
}

/**
 * 逐页走完全部活跃事件。
 *
 * 任何一页在重试之后仍然失败就抛错：调用方据此保留上一代目录。半份目录配上
 * 一次「成功」的提交，看起来像上游真的没有那些市场。
 * @param port - 宿主唯一出站面。
 * @param options - origin、告警与页间隔。
 * @yields 一页事件（每页已经过滤掉形状不符的记录）。
 */
export async function* walkPredictionEvents(
  port: EgressPort,
  options: EventWalkOptions = {},
): AsyncGenerator<readonly PredictionEvent[]> {
  const base = options.base;
  const interval = Math.max(0, options.intervalMs ?? DEFAULT_INTERVAL_MS);
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = parseEventPage(await readPage(port, cursor, base, options.warn));
    if (page.events.length === 0) return;
    yield page.events;
    // 游标不前进（上游回同一个值）就停：继续发只会原地打转。
    if (page.next === undefined || page.next === cursor || seen.has(page.next)) return;
    seen.add(page.next);
    cursor = page.next;
    if (interval > 0) await sleep(interval);
  }
}
