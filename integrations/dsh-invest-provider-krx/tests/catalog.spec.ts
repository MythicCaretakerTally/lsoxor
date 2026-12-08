// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MarketKey } from 'dsh-invest';
import { krxCatalogFacet } from '../src/host/catalog.ts';
import { listedRowsOf } from '../src/host/parse.ts';
import { fakePort } from './helpers.ts';

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/listed.euckr', import.meta.url)));

describe('名录解析', () => {
  it('EUC-KR 表格按列名取代码与公司名', () => {
    const rows = listedRowsOf(new TextDecoder('euc-kr').decode(bytes));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({ ticker: '0091L0', name: '엔키화이트햇', market: '코스닥' });
    expect(rows[3]).toMatchObject({ ticker: '0061P0', market: '코넥스' });
  });

  it('没有表头或没有数据行时返回空', () => {
    expect(listedRowsOf('<table><tr><td>a</td></tr></table>')).toEqual([]);
  });

  it('HTML 实体只解码一次', () => {
    const html = '<table><tr><td>회사명</td><td>시장구분</td><td>종목코드</td></tr>'
      + '<tr><td>A &amp; B &amp;lt; C</td><td>코스닥</td><td>000660</td></tr></table>';
    expect(listedRowsOf(html)).toEqual([{ ticker: '000660', name: 'A & B &lt; C', market: '코스닥' }]);
  });
});

describe('目录', () => {
  it('按字节取、按 EUC-KR 解码', async () => {
    const port = fakePort(() => ({ status: 200, bytes }));
    const rows = await krxCatalogFacet().list('stock' as MarketKey, port);
    expect(rows.map((row) => row.ticker)).toEqual(['0091L0', '0231Y0', '0175C0', '0061P0']);
    expect(rows[0]?.description).toBe('엔키화이트햇');
    expect(port.calls[0]?.binary).toBe(true);
  });

  it('解不出一行时是 upstream-error，不静默返回空目录', async () => {
    const port = fakePort(() => ({ status: 200, bytes: new TextEncoder().encode('<html></html>') }));
    await expect(krxCatalogFacet().list('stock' as MarketKey, port)).rejects.toMatchObject({ kind: 'upstream-error' });
  });
});
