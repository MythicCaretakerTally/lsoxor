// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 指数成分 / ETF 持仓：URL、Key 头、解析与失败分类。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import type { FmpAuth } from '../src/host/auth.ts';
import { FmpError } from '../src/host/errors.ts';
import {
  FMP_ETF_HOLDINGS_DATASET,
  FMP_INDEX_CONSTITUENTS_DATASET,
  fmpDatasets,
} from '../src/host/datasets.ts';

const auth: FmpAuth = {
  resolve: async () => 'test-key',
  refName: () => 'TEST_KEY',
};

function fakePort(handler: (url: string) => { status?: number; body?: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }>;
} {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { readonly headers?: Readonly<Record<string, string>> }) {
        calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
        const { status = 200, body } = handler(url);
        return { status, body };
      },
    },
  };
}

function providerOf(id: string): DatasetProvider {
  const found = fmpDatasets({ auth }).find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 ${id}`);
  return found;
}

function read(id: string, params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return providerOf(id).read(ctx);
}

describe('fmp:index-constituents', () => {
  it('^GSPC 走 sp500-constituent；Key 只在头里', async () => {
    const fake = fakePort(() => ({
      body: [
        { symbol: 'AAPL', name: 'Apple Inc.' },
        { symbol: 'MSFT', name: 'Microsoft Corp.' },
      ],
    }));
    const payload = await read(FMP_INDEX_CONSTITUENTS_DATASET, { index: '^GSPC' }, fake.port);
    expect(fake.calls[0]?.url).toContain('/sp500-constituent');
    expect(fake.calls[0]?.url).not.toContain('test-key');
    expect(fake.calls[0]?.headers?.['apikey']).toBe('test-key');
    expect(payload).toEqual({
      index: '^GSPC',
      rows: [
        { code: 'AAPL', name: 'Apple Inc.' },
        { code: 'MSFT', name: 'Microsoft Corp.' },
      ],
    });
  });

  it('未知指数是 not-covered；402/404 也是 not-covered', async () => {
    await expect(read(FMP_INDEX_CONSTITUENTS_DATASET, { index: '^NOPE' }, fakePort(() => ({})).port))
      .rejects.toMatchObject({ code: 'not-covered' });
    await expect(read(FMP_INDEX_CONSTITUENTS_DATASET, { index: '^GSPC' }, fakePort(() => ({ status: 402 })).port))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('空数组是合法空表；429 是 rate-limited', async () => {
    expect(await read(FMP_INDEX_CONSTITUENTS_DATASET, { index: '^DJI' }, fakePort(() => ({ body: [] })).port))
      .toEqual({ index: '^DJI', rows: [] });
    await expect(read(FMP_INDEX_CONSTITUENTS_DATASET, { index: '^DJI' }, fakePort(() => ({ status: 429 })).port))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('缺 Key 是 FmpError（upstream-error）', async () => {
    const noKey: FmpAuth = {
      resolve: async () => { throw new FmpError('upstream-error', 'missing'); },
      refName: () => 'K',
    };
    const provider = fmpDatasets({ auth: noKey }).find((one) => one.id === FMP_INDEX_CONSTITUENTS_DATASET)!;
    await expect(provider.read({
      params: { index: '^GSPC' },
      port: fakePort(() => ({ body: [] })).port,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('fmp:etf-holdings', () => {
  it('读 symbol 查询串与权重', async () => {
    const fake = fakePort(() => ({
      body: [
        { asset: 'AAPL', name: 'Apple Inc.', weightPercentage: 7.1 },
        { asset: 'MSFT', name: 'Microsoft Corp.', weightPercentage: 6.2 },
      ],
    }));
    const payload = await read(FMP_ETF_HOLDINGS_DATASET, { ticker: 'spy' }, fake.port);
    expect(fake.calls[0]?.url).toContain('/etf-holdings?symbol=SPY');
    expect(payload).toEqual({
      ticker: 'SPY',
      rows: [
        { code: 'AAPL', name: 'Apple Inc.', weightPercent: 7.1 },
        { code: 'MSFT', name: 'Microsoft Corp.', weightPercent: 6.2 },
      ],
    });
  });
});
