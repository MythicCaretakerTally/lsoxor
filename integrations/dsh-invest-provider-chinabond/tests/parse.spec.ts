// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { ChinabondError, numberOf, parseHistoryTable, textOf } from '../src/host/parse.ts';
import { DAY_1201, DAY_1202, page, TREASURY } from './fixture.ts';

describe('textOf', () => {
  it('去注释与标签，保留注释夹着的文字', () => {
    expect(textOf('3<!-- 月 -->月')).toBe('3月');
    expect(textOf('<!-- 曲线名称 -->曲线名称')).toBe('曲线名称');
    expect(textOf('&nbsp;')).toBe('');
  });
});

describe('numberOf', () => {
  it('空格是缺失，不是 0', () => {
    expect(numberOf('')).toBeNull();
    expect(numberOf(undefined)).toBeNull();
    expect(numberOf('0')).toBe(0);
    expect(numberOf('1.1666')).toBe(1.1666);
  });

  it('不是数字就报错，不悄悄当缺失', () => {
    expect(() => numberOf('--')).toThrow(ChinabondError);
    expect(() => numberOf('1,1666')).toThrow(/不是数字/);
  });
});

describe('parseHistoryTable', () => {
  it('三条曲线按上游顺序解析，中短票 30 年是 null', () => {
    const rows = parseHistoryTable(page(DAY_1202));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      curve: 'treasury',
      date: '2026-12-02',
      m3: 1.1804,
      m6: 1.1929,
      y1: 1.1666,
      y3: 1.1845,
      y5: 1.3062,
      y7: 1.3759,
      y10: 1.5509,
      y30: 2.0383,
    });
    expect(rows[1]?.curve).toBe('bank_aaa');
    expect(rows[2]?.curve).toBe('mtn_aaa');
    expect(rows[2]?.y30).toBeNull();
  });

  it('多天时保持日期降序', () => {
    const rows = parseHistoryTable(page([...DAY_1202, ...DAY_1201]));
    expect(rows.map((one) => one.date)).toEqual(['2026-12-02', '2026-12-02', '2026-12-02', '2026-12-01']);
  });

  it('只有表头是空结果，不是错误', () => {
    expect(parseHistoryTable(page([]))).toEqual([]);
  });

  it('表头变了就报错，不按原列序硬解', () => {
    const changed = page(DAY_1202).replace('30<!-- 年 -->年', '20<!-- 年 -->年');
    expect(() => parseHistoryTable(changed)).toThrow(/表头/);
  });

  it('找不到曲线表格是上游变了', () => {
    expect(() => parseHistoryTable('<html><body>维护中</body></html>')).toThrow(/找不到曲线表格/);
  });

  it('不认识的曲线名报错', () => {
    const unknown = [['中债某某曲线', '2026-12-02', ...Array.from({ length: 8 }, () => '1.0')]];
    expect(() => parseHistoryTable(page(unknown))).toThrow(/不认识的曲线名/);
  });

  it('同一 (date, curve) 重复报错', () => {
    expect(() => parseHistoryTable(page([...DAY_1202, DAY_1202[0] as string[]]))).toThrow(/出现了两次/);
  });

  it('列数不对报错', () => {
    expect(() => parseHistoryTable(page([['x', 'y']]))).toThrow(/列的表格行/);
  });

  it('日期形状不对报错', () => {
    expect(() => parseHistoryTable(page([[TREASURY, '20261202', ...DAY_1202[0]!.slice(2)]]))).toThrow(/不认识的日期/);
  });

  it('同一天只回一条曲线不算错（中短票没有 30 年这种差异是正常的）', () => {
    const rows = parseHistoryTable(page(DAY_1201));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.curve).toBe('treasury');
    expect(rows.every((one) => one.curve === 'treasury')).toBe(true);
  });
});
