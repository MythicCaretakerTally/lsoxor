// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 压实扫描：启动补压 + 定时扫描。
 *
 * 遍历湖里所有序列目录，对非空 tail 按阈值压实、再合并过碎的 part。单序列失败只
 * `warn`，不打断其它序列——一个坏文件不该让整个湖停止压实。
 *
 * @module dsh-invest/host/lake/sweep
 */

import { compactSeries, mergeParts, thresholdReached, type CompactIO } from './compact.ts';
import { coverageOf } from './coverage.ts';
import { stat } from 'node:fs/promises';
import { listParts, listSeriesDirs, seriesDir, seriesIdOf, tailPath } from './paths.ts';
import { tailFacts } from './tail.ts';
import type { LakeCache } from './types.ts';

/** 扫描依赖。 */
export interface SweepDeps {
  readonly root: string;
  readonly cache: LakeCache;
  readonly now?: () => number;
  readonly warn: (message: string) => void;
  /** 启动补压：忽略阈值。 */
  readonly force?: boolean;
  readonly io?: CompactIO;
  /** 测试注入。 */
  readonly compact?: typeof compactSeries;
}

/** 扫一遍。 */
const running = new Set<string>();

/** 扫一遍的结果；`busy` 表示同一湖根已有一轮在跑，本次什么都没做。 */
export interface SweepResult {
  readonly compacted: number;
  readonly merged: number;
  /** 已有扫描在跑：调用方不能把 `{0,0}` 当成功。 */
  readonly busy: boolean;
}

export async function sweepCompaction(deps: SweepDeps): Promise<SweepResult> {
  if (running.has(deps.root)) return { compacted: 0, merged: 0, busy: true };
  running.add(deps.root);
  try {
    return { ...(await sweepOnce(deps)), busy: false };
  } finally {
    running.delete(deps.root);
  }
}

async function sweepOnce(deps: SweepDeps): Promise<{ compacted: number; merged: number }> {
  const now = deps.now ?? Date.now;
  const compact = deps.compact ?? compactSeries;
  let compacted = 0;
  let merged = 0;
  for await (const key of listSeriesDirs(deps.root)) {
    try {
      const tail = tailPath(deps.root, key);
      const info = await stat(tail).catch(() => undefined);
      if (info === undefined || info.size === 0) continue;
      const state = deps.cache.seriesState(seriesIdOf(key));
      // 水位与文件一致时不再解析整份 tail（只判阈值）。
      const facts = state !== undefined && state.tailBytes === info.size && state.tailMtime === info.mtimeMs
        ? { rows: state.tailRows, bytes: info.size, first: state.firstTs, last: state.lastTs, mtimeMs: info.mtimeMs }
        : await tailFacts(tail);
      if (facts === undefined || facts.rows === 0) continue;
      const lastCompactedAt = state?.lastCompactedAt ?? 0;
      if (!deps.force && !thresholdReached({ rows: facts.rows, bytes: facts.bytes }, lastCompactedAt, now())) continue;

      const part = await compact({ root: deps.root, now, cache: deps.cache, ...(deps.io === undefined ? {} : { io: deps.io }) }, key);
      if (part === null) continue;
      compacted += 1;
      const coverage = await coverageOf(deps.root, key);
      const afterTail = await tailFacts(tailPath(deps.root, key));
      if (coverage !== undefined) {
        deps.cache.setFacts(seriesIdOf(key), {
          firstTs: coverage.firstTs,
          lastTs: coverage.lastTs,
          parts: coverage.parts,
          tailRows: coverage.tailRows,
          tailBytes: afterTail?.bytes ?? 0,
          tailMtime: afterTail?.mtimeMs ?? 0,
        }, key);
      }
      deps.cache.markCompacted(seriesIdOf(key), now());

      const countBefore = (await listParts(seriesDir(deps.root, key))).length;
      const parts = await mergeParts({ root: deps.root, now, cache: deps.cache, ...(deps.io === undefined ? {} : { io: deps.io }) }, key);
      if (parts.length < countBefore) {
        merged += 1;
        const mergedCoverage = await coverageOf(deps.root, key);
        if (mergedCoverage !== undefined) {
          deps.cache.setFacts(seriesIdOf(key), {
            firstTs: mergedCoverage.firstTs,
            lastTs: mergedCoverage.lastTs,
            parts: mergedCoverage.parts,
            tailRows: mergedCoverage.tailRows,
            tailBytes: afterTail?.bytes ?? 0,
            tailMtime: afterTail?.mtimeMs ?? 0,
          }, key);
        }
      }
      await new Promise((resolve) => { setImmediate(resolve); });
    } catch (error) {
      deps.warn(`[lake] 压实失败 ${seriesIdOf(key)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { compacted, merged };
}
