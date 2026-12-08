// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { krxHistoryFacet } from '../src/host/history.ts';
import { pricePageOf } from '../src/host/parse.ts';
import { fakePort, priceBody, queryOf } from './helpers.ts';

const window = { from: Date.UTC(2026, 11, 1), to: Date.UTC(2026, 11, 11), limit: 10 };

describe('日线解析', () => {
  it('mkp/hipr/lopr/clpr 折成 bar，basDt 是 00:00 UTC', () => {
    const page = pricePageOf(priceBody([
      { basDt: '20261210', mkp: '83000', hipr: '84500', lopr: '82800', clpr: '84000', trqu: '12345678' },
    ]));
    expect(page.code).toBe('00');
    expect(page.total).toBe(1);
    expect(page.bars[0]).toMatchObject({
      eventTime: Date.UTC(2026, 11, 10), open: 83000, high: 84500, low: 82800, close: 84000, volume: 12345678,
    });
  });

  it('单个 item 不是数组也认', () => {
    const page = pricePageOf({ response: { header: { resultCode: '00' }, body: { totalCount: 1, items: { item: { basDt: '20261210', mkp: '1', hipr: '2', lopr: '1', clpr: '2' } } } } });
    expect(page.bars).toHaveLength(1);
  });
});

describe('日线', () => {
  it('带 serviceKey 与代码，按日期区间取', async () => {
    const port = fakePort(() => ({
      status: 200,
      body: priceBody([
        { basDt: '20261209', mkp: '82000', hipr: '83000', lopr: '81000', clpr: '82500', trqu: '1000' },
        { basDt: '20261210', mkp: '83000', hipr: '84500', lopr: '82800', clpr: '84000', trqu: '1200' },
      ]),
    }));
    const bars = await krxHistoryFacet({
      environment: () => ({ DATA_GO_KR_KEY: 'secret' }),
      intervalMs: 0,
    }).fetch(queryOf('005930', window), port);
    expect(bars.bars).toHaveLength(2);
    const url = new URL(port.calls[0]!.url);
    expect(url.origin).toBe('https://apis.data.go.kr');
    expect(url.pathname).toBe('/1160100/service/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2');
    expect(url.searchParams.get('serviceKey')).toBe('secret');
    expect(url.searchParams.get('likeSrtnCd')).toBe('005930');
    expect(url.searchParams.get('beginBasDt')).toBe('20261201');
    expect(url.searchParams.get('endBasDt')).toBe('20261211');
  });

  it('没有 Key 时说明怎么配', async () => {
    const port = fakePort(() => ({ status: 200, body: priceBody([]) }));
    await expect(krxHistoryFacet({ environment: () => ({}), intervalMs: 0 })
      .fetch(queryOf('005930', window), port)).rejects.toMatchObject({ kind: 'not-covered' });
    expect(port.calls).toHaveLength(0);
  });

  it('上游业务码不是 00 时抛错；429 是 rate-limited', async () => {
    const bad = fakePort(() => ({
      status: 200,
      body: { response: { header: { resultCode: '30', resultMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' }, body: { totalCount: 0 } } },
    }));
    await expect(krxHistoryFacet({ environment: () => ({ DATA_GO_KR_KEY: 'k' }), intervalMs: 0 })
      .fetch(queryOf('005930', window), bad)).rejects.toMatchObject({ kind: 'upstream-error' });

    const limited = fakePort(() => ({ status: 429, body: null }));
    await expect(krxHistoryFacet({ environment: () => ({ DATA_GO_KR_KEY: 'k' }), intervalMs: 0 })
      .fetch(queryOf('005930', window), limited)).rejects.toMatchObject({ kind: 'rate-limited' });
  });
});
