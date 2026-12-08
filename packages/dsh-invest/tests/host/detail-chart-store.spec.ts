// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情图表状态库：按 venue:ticker 读写 VelaWorkspace state。
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDetailChartStore } from '../../src/host/detail-chart-store.ts';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function storeOf(): Promise<ReturnType<typeof createDetailChartStore>> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-detail-chart-'));
  dirs.push(dir);
  return createDetailChartStore({ file: join(dir, '.dsh', 'invest', 'detail-chart.sqlite') });
}

describe('详情图表状态库', () => {
  it('按 venue:ticker 读写,并覆盖旧状态', async () => {
    const store = await storeOf();
    expect(store.read('binance:BTCUSDT')).toBeUndefined();
    const first = store.write('binance:BTCUSDT', { charts: [{ timeframe: '60' }] });
    expect(first.updatedAt).toBeGreaterThan(0);
    expect(store.read('binance:BTCUSDT')?.state).toEqual({ charts: [{ timeframe: '60' }] });
    const second = store.write('binance:BTCUSDT', { charts: [{ timeframe: 'D' }] });
    expect(second.state).toEqual({ charts: [{ timeframe: 'D' }] });
    expect(store.read('binance:BTCUSDT')?.state).toEqual({ charts: [{ timeframe: 'D' }] });
    expect(store.read('binance:ETHUSDT')).toBeUndefined();
  });

  it('拒绝不合法的 instrument 和超大状态', async () => {
    const store = await storeOf();
    expect(() => store.write('BTCUSDT', {})).toThrow(/venue:ticker/);
    expect(() => store.write('binance:BTCUSDT', { text: 'x'.repeat(2_000_001) })).toThrow(/2,000,000/);
  });
});
