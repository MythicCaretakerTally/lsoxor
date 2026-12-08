// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ChinamoneyError, FIELD_COUNT, parseRepoFixingCsv } from '../src/host/parse.ts';

/** 上游的裁剪样本：BOM + 首行空行 + CRLF，与实测响应同形。 */
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

/** 造一行：日期 + 5 个空占位列 + 三个期限。 */
const day = (date: string, r001: string, r007: string, r014: string): string =>
  `${date},,,,,,${r001},${r007},${r014}`;

describe('parseRepoFixingCsv', () => {
  it('真实样本：BOM 与首行空行被跳过，字段按 001 / 007 / 014 映射', () => {
    const rows = parseRepoFixingCsv(fixture('frr.csv'), 'FR');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual({ date: '2026-11-27', r001: 1.4, r007: 1.43, r014: 1.425 });
    expect(rows[5]).toEqual({ date: '2026-12-04', r001: 1.27, r007: 1.3, r014: 1.33 });
    expect(rows.map((one) => one.date)).toEqual([
      '2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04',
    ]);
  });

  it('FDR 样本同样解析，不丢四位小数', () => {
    const rows = parseRepoFixingCsv(fixture('fdr.csv'), 'FDR');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual({ date: '2026-11-27', r001: 1.28, r007: 1.3745, r014: 1.4 });
    expect(rows[5]).toEqual({ date: '2026-12-04', r001: 1.25, r007: 1.27, r014: 1.29 });
  });

  it('整行为空（空行与只有空白的行）跳过，不产出空日期', () => {
    const text = ['', '   ', day('2026-12-04', '1.27', '1.3', '1.33'), '\t'].join('\n');
    expect(parseRepoFixingCsv(text, 'FR')).toEqual([
      { date: '2026-12-04', r001: 1.27, r007: 1.3, r014: 1.33 },
    ]);
  });

  it('字段数不是 9 就是格式变了', () => {
    const short = '2026-12-04,,,,,1.27,1.3,1.33';
    const long = '2026-12-04,,,,,,1.27,1.3,1.33,0';
    expect(short.split(',')).toHaveLength(FIELD_COUNT - 1);
    expect(long.split(',')).toHaveLength(FIELD_COUNT + 1);
    expect(() => parseRepoFixingCsv(short, 'FR')).toThrow(ChinamoneyError);
    expect(() => parseRepoFixingCsv(short, 'FR')).toThrow(/字段/);
    expect(() => parseRepoFixingCsv(long, 'FDR')).toThrow(/字段/);
  });

  it('第 2–6 列有值就是上游加了列', () => {
    expect(() => parseRepoFixingCsv('2026-12-04,,1,,,,1.27,1.3,1.33', 'FR')).toThrow(/第 3 列有值/);
  });

  it('日期重复是上游串了行', () => {
    const text = [day('2026-12-04', '1.27', '1.3', '1.33'), day('2026-12-04', '1.28', '1.32', '1.33')].join('\n');
    expect(() => parseRepoFixingCsv(text, 'FR')).toThrow(/重复/);
  });

  it('利率为空或非数值都是 upstream-error', () => {
    expect(() => parseRepoFixingCsv(day('2026-12-04', '', '1.3', '1.33'), 'FR')).toThrow(/第 7 列为空/);
    expect(() => parseRepoFixingCsv(day('2026-12-04', '1.27', 'n/a', '1.33'), 'FR')).toThrow(/第 8 列不是数值/);
    expect(() => parseRepoFixingCsv(day('2026-12-04', '1.27', '1.3', '--'), 'FR')).toThrow(/第 9 列不是数值/);
  });

  it('日期形状不对也是 upstream-error', () => {
    expect(() => parseRepoFixingCsv(day('20261204', '1.27', '1.3', '1.33'), 'FR')).toThrow(/交易日/);
    expect(() => parseRepoFixingCsv(day('2026-02-30', '1.27', '1.3', '1.33'), 'FR')).toThrow(/交易日/);
  });

  it('空文本没有行', () => {
    expect(parseRepoFixingCsv('', 'FR')).toEqual([]);
  });
});
