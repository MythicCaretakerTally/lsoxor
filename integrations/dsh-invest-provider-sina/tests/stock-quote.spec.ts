/**
 * `sina.cn` 的 A 股报价：hq.sinajs.cn 字段、时间、missing。
 */

import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { sinaStockQuoteFacet } from '../src/host/stock-quote.ts';

function fieldsOf(values: string[]): string {
  const base = Array.from({ length: 32 }, () => '0');
  values.forEach((value, index) => { base[index] = value; });
  return base.join(',');
}

function fakePort(text: string) {
  return {
    async fetchJson() {
      return { status: 200, body: undefined, bytes: Buffer.from(text, 'latin1') };
    },
  } as EgressPort;
}

describe('sina.cn stock quote', () => {
  it('价格/昨收/量额/开高低/北京时间', async () => {
    const text = `var hq_str_sh600519="${fieldsOf([
      'Moutai', '1477.070', '1485.000', '1513.000', '1518.000', '1477.070', '0', '0', '5751546', '8640000000',
    ].concat(Array.from({ length: 20 }, () => '0')).concat(['2026-12-04', '15:00:00']))}";`;
    const batch = await sinaStockQuoteFacet().quote(
      [{ venue: 'sina.cn', ticker: 'sh600519' }],
      fakePort(text),
    );
    const row = batch.rows[0]!;
    expect(row.price).toBe(1513);
    expect(row.prevClose).toBe(1485);
    expect(row.pct).toBeCloseTo(((1513 - 1485) / 1485) * 100, 6);
    expect(row.volume).toBe(5751546);
    expect(row.amount).toBe(8640000000);
    expect(row.cells).toMatchObject({ open: 1477.07, high: 1518, low: 1477.07 });
    expect(row.timestamp).toBe(Date.UTC(2026, 11, 4, 7, 0, 0));
  });

  it('没这一行就进 missing', async () => {
    const batch = await sinaStockQuoteFacet().quote(
      [{ venue: 'sina.cn', ticker: 'sh000000' }],
      fakePort('var hq_str_other="x";'),
    );
    expect(batch.rows).toHaveLength(0);
    expect(batch.missing).toEqual([{ venue: 'sina.cn', ticker: 'sh000000' }]);
  });
});
