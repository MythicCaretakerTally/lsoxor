/**
 * 新浪成分回退：GBK 解码、分页、页数上限、失败分类。
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { parseComponentPage, sinaDatasets } from '../src/host/datasets.ts';
import { SINA_INDEX_CONSTITUENTS_DATASET } from '../src/shared/datasets.ts';

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
}

function provider(): DatasetProvider {
  const found = sinaDatasets().find((one) => one.id === SINA_INDEX_CONSTITUENTS_DATASET);
  if (found === undefined) throw new Error('没有 sina:index-constituents');
  return found;
}

function bytesPort(handler: (url: string) => { status?: number; bytes?: Uint8Array }): {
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

function read(params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider().read(ctx);
}

describe('parseComponentPage', () => {
  it('解出代码/名称/纳入日期与总页数', () => {
    const html = new TextDecoder('gbk').decode(fixture('components-page1.gbk.html'));
    const parsed = parseComponentPage(html);
    expect(parsed.pages).toBe(2);
    expect(parsed.rows).toEqual([
      { code: '600519', name: '贵州茅台', includedAt: '2026-01-01' },
      { code: '000001', name: '平安银行', includedAt: '2026-02-02' },
    ]);
  });
});

describe('sina:index-constituents', () => {
  it('抓所有页并去重', async () => {
    const fake = bytesPort((url) => ({
      bytes: url.includes('page=2') ? fixture('components-page2.gbk.html') : fixture('components-page1.gbk.html'),
    }));
    const payload = await read({ index: '000300' }, fake.port) as {
      index: string;
      rows: Array<{ code: string; name: string; includedAt?: string }>;
    };
    expect(fake.urls.filter((url) => url.includes('vII_NewestComponent'))).toHaveLength(2);
    expect(payload).toEqual({
      index: '000300',
      rows: [
        { code: '600519', name: '贵州茅台', includedAt: '2026-01-01' },
        { code: '000001', name: '平安银行', includedAt: '2026-02-02' },
        { code: '300750', name: '宁德时代', includedAt: '2026-03-03' },
      ],
    });
  });

  it('优先走新版 JSON 接口：上证大名单不受 12 页限制', async () => {
    const urls: string[] = [];
    const port = {
      async fetchJson(url: string) {
        urls.push(url);
        if (url.includes('getHQNodeDataSimple')) {
          return {
            status: 200,
            body: [
              { symbol: 'sh600000', code: '600000', name: '浦发银行' },
              { symbol: 'sz000001', code: '000001', name: '平安银行' },
            ],
          };
        }
        throw new Error('不应该回退 HTML');
      },
    } as EgressPort;
    const payload = await read({ index: '000001' }, port) as {
      rows: Array<{ code: string; market?: number }>;
    };
    expect(urls[0]).toContain('node=zhishu_000001');
    expect(urls[0]).toContain('num=5000');
    expect(payload.rows).toEqual([
      { code: '600000', name: '浦发银行', market: 1 },
      { code: '000001', name: '平安银行', market: 0 },
    ]);
  });

  it('超过 12 页是 not-covered，不截断', async () => {
    const fake = bytesPort(() => ({ bytes: fixture('components-too-many.gbk.html') }));
    await expect(read({ index: '000001' }, fake.port)).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('404 是 not-covered，429 是 rate-limited，坏参数是 bad-args', async () => {
    await expect(read({ index: '000300' }, bytesPort(() => ({ status: 404 })).port))
      .rejects.toMatchObject({ code: 'not-covered' });
    await expect(read({ index: '000300' }, bytesPort(() => ({ status: 429 })).port))
      .rejects.toMatchObject({ code: 'rate-limited' });
    await expect(read({ index: 'abc' }, bytesPort(() => ({})).port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});
