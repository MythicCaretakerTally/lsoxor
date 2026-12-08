import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  appendAttempt,
  appendRetry,
  attemptStats,
  blockedWindows,
  groupAttemptsBySeries,
  pruneAttempts,
  readAttempts,
} from '../../../src/host/lake/attempts.ts';
import { createIntent } from '../../../src/host/lake/intents.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const roots: string[] = [];

async function freshRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lake-prune-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function currentIntent(root: string): Promise<string> {
  const created = await createIntent(root, {
    venue: 'binance',
    marketType: 'usdm',
    target: { kind: 'range', from: 0, to: 100 },
    selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true },
    kinds: ['trade'],
    tfs: ['1d'],
  }, 0);
  return created.intent.id;
}

describe('attempts 保留策略', () => {
  it('按年龄 + 孤儿 + 上限清理，保留当前 Intent 的近期事实', async () => {
    const root = await freshRoot();
    const now = 100 * DAY;
    const live = await currentIntent(root);
    // 当前 Intent：一条超龄、一条近期。
    await appendAttempt(root, { intentId: live, seriesId: 's1', from: 0, to: 1, at: now - 40 * DAY, outcome: 'bars' });
    await appendAttempt(root, { intentId: live, seriesId: 's1', from: 0, to: 1, at: now - HOUR, outcome: 'bars' });
    // 已删除 Intent：一条超龄（超孤儿宽限）、一条近期。
    await appendAttempt(root, { intentId: 'in_gone', seriesId: 's2', from: 0, to: 1, at: now - 2 * DAY, outcome: 'bars' });
    await appendAttempt(root, { intentId: 'in_gone', seriesId: 's2', from: 0, to: 1, at: now - HOUR, outcome: 'bars' });
    await appendRetry(root, 'in_gone', now - HOUR);

    const result = await pruneAttempts(root, {
      now,
      retentionMs: 30 * DAY,
      orphanGraceMs: 24 * HOUR,
      keepRecent: 1000,
      compact: false,
    });
    expect(result.removed).toBe(2);
    const left = await readAttempts(root);
    expect(left.map((event) => event.intentId)).toEqual([live, 'in_gone', 'in_gone']);
    expect(left.every((event) => event.at >= now - HOUR)).toBe(true);
    expect(attemptStats(root).count).toBe(3);
  });

  it('总量上限只保留最新的 N 条', async () => {
    const root = await freshRoot();
    const live = await currentIntent(root);
    for (let index = 0; index < 5; index += 1) {
      await appendAttempt(root, {
        intentId: live, seriesId: 's1', from: index, to: index, at: index, outcome: 'bars',
      });
    }
    await pruneAttempts(root, { now: 100, retentionMs: 10_000, orphanGraceMs: 10_000, keepRecent: 2, compact: false });
    const left = await readAttempts(root);
    expect(left).toHaveLength(2);
    expect(left.map((event) => event.at)).toEqual([3, 4]);
  });

  it('按 seriesId 分桶，blockedWindows 只扫自己的事件', () => {
    const events = [
      { type: 'attempt' as const, intentId: 'a', seriesId: 's1', from: 0, to: 1, at: 1, outcome: 'error' as const },
      { type: 'attempt' as const, intentId: 'a', seriesId: 's2', from: 0, to: 1, at: 2, outcome: 'bars' as const },
      { type: 'retry' as const, intentId: 'a', at: 3 },
    ];
    const grouped = groupAttemptsBySeries(events);
    expect([...grouped.keys()].sort()).toEqual(['s1', 's2']);
    expect(grouped.get('s1')).toHaveLength(1);
    expect(blockedWindows(grouped.get('s1') ?? [], 's1', 0)).toHaveLength(1);
  });
});
