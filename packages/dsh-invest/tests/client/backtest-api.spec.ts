// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 图表页回测的 HTTP 客户端。
 *
 * 只钉请求形状与响应投影:路径、请求体、失败码带回去,净值与成交只留有限数。
 *
 * @module tests/client/backtest-api
 */

import { describe, expect, test, vi } from 'vitest';
import { createBacktestApi } from '../../src/client/backtest-api.ts';

/** 一次响应。 */
function response(status: number, body: unknown): { ok: boolean; status: number; json(): Promise<unknown> } {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('createBacktestApi', () => {
  test('运行:POST 到图的回测路径,带 study 与区间', async () => {
    const fetchImpl = vi.fn(async () => response(200, {
      name: 'main-20261212-000000',
      mode: 'strategy',
      metrics: { finalEquity: 101_000, totalReturnPct: 1 },
      scriptHash: 'hash',
      resultPath: '/tmp/result.json',
      reportAppended: true,
      chart: 'main',
    }));
    const api = createBacktestApi({ fetchImpl });
    const run = await api.run({ slug: 'main', study: 's1', from: 100, to: 200 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [path, init] = fetchImpl.mock.calls[0] as unknown as [string, { method: string; body: string; headers: Record<string, string> }];
    expect(path).toBe('/dsh-invest/charts/main/backtests');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ study: 's1', from: 100, to: 200 });
    expect(init.headers['content-type']).toBe('application/json');
    expect(run.mode).toBe('strategy');
    expect(run.metrics['finalEquity']).toBe(101_000);
    expect(run.chart).toBe('main');
  });

  test('明细:GET 运行路径,只保留有限数与带符号成交', async () => {
    const fetchImpl = vi.fn(async () => response(200, {
      name: 'run-1',
      mode: 'strategy',
      initialCash: 100_000,
      scriptHash: 'hash',
      metrics: { finalEquity: 101_000, broken: 'nope' },
      equity: [{ time: 1, value: 100 }, { time: 2, value: Number.NaN }, { time: 3 }],
      trades: [
        { entryTime: 1, entryPrice: 100, exitTime: 2, exitPrice: 101, qty: -1, pnl: -1 },
        { entryTime: 3, entryPrice: 100 },
      ],
    }));
    const api = createBacktestApi({ fetchImpl });
    const detail = await api.read('main', 'run-1');
    const [path, init] = fetchImpl.mock.calls[0] as unknown as [string, { method?: string }];
    expect(path).toBe('/dsh-invest/charts/main/backtests/run-1');
    expect(init.method).toBeUndefined();
    expect(detail.metrics).toEqual({ finalEquity: 101_000 });
    expect(detail.equity).toEqual([{ time: 1, value: 100 }]);
    expect(detail.trades).toEqual([{ entryTime: 1, entryPrice: 100, exitTime: 2, exitPrice: 101, qty: -1, pnl: -1 }]);
  });

  test('失败响应把 code 带回去', async () => {
    const fetchImpl = vi.fn(async () => response(400, { code: 'bad-args', message: '区间为空' }));
    const api = createBacktestApi({ fetchImpl });
    const error = await api.run({ slug: 'main', study: 's1' }).then(
      () => { throw new Error('预期失败,但成功了'); },
      (caught: unknown) => caught as Error & { code?: string },
    );
    expect(error.message).toBe('区间为空');
    expect(error.code).toBe('bad-args');
  });

  test('只读页面拒绝运行请求', async () => {
    const fetchImpl = vi.fn();
    const api = createBacktestApi({ fetchImpl, isReadonly: () => true });
    await expect(api.run({ slug: 'main', study: 's1' })).rejects.toThrow('写请求不再提交');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});


  test('暂存:请求带 stage/source/inputs,响应保留 studyId 与 warnings', async () => {
    const fetchImpl = vi.fn(async () => response(200, {
      name: 'run-1',
      staged: true,
      studyId: 's1',
      mode: 'strategy',
      metrics: { finalEquity: 101_000 },
      scriptHash: 'hash',
      resultPath: '/tmp/result.json',
      warnings: [{ message: '未来引用', line: 3 }],
    }));
    const api = createBacktestApi({ fetchImpl });
    const run = await api.run({
      slug: 'main',
      study: 's1',
      stage: true,
      source: 'strategy("S")',
      inputs: { Len: 5 },
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, { body: string }];
    expect(JSON.parse(init.body)).toEqual({
      study: 's1',
      stage: true,
      source: 'strategy("S")',
      inputs: { Len: 5 },
    });
    expect(run.staged).toBe(true);
    expect(run.studyId).toBe('s1');
    expect(run.warnings).toEqual([{ message: '未来引用', line: 3 }]);
  });

  test('commit:POST 运行 commit 路径,带 studyId', async () => {
    const fetchImpl = vi.fn(async () => response(200, {
      report: { id: 'r_run-1' },
      reportAppended: true,
      chart: 'main',
    }));
    const api = createBacktestApi({ fetchImpl });
    const result = await api.commit('main', 'run-1', 's1');
    const [path, init] = fetchImpl.mock.calls[0] as unknown as [string, { method: string; body: string }];
    expect(path).toBe('/dsh-invest/charts/main/backtests/run-1/commit');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ studyId: 's1' });
    expect(result.reportAppended).toBe(true);
    expect(result.chart).toBe('main');
  });
