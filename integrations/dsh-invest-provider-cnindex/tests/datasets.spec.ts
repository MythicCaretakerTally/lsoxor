// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 中证/国证官方文件的解析契约：xls/xlsx 都走字节，权重合并、日期、失败分类。
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { cnindexDatasetProviders } from '../src/host/datasets.ts';
import {
  CNI_CONSTITUENTS_DATASET,
  CSI_CONSTITUENTS_DATASET,
  INDEX_VALUATION_DATASET,
} from '../src/shared/datasets.ts';

/** 读 fixture。 */
function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
}

/** 一个按 URL 返回 fixture 的字节端口。 */
function fakePort(handler: (url: string) => { status?: number; bytes?: Uint8Array }): {
  port: EgressPort;
  urls: string[];
} {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        const { status = 200, bytes } = handler(url);
        return { status, body: undefined, ...(bytes === undefined ? {} : { bytes }) };
      },
    },
  };
}

/** 读一个 provider。 */
function read(provider: DatasetProvider, params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider.read(ctx);
}

/** 按 id 取 provider。 */
function providerOf(id: string): DatasetProvider {
  const found = cnindexDatasetProviders().find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 dataset ${id}`);
  return found;
}

describe('声明', () => {
  it('三个只读 dataset，快照节奏 1h/6h', () => {
    const all = cnindexDatasetProviders();
    expect(all.map((one) => one.id)).toEqual([
      CSI_CONSTITUENTS_DATASET, CNI_CONSTITUENTS_DATASET, INDEX_VALUATION_DATASET,
    ]);
    for (const provider of all) {
      expect(provider.minIntervalMs).toBe(3_600_000);
      expect(provider.cacheTtlMs).toBe(21_600_000);
      expect(provider.subscribe).toBeUndefined();
      expect(provider.title.zh.length).toBeGreaterThan(0);
    }
  });
});

describe('中证成分', () => {
  it('cons + closeweight 合并权重，日期取文件日期', async () => {
    const fake = fakePort((url) => ({
      bytes: url.includes('closeweight') ? fixture('csi-weight.xls') : fixture('csi-cons.xls'),
    }));
    const payload = await read(providerOf(CSI_CONSTITUENTS_DATASET), { index: '000300' }, fake.port) as {
      index: string;
      asOf: string;
      source: string;
      rows: Array<{ code: string; name: string; exchange?: string; weightPercent?: number }>;
    };
    expect(fake.urls.some((url) => url.endsWith('000300cons.xls'))).toBe(true);
    expect(fake.urls.some((url) => url.endsWith('000300closeweight.xls'))).toBe(true);
    expect(payload).toMatchObject({ index: '000300', asOf: '2026-11-19', source: 'csi' });
    expect(payload.rows).toEqual([
      { code: '600519', name: '贵州茅台', exchange: '上海证券交易所', weightPercent: 0.5 },
      { code: '000001', name: '平安银行', exchange: '深圳证券交易所', weightPercent: 0.3 },
      { code: '300750', name: '宁德时代', exchange: '深圳证券交易所', weightPercent: 0.2 },
    ]);
  });

  it('权重文件 404 时仍返回名单（权重缺席）', async () => {
    const fake = fakePort((url) => (url.includes('closeweight')
      ? { status: 404 }
      : { bytes: fixture('csi-cons.xls') }));
    const payload = await read(providerOf(CSI_CONSTITUENTS_DATASET), { index: '000300' }, fake.port) as {
      rows: Array<{ weightPercent?: number }>;
    };
    expect(payload.rows).toHaveLength(3);
    expect(payload.rows.every((row) => row.weightPercent === undefined)).toBe(true);
  });

  it('404 是 not-covered；结构坏是 upstream-error；坏参数是 bad-args', async () => {
    await expect(read(
      providerOf(CSI_CONSTITUENTS_DATASET),
      { index: '000300' },
      fakePort(() => ({ status: 404 })).port,
    )).rejects.toMatchObject({ code: 'not-covered' });

    await expect(read(
      providerOf(CSI_CONSTITUENTS_DATASET),
      { index: '000300' },
      fakePort(() => ({ bytes: new TextEncoder().encode('not excel') })).port,
    )).rejects.toMatchObject({ code: 'upstream-error' });

    await expect(read(
      providerOf(CSI_CONSTITUENTS_DATASET),
      { index: 'abc' },
      fakePort(() => ({})).port,
    )).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('国证成分', () => {
  it('OOXML xlsx 读出行与权重', async () => {
    const fake = fakePort(() => ({ bytes: fixture('cni-cons.xlsx') }));
    const payload = await read(providerOf(CNI_CONSTITUENTS_DATASET), { index: '399006' }, fake.port) as {
      index: string;
      asOf: string;
      source: string;
      rows: Array<{ code: string; name: string; weightPercent?: number }>;
    };
    expect(fake.urls[0]).toContain('indexcode=399006');
    expect(payload).toMatchObject({ index: '399006', asOf: '2026-10-30', source: 'cni' });
    expect(payload.rows).toEqual([
      { code: '300661', name: '圣邦股份', weightPercent: 0.81 },
      { code: '300750', name: '宁德时代', weightPercent: 5.2 },
    ]);
  });
});

describe('中证估值', () => {
  it('取最近一行 PE1/PE2 与股息率', async () => {
    const payload = await read(
      providerOf(INDEX_VALUATION_DATASET),
      { index: '000300' },
      fakePort(() => ({ bytes: fixture('csi-indicator.xls') })).port,
    );
    expect(payload).toEqual({
      market: 'cn',
      index: '000300',
      asOf: '2026-11-19',
      peTotal: 13.77,
      peCalculation: 15,
      dividendYieldTotalPercent: 3.04,
      dividendYieldCalculationPercent: 2.73,
    });
  });
});
