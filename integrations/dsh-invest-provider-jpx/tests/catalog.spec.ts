// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import XLSX from 'xlsx';
import type { MarketKey } from 'dsh-invest';
import { jpxCatalogFacet } from '../src/host/catalog.ts';
import { fakePort } from './helpers.ts';

/** 造一份和 JPX 名录同形状的 xlsx。 */
function workbookBytes(): Uint8Array {
  const rows = [
    ['日付', 'コード', '銘柄名', '市場・商品区分'],
    [20261130, 7203, 'トヨタ自動車', 'プライム（内国株式）'],
    [20261130, 1305, 'ｉＦｒｅｅＥＴＦ', 'ETF・ETN'],
    [20261130, 9020, '東日本旅客鉄道', 'スタンダード（内国株式）'],
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

describe('目录', () => {
  it('按二进制取 xlsx 并解出股票（跳过 ETF）', async () => {
    const port = fakePort(() => ({ status: 200, bytes: workbookBytes() }));
    const rows = await jpxCatalogFacet().list('stock' as MarketKey, port);
    expect(rows.map((row) => row.ticker)).toEqual(['7203', '9020']);
    expect(rows[0]).toMatchObject({ description: 'トヨタ自動車', type: 'stock' });
    expect(port.calls[0]?.binary).toBe(true);
  });

  it('一行股票都解不出时是 upstream-error，不静默返回空目录', async () => {
    const port = fakePort(() => ({ status: 200, bytes: new TextEncoder().encode('not a workbook') }));
    await expect(jpxCatalogFacet().list('stock' as MarketKey, port)).rejects.toMatchObject({ kind: 'upstream-error' });
  });
});
