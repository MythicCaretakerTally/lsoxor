import { describe, expect, it } from 'vitest';
import { PbcError, monthOf, numberOf, parseSocialFinancing } from '../src/host/parse.ts';
import { HEADER, PREFACE, ROWS_2024, ROWS_2026, valuesRow, workbookOf } from './fixtures.ts';

describe('monthOf', () => {
  it('Excel 吃掉尾零的单个小数位是 x0 月', () => {
    // 2026.10 存成数字后是 2026.1
    expect(monthOf(2026.1)).toEqual({ year: 2026, month: 10 });
    expect(monthOf(2025.1)).toEqual({ year: 2025, month: 10 });
  });

  it('两位小数按原值：01 是 1 月，11 / 12 不受影响', () => {
    expect(monthOf(2026.01)).toEqual({ year: 2026, month: 1 });
    expect(monthOf('2026.01')).toEqual({ year: 2026, month: 1 });
    expect(monthOf('2026.10')).toEqual({ year: 2026, month: 10 });
    expect(monthOf(2026.11)).toEqual({ year: 2026, month: 11 });
    expect(monthOf(2026.12)).toEqual({ year: 2026, month: 12 });
  });

  it('不是月份单元格的一律 undefined', () => {
    expect(monthOf('注： 1.社会融资规模增量是指…')).toBeUndefined();
    expect(monthOf('')).toBeUndefined();
    expect(monthOf(null)).toBeUndefined();
    expect(monthOf(2026)).toBeUndefined();
    expect(monthOf('2026-01')).toBeUndefined();
  });
});

describe('numberOf', () => {
  it('空串与 -- 是缺失，不是 0', () => {
    expect(numberOf('')).toBeUndefined();
    expect(numberOf('--')).toBeUndefined();
    expect(numberOf(null)).toBeUndefined();
    expect(numberOf(0)).toBe(0);
    expect(numberOf(-3.2)).toBe(-3.2);
  });
});

describe('parseSocialFinancing', () => {
  it('2026：10 个已发布月份，未发布月份与历史区都丢掉', () => {
    const rows = parseSocialFinancing(workbookOf(ROWS_2026), 2026);
    expect(rows).toHaveLength(10);
    expect(rows[0]).toEqual({
      month: '2026-01',
      total: 72185,
      rmbLoans: 49016,
      fxLoans: 468,
      entrustedLoans: -192,
      trustLoans: -4,
      undiscountedAcceptance: 6293,
      corporateBonds: 5033,
      governmentBonds: 9764,
      equityFinancing: 291,
      absByDepository: -99,
      loansWrittenOff: 355,
    });
    expect(rows.map((one) => one.month)).toEqual([
      '2026-01', '2026-02', '2026-03', '2026-04', '2026-05',
      '2026-06', '2026-07', '2026-08', '2026-09', '2026-10',
    ]);
    expect(rows[9]?.total).toBe(11429);
    // 2017 年的历史区不混进来。
    expect(rows.every((one) => one.month.startsWith('2026-'))).toBe(true);
  });

  it('2024：文本月份照常解析，12 个月齐全', () => {
    const rows = parseSocialFinancing(workbookOf(ROWS_2024), 2024);
    expect(rows).toHaveLength(12);
    expect(rows[0]).toMatchObject({ month: '2024-01', total: 64734 });
    expect(rows[11]).toMatchObject({ month: '2024-12', total: 28537 });
  });

  it('2022 那种表头更靠下的版式也能找到「月份」行', () => {
    const rows = parseSocialFinancing(
      workbookOf(ROWS_2024, { preface: [...PREFACE, []] }),
      2024,
    );
    expect(rows).toHaveLength(12);
    expect(rows[0]?.month).toBe('2024-01');
  });

  it('整行只有月份的是未发布月份，必须丢掉', () => {
    const rows = parseSocialFinancing(workbookOf([[2026.01], [2026.02], [2026.03]]), 2026);
    expect(rows).toEqual([]);
  });

  it('表头变了是 upstream-error，不按原列序硬解', () => {
    const broken = [...HEADER] as string[];
    broken[1] = '社会融资规模';
    expect(() => parseSocialFinancing(workbookOf(ROWS_2026, { header: broken }), 2026))
      .toThrow(PbcError);
    expect(() => parseSocialFinancing(workbookOf(ROWS_2026, { header: broken }), 2026))
      .toThrow(/表头/);
  });

  it('已发布行缺分项是 upstream-error，不拿 0 顶替', () => {
    expect(() => parseSocialFinancing(workbookOf([valuesRow(2026.01, [72185])]), 2026))
      .toThrow(/缺第/);
  });

  it('不是 Excel 的文件是 upstream-error', () => {
    expect(() => parseSocialFinancing(new TextEncoder().encode('not excel'), 2026))
      .toThrow(PbcError);
  });
});
