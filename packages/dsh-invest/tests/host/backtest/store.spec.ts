// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 回测运行索引：文件是权威，索引表可重建。
 *
 * @module tests/host/backtest/store
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createBacktestStore } from '../../../src/host/backtest/store.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-backtest-store-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const METRICS = {
  finalEquity: 112000,
  totalReturnPct: 12,
  maxDrawdownPct: 3,
  sharpe: 2,
  sortino: 3,
  trades: 4,
};

describe('backtest store', () => {
  test('旧运行目录在首次读取时补进索引', async () => {
    const runsDir = join(root, 'backtest');
    const directory = join(runsDir, 'run-1');
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'result.json'), JSON.stringify({
      name: 'run-1',
      mode: 'strategy',
      scriptHash: 'hash-1',
      source: { file: 'backtest/run-1/data/60.jsonl', rows: 10, from: 100, to: 200 },
      metrics: METRICS,
    }));
    await writeFile(join(directory, 'spec.json'), JSON.stringify({ source: 'strategy("S")', studyId: 's1', from: 100, to: 200 }));
    await writeFile(join(directory, 'request.json'), JSON.stringify({ chart: 'main', createdAt: 123 }));

    const store = createBacktestStore({ file: join(root, 'backtest.sqlite'), runsDir });
    const rows = store.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'run-1',
      chart: 'main',
      studyId: 's1',
      mode: 'strategy',
      status: 'completed',
      from: 100,
      to: 200,
      createdAt: 123,
    });
    expect(rows[0]!.metrics).toEqual(METRICS);
  });

  test('暂存和提交更新同一行，并按图过滤', async () => {
    const runsDir = join(root, 'backtest');
    const store = createBacktestStore({ file: join(root, 'backtest.sqlite'), runsDir });
    store.record({
      name: 'run-1',
      chart: 'main',
      studyId: 's1',
      mode: 'strategy',
      status: 'staged',
      from: 100,
      to: 200,
      metrics: METRICS,
      scriptHash: 'hash-1',
      resultPath: join(runsDir, 'run-1', 'result.json'),
      reportAppended: false,
      createdAt: 10,
    });
    expect(store.list({ chart: 'main' })).toHaveLength(1);
    expect(store.list({ chart: 'other' })).toHaveLength(0);

    store.markReportAppended('run-1', true, 20);
    expect(store.list({ chart: 'main' })[0]).toMatchObject({ reportAppended: true, status: 'committed' });
  });
});
