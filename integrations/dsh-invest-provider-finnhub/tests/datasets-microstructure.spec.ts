// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { microstructureDatasets } from '../src/host/datasets/microstructure.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = () => createDatasets(microstructureDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('微观结构与技术指标 dataset', () => {
  it('7 个 id', () => {
    expect(microstructureDatasets()).toHaveLength(7);
    expect(microstructureDatasets().map((one) => one.id)).toEqual([
      'finnhub:bid-ask',
      'finnhub:ticks',
      'finnhub:bbo',
      'finnhub:patterns',
      'finnhub:support-resistance',
      'finnhub:technical-indicators',
      'finnhub:indicator-series',
    ]);
  });

  it('逐笔要求日期，limit 上限 5000', async () => {
    const fake = portOf(() => ({ status: 200, body: { data: [] } }));
    await byId('finnhub:ticks').read(ctxOf({ ticker: 'AAPL', date: '2026-12-01', limit: 5000 }, fake.port));
    expect(fake.calls[0]!.url).toContain('/stock/tick?');
    expect(fake.calls[0]!.url).toContain('limit=5000');
    const bad = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:bbo').read(ctxOf({ ticker: 'AAPL' }, bad.port))).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('逐笔大载荷按字节裁剪', async () => {
    const fake = portOf(() => ({ status: 200, body: { data: Array.from({ length: 300 }, () => ({ blob: 'x'.repeat(5_000) })) } }));
    const payload = await byId('finnhub:ticks').read(ctxOf({ ticker: 'AAPL', date: '2026-12-01' }, fake.port));
    expect(JSON.stringify(payload).length).toBeLessThan(520_000);
  });

  it('指标序列把日期换成 epoch 秒', async () => {
    const fake = portOf(() => ({ status: 200, body: { c: [1], t: [2] } }));
    await byId('finnhub:indicator-series').read(
      ctxOf({ ticker: 'AAPL', resolution: '60', from: '2026-01-01', to: '2026-01-02', indicator: 'rsi' }, fake.port),
    );
    expect(fake.calls[0]!.url).toContain('from=1767225600');
    expect(fake.calls[0]!.url).toContain('indicator=rsi');
  });

  it('扫描端点要求 resolution', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:patterns').read(ctxOf({ ticker: 'AAPL' }, fake.port))).rejects.toMatchObject({ code: 'bad-args' });
  });
});
