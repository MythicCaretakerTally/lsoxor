import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SwsError, parseIndustryHistory, startDateOf } from '../src/host/parse.ts';

/** 读裁剪过的 fixture（BIFF .xls，只留几行）。 */
function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
}

describe('startDateOf', () => {
  it('Excel 序列号换算成 YYYY-MM-DD', () => {
    expect(startDateOf(33331)).toBe('1991-04-03');
    expect(startDateOf(44407)).toBe('2021-07-30');
  });

  it('文本日期也认', () => {
    expect(startDateOf('2021-07-30')).toBe('2021-07-30');
    expect(startDateOf('2021/7/30')).toBe('2021-07-30');
    expect(startDateOf('20210730')).toBe('2021-07-30');
  });

  it('不认的值给 undefined，不当成 1900 年', () => {
    expect(startDateOf(0)).toBeUndefined();
    expect(startDateOf('')).toBeUndefined();
    expect(startDateOf('昨天')).toBeUndefined();
    expect(startDateOf(null)).toBeUndefined();
  });
});

describe('parseIndustryHistory', () => {
  it('按列名解析，并派生一二级行业码', () => {
    const rows = parseIndustryHistory(fixture('industry-history.xls'));
    expect(rows).toHaveLength(5);
    expect(rows[0]).toEqual({
      code: '000001',
      startDate: '1991-04-03',
      industryCode: '440101',
      l1Code: '440000',
      l2Code: '440100',
    });
    expect(rows[1]).toMatchObject({ industryCode: '480301', l1Code: '480000', l2Code: '480300' });
    expect(rows[2]).toMatchObject({ code: '600519', industryCode: '340505', l1Code: '340000', l2Code: '340500' });
  });

  it('数字单元格丢掉的前导零补回来', () => {
    const rows = parseIndustryHistory(fixture('industry-history.xls'));
    // fixture 第 5 行的股票代码写成了数字 63
    expect(rows[4]).toMatchObject({ code: '000063', industryCode: '710101', l1Code: '710000', l2Code: '710100' });
  });

  it('空表返回空数组（合法，不是结构错误）', () => {
    expect(parseIndustryHistory(fixture('empty.xls'))).toEqual([]);
  });

  it('缺列是 upstream-error，不按列序硬解', () => {
    expect(() => parseIndustryHistory(fixture('missing-column.xls')))
      .toThrowError(SwsError);
    expect(() => parseIndustryHistory(fixture('missing-column.xls')))
      .toThrowError(/行业代码/);
  });

  it('不是 Excel 的字节也是 upstream-error，不折成空表', () => {
    // SheetJS 会把纯文本当成一张表读出来；随后的表头校验仍然把它判成结构错误。
    expect(() => parseIndustryHistory(new TextEncoder().encode('not excel')))
      .toThrowError(SwsError);
  });
});
