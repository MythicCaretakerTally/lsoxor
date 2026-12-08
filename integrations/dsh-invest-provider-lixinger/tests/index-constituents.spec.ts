// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `lixinger:index-constituents`：指数样本名单（无权重）。
 *
 * @module tests/index-constituents
 */

import { describe, expect, it } from 'vitest';
import { INDEX_CONSTITUENTS_DATASET } from '../src/shared/dataset.ts';
import { bodyOf, fakePort, providerOf, read } from './helpers.ts';

/** 上游返回：名称是多语言对象。 */
const RESPONSE = {
  code: 1,
  data: [
    {
      stockCode: '000300',
      constituents: [
        { stockCode: '600519', areaCode: 'cn', market: 'a', stockName: { cmn_hans_cn: '贵州茅台', en: 'Moutai' } },
        { stockCode: '000001', areaCode: 'cn', market: 'a', stockName: { cmn_hans_cn: '平安银行', en: 'Ping An Bank' } },
      ],
    },
  ],
};

describe('lixinger:index-constituents', () => {
  it('请求 date=latest；中英文名取中文，旧式字符串名也认', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [
          {
            stockCode: '000300',
            constituents: [
              { stockCode: '600519', stockName: { cmn_hans_cn: '贵州茅台', en: 'Moutai' } },
              { stockCode: '000002', stockName: '万科A' },
              { stockCode: '300750', stockName: { en: 'CATL' } },
              { stockCode: '000003' },
            ],
          },
        ],
      },
    }));
    const payload = await read(providerOf(INDEX_CONSTITUENTS_DATASET), { index: '000300' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/index/constituents');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(bodyOf(calls[0])).toMatchObject({ stockCodes: ['000300'], date: 'latest' });
    expect(payload).toEqual({
      market: 'cn',
      index: '000300',
      rows: [
        { code: '600519', name: '贵州茅台' },
        { code: '000002', name: '万科A' },
        { code: '300750', name: 'CATL' },
      ],
    });
  });

  it('港股：走 /api/hk/index/constituents，代码大写', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [{
          stockCode: 'HSI',
          constituents: [{ stockCode: '00001', stockName: { cmn_hans_cn: '长和', en: 'CKH' } }],
        }],
      },
    }));
    const payload = await read(
      providerOf(INDEX_CONSTITUENTS_DATASET),
      { market: 'hk', index: 'hsi' },
      port,
    );
    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/hk/index/constituents');
    expect(bodyOf(calls[0])['stockCodes']).toEqual(['HSI']);
    expect(payload).toEqual({ market: 'hk', index: 'HSI', rows: [{ code: '00001', name: '长和' }] });
  });

  it('下游自己回 data: [] 时是空表（让上层回退下一个源）', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(INDEX_CONSTITUENTS_DATASET), { index: '000688' }, port))
      .resolves.toEqual({ market: 'cn', index: '000688', rows: [] });
  });

  it('缺少 constituents 是 upstream-error；坏代码是 bad-args', async () => {
    const broken = fakePort(() => ({ status: 200, body: { code: 1, data: [{ stockCode: '000300' }] } }));
    await expect(read(providerOf(INDEX_CONSTITUENTS_DATASET), { index: '000300' }, broken.port))
      .rejects.toMatchObject({ code: 'upstream-error' });

    const { port } = fakePort(() => ({ status: 200, body: RESPONSE }));
    await expect(read(providerOf(INDEX_CONSTITUENTS_DATASET), { index: '00030' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('上游 code !== 1 带上游 message', async () => {
    const { port } = fakePort(() => ({
      status: 200,
      body: { code: 0, error: { name: 'ValidationError', messages: [{ message: 'stockCodes is required' }] } },
    }));
    await expect(read(providerOf(INDEX_CONSTITUENTS_DATASET), { index: '000300' }, port))
      .rejects.toMatchObject({ code: 'upstream-error', message: expect.stringContaining('stockCodes is required') });
  });
});
