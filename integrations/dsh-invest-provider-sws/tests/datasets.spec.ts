// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `sws:industry-history` 的解析契约：Excel 字节、派生行业码、asOf 归属与失败分类。
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { historyParamsOf, latestAsOf, swsDatasetProviders } from '../src/host/datasets.ts';
import { SwsError } from '../src/host/parse.ts';
import {
  SWS_INDUSTRY_HISTORY_DATASET,
  SWS_XLS_URL,
  type IndustryHistoryPayload,
} from '../src/shared/datasets.ts';

/** 读裁剪过的 fixture。 */
function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
}

/** 假出站面：记录 URL 与 init，按回调给应答。 */
function fakePort(handler: (url: string) => { status?: number; bytes?: Uint8Array }): {
  port: EgressPort;
  urls: string[];
  inits: Array<NonNullable<Parameters<EgressPort['fetchJson']>[1]>>;
} {
  const urls: string[] = [];
  const inits: Array<NonNullable<Parameters<EgressPort['fetchJson']>[1]>> = [];
  return {
    urls,
    inits,
    port: {
      async fetchJson(url: string, init?: Parameters<EgressPort['fetchJson']>[1]) {
        urls.push(url);
        if (init !== undefined) inits.push(init);
        const { status = 200, bytes } = handler(url);
        return { status, body: undefined, ...(bytes === undefined ? {} : { bytes }) };
      },
    } as unknown as EgressPort,
  };
}

