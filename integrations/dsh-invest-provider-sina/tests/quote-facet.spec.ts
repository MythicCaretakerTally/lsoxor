// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { createSinaQuoteFacet, parseQuotesPayload } from '../src/host/datasets.ts';
import { SINA_FUTURES_ASSETS } from '../src/shared/datasets.ts';

/** 批量报价目标：ticker 按第一个冒号切（夹具里的 id 都是 `venue:ticker`）。 */
function q(ids: readonly string[]): { instrumentId: string; venue: string; ticker: string }[] {
  return ids.map((id) => {
    const at = id.indexOf(':');
    return { instrumentId: id, venue: at < 0 ? id : id.slice(0, at), ticker: at < 0 ? id : id.slice(at + 1) };
  });
}


const A50 = 'var hq_str_hf_CHA50CFD="12551.780,,12552.000,12553.000,12669.000,12550.000,02:12:01,12623.000,12623.000,1019690,5,9,2026-11-21,富时A50期指连续,0";';

const asset = SINA_FUTURES_ASSETS[0]!;
const parsed = parseQuotesPayload(A50, [asset]).quotes[0]!;

function makePort() {
  const fetchJson = vi.fn(async (_url: string) => ({ status: 200, body: A50 }));
  return { fetchJson, port: { fetchJson } as unknown as EgressPort };
}

describe('新浪 QuoteFacet 字段', () => {
  it('请求 open/high/low 时写 cells', async () => {
    const { port } = makePort();
    const batch = await createSinaQuoteFacet().quote(q(['sina:a50']), port, { fields: ['open', 'high', 'low'] });
    expect(batch.rows[0]?.cells).toEqual({
      open: parsed.open,
      high: parsed.high,
      low: parsed.low,
    });
  });

  it('不传 options 时没有 cells', async () => {
    const { port } = makePort();
    const batch = await createSinaQuoteFacet().quote(q(['sina:a50']), port);
    expect(batch.rows[0]?.cells).toBeUndefined();
  });
});
