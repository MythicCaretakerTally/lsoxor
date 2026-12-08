// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { SSF, read, utils } from '../src/index.ts';
import type { WorkBook, WorkSheet } from '../src/index.ts';

describe('共享 SheetJS 入口', () => {
  it('读 xlsx 字节并转成二维表', () => {
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([['名称', '值'], ['A 股', 1], ['债券', 2]]);
    XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
    const bytes = new Uint8Array(XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);

    const workbook: WorkBook = read(bytes, { type: 'array' });
    const first: WorkSheet | undefined = workbook.Sheets.Sheet1;
    expect(first).toBeDefined();
    if (first === undefined) throw new Error('测试工作簿缺少 Sheet1');
    expect(utils.sheet_to_json(first, { header: 1, raw: true })).toEqual([
      ['名称', '值'],
      ['A 股', 1],
      ['债券', 2],
    ]);
  });

  it('SSF.parse_date_code 解 Excel 序列号', () => {
    expect(SSF.parse_date_code(1)?.y).toBe(1900);
  });
});