/** 按 id 取 provider。 */
function providerOf(id: string): DatasetProvider {
  const found = swsDatasetProviders().find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 dataset ${id}`);
  return found;
}

/** 读一份 dataset。 */
function read(
  provider: DatasetProvider,
  params: Record<string, unknown>,
  port: EgressPort,
): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider.read(ctx);
}

const history = providerOf(SWS_INDUSTRY_HISTORY_DATASET);

describe('声明', () => {
  it('只注册一个变迁史 dataset，走官方 xls，轮询 6h / 缓存 24h', () => {
    const all = swsDatasetProviders();
    expect(all.map((one) => one.id)).toEqual([SWS_INDUSTRY_HISTORY_DATASET]);
    for (const provider of all) {
      expect(provider.minIntervalMs).toBe(6 * 60 * 60 * 1000);
      expect(provider.cacheTtlMs).toBe(24 * 60 * 60 * 1000);
      // 全表 1.33 MB，缺省 512 KiB 会挡掉 limit 较大的合法请求
      expect(provider.maxBytes).toBe(2 * 1024 * 1024);
      expect(provider.subscribe).toBeUndefined();
      expect(provider.title.zh.length).toBeGreaterThan(0);
    }
  });
});

describe('读取', () => {
  it('下载官方 xls 时带 binary 与 UA / referer', async () => {
    const fake = fakePort(() => ({ bytes: fixture('industry-history.xls') }));
    const payload = await read(history, {}, fake.port) as IndustryHistoryPayload;
    expect(fake.urls).toEqual([SWS_XLS_URL]);
    expect(fake.inits[0]?.binary).toBe(true);
    expect(fake.inits[0]?.headers?.['user-agent']).toContain('dsh-invest-provider-sws');
    expect(fake.inits[0]?.headers?.['referer']).toBe('https://www.swsresearch.com/');
    expect(payload.total).toBe(5);
    expect(payload.rows).toHaveLength(5);
    expect(payload).not.toHaveProperty('asOf');
    expect(payload).not.toHaveProperty('code');
  });

  it('code 只留一只，并在载荷里回显', async () => {
    const fake = fakePort(() => ({ bytes: fixture('industry-history.xls') }));
    const payload = await read(history, { code: '000001' }, fake.port) as IndustryHistoryPayload;
    expect(payload).toMatchObject({ total: 2, code: '000001' });
    expect(payload.rows.map((row) => row.startDate)).toEqual(['1991-04-03', '2021-07-30']);
  });

  it('limit 截断但留下截断前的 total', async () => {
    const fake = fakePort(() => ({ bytes: fixture('industry-history.xls') }));
    const payload = await read(history, { limit: 2 }, fake.port) as IndustryHistoryPayload;
    expect(payload.rows).toHaveLength(2);
    expect(payload.total).toBe(5);
  });

  it('空表是合法空载荷', async () => {
    const fake = fakePort(() => ({ bytes: fixture('empty.xls') }));
    const payload = await read(history, {}, fake.port) as IndustryHistoryPayload;
    expect(payload).toEqual({ total: 0, rows: [] });
  });
});

describe('asOf', () => {
  it('取计入日期不晚于该日的最后一条', async () => {
    const fake = fakePort(() => ({ bytes: fixture('industry-history.xls') }));
    const payload = await read(history, { asOf: '2020-01-01' }, fake.port) as IndustryHistoryPayload;
    expect(payload.asOf).toBe('2020-01-01');
    expect(payload.total).toBe(2);
    expect(payload.rows).toEqual([
      { code: '000001', startDate: '1991-04-03', industryCode: '440101', l1Code: '440000', l2Code: '440100' },
      { code: '600519', startDate: '2014-02-21', industryCode: '340505', l1Code: '340000', l2Code: '340500' },
    ]);
  });

  it('切换到 2022 年：000001 已经改到 480301', async () => {
    const fake = fakePort(() => ({ bytes: fixture('industry-history.xls') }));
    const payload = await read(history, { asOf: '2022-01-01' }, fake.port) as IndustryHistoryPayload;
    expect(payload.total).toBe(4);
    expect(payload.rows.find((row) => row.code === '000001')?.industryCode).toBe('480301');
    expect(payload.rows.map((row) => row.code)).toEqual(['000001', '600519', '000002', '000063']);
  });

  it('早于所有计入日期时给空表，而不是把今天的行业套回去', async () => {
    const fake = fakePort(() => ({ bytes: fixture('industry-history.xls') }));
    const payload = await read(history, { asOf: '1980-01-01' }, fake.port) as IndustryHistoryPayload;
    expect(payload).toEqual({ total: 0, asOf: '1980-01-01', rows: [] });
  });

  it('asOf 与 code 同时生效', async () => {
    const fake = fakePort(() => ({ bytes: fixture('industry-history.xls') }));
    const payload = await read(history, { code: '000001', asOf: '2010-01-01' }, fake.port) as IndustryHistoryPayload;
    expect(payload).toMatchObject({ total: 1, code: '000001', asOf: '2010-01-01' });
    expect(payload.rows[0]?.industryCode).toBe('440101');
  });
});

describe('latestAsOf', () => {
  it('同日多条取文件里靠后的那条', () => {
    const rows = [
      { code: '000001', startDate: '2021-07-30', industryCode: '480301', l1Code: '480000', l2Code: '480300' },
      { code: '000001', startDate: '2021-07-30', industryCode: '480302', l1Code: '480000', l2Code: '480300' },
      { code: '000001', startDate: '2030-01-01', industryCode: '990101', l1Code: '990000', l2Code: '990100' },
    ];
    expect(latestAsOf(rows, '2021-07-30').map((row) => row.industryCode)).toEqual(['480302']);
  });
});

describe('参数', () => {
  it('坏 code / 坏 asOf / 坏 limit 都是 bad-args，且不发起请求', async () => {
    for (const params of [
      { code: '12345' },
      { code: 1 },
      { asOf: '2021-02-30' },
      { asOf: '20210730' },
      { limit: 0 },
      { limit: 1.5 },
      { limit: 20001 },
    ]) {
      const fake = fakePort(() => ({}));
      await expect(read(history, params, fake.port)).rejects.toMatchObject({ code: 'bad-args' });
      expect(fake.urls).toEqual([]);
    }
  });

  it('historyParamsOf 只在传参时回填可选字段', () => {
    expect(historyParamsOf({})).toEqual({ limit: 1000 });
    expect(historyParamsOf({ code: '600519', asOf: '2026-12-04', limit: 5 }))
      .toEqual({ limit: 5, code: '600519', asOf: '2026-12-04' });
  });
});

describe('失败分类', () => {
  it('429 是 rate-limited', async () => {
    const fake = fakePort(() => ({ status: 429 }));
    await expect(read(history, {}, fake.port)).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('5xx 是 upstream-error', async () => {
    const fake = fakePort(() => ({ status: 503 }));
    await expect(read(history, {}, fake.port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('没有字节是 upstream-error，不是空表', async () => {
    const fake = fakePort(() => ({}));
    await expect(read(history, {}, fake.port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('表结构变了是 upstream-error，不折成空表', async () => {
    const fake = fakePort(() => ({ bytes: fixture('missing-column.xls') }));
    await expect(read(history, {}, fake.port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('classifyError 把码交给核心，bad-args 交给结构化分类', () => {
    expect(history.classifyError?.(new SwsError('rate-limited', 'x'))).toBe('rate-limited');
    expect(history.classifyError?.(new SwsError('upstream-error', 'x'))).toBe('upstream-error');
    expect(history.classifyError?.(new SwsError('bad-args', 'x'))).toBeUndefined();
  });
});
