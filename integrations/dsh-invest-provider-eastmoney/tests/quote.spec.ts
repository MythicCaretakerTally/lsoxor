// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { createEastmoneyQuoteFacet } from '../src/host/datasets.ts';

/** 批量报价目标：ticker 按第一个冒号切（夹具里的 id 都是 `venue:ticker`）。 */
function q(ids: readonly string[]): { instrumentId: string; venue: string; ticker: string }[] {
  return ids.map((id) => {
    const at = id.indexOf(':');
    return { instrumentId: id, venue: at < 0 ? id : id.slice(0, at), ticker: at < 0 ? id : id.slice(at + 1) };
  });
}


const BODY = {
  data: {
    diff: [{
      f2: 10, f3: 1.2, f4: 0.12, f5: 100, f6: 1e8, f8: 1.5, f9: 22, f10: 1.2,
      f12: '600519', f13: 1, f15: 10.5, f16: 9.8, f17: 10, f18: 9.9, f20: 1e12, f23: 3.3,
    }],
  },
};

function makePort() {
  const fetchJson = vi.fn(async (_url: string) => ({ status: 200, body: BODY }));
  return { fetchJson, port: { fetchJson } as unknown as EgressPort };
}

describe('东财 QuoteFacet 字段', () => {
  it('只把请求到的 f-code 拼进查询，并写进 cells', async () => {
    const { fetchJson, port } = makePort();
    const batch = await createEastmoneyQuoteFacet().quote(q(['eastmoney.sh.stock:600519']),
      port,
      { fields: ['turnover', 'pe', 'open', 'high', 'low', 'pb', 'market-cap', 'vr'] },
    );
    const url = new URL(String(fetchJson.mock.calls[0]?.[0]));
    expect(url.searchParams.get('fields')).toBe('f2,f3,f4,f6,f12,f13,f18,f8,f9,f10,f15,f16,f17,f20,f23');
    expect(batch.rows[0]?.cells).toEqual({
      open: 10, high: 10.5, low: 9.8, turnover: 1.5, vr: 1.2, pe: 22, pb: 3.3, 'market-cap': 1e12,
    });
  });

  it('不传 options 时只查基础字段，没有 cells', async () => {
    const { fetchJson, port } = makePort();
    const batch = await createEastmoneyQuoteFacet().quote(q(['eastmoney.sh.stock:600519']), port);
    const url = new URL(String(fetchJson.mock.calls[0]?.[0]));
    expect(url.searchParams.get('fields')).toBe('f2,f3,f4,f6,f12,f13,f18');
    expect(batch.rows[0]?.cells).toBeUndefined();
    expect(batch.rows[0]?.volume).toBeUndefined();
  });

  it('volume 是基础字段，请求时写具名槽', async () => {
    const { fetchJson, port } = makePort();
    const batch = await createEastmoneyQuoteFacet().quote(q(['eastmoney.sh.stock:600519']),
      port,
      { fields: ['volume'] },
    );
    const url = new URL(String(fetchJson.mock.calls[0]?.[0]));
    expect(url.searchParams.get('fields')).toContain('f5');
    expect(batch.rows[0]?.volume).toBe(100);
    expect(batch.rows[0]?.cells).toBeUndefined();
  });
});
