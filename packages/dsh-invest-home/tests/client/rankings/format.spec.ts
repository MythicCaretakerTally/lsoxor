// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { formatRankingValue, toneOf } from '../../../src/client/rankings/format.ts';
import { rowsOf } from '../../../src/client/rankings/rows.ts';
import type { RankingEntry } from '../../../src/client/rankings/types.ts';

const percent = { key: 'c', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent' as const, tone: 'change' as const };

describe('列格式化', () => {
  it('涨跌带符号，缺值画破折号', () => {
    expect(formatRankingValue(3.7, percent, 'zh')).toBe('+3.70%');
    expect(formatRankingValue(-1.2, percent, 'zh')).toBe('-1.20%');
    expect(formatRankingValue(undefined, percent, 'zh')).toBe('—');
    expect(toneOf(3.7, percent)).toBe('up');
    expect(toneOf(-1.2, percent)).toBe('down');
    expect(toneOf(0, percent)).toBe('flat');
  });

  it('金额按中英单位压缩', () => {
    const money = { ...percent, key: 'm', kind: 'money' as const, path: 'm' };
    expect(formatRankingValue(123_000_000, money, 'zh')).toBe('+1.23亿');
    expect(formatRankingValue(12_300, money, 'zh')).toBe('+1.23万');
    expect(formatRankingValue(-12_300, money, 'zh')).toBe('-1.23万');
    expect(formatRankingValue(12_300, money, 'en')).toBe('+12.30K');
  });
});

describe('行构建', () => {
  it('normalize 与 sort 之后再取列，行 key 带下标', () => {
    const entry: RankingEntry = {
      id: 'demo:x',
      label: { zh: 'x', en: 'x' },
      category: 'a-share',
      dataset: { id: 'demo:x' },
      itemsPath: 'rows',
      row: { idPath: 'code', namePath: 'name' },
      columns: [{ key: 'c', label: { zh: '涨跌', en: 'C' }, path: 'changePct', kind: 'percent' }],
      sort: { by: 'changePct', dir: 'desc' },
      normalize: (row) => ({ ...row, changePct: Number(row['raw']) }),
    };
    const rows = rowsOf({
      rows: [
        { code: 'a', name: 'A', raw: 1 },
        { code: 'b', name: 'B', raw: 3 },
        { code: '', name: 'C', raw: 5 },
      ],
    }, entry);
    expect(rows.map((row) => row.name)).toEqual(['B', 'A']);
    expect(rows.map((row) => row.key)).toEqual(['b#0', 'a#1']);
    expect(rows[0]?.values['c']).toBe(3);
  });
});
