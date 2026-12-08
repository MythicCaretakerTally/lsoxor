// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { barsOf, catalogRowsOf } from '../src/host/parse.ts';
import { jquantsBody } from './helpers.ts';

const header = ['日付', 'コード', '銘柄名', '市場・商品区分', '33業種コード', '33業種区分', '17業種コード', '17業種区分', '規模コード', '規模区分'];

describe('名录解析', () => {
  it('只收三个内国股票板块；代码补足四位', () => {
    const rows = [
      header,
      [20261130, 1301, '極洋', 'プライム（内国株式）', 50, '水産・農林業', 1, '食品', 6, 'TOPIX Small 1'],
      [20261130, 1305, 'ｉＦｒｅｅＥＴＦ　ＴＯＰＩＸ', 'ETF・ETN', '-', '-', '-', '-', '-', '-'],
      [20261130, 7203, 'トヨタ自動車', 'プライム（内国株式）', 3700, '輸送用機器', 7, '自動車', 1, 'TOPIX Large 70'],
      [20261130, 9020, '東日本旅客鉄道', 'スタンダード（内国株式）', 5000, '陸運業', 15, '運輸・物流', 3, 'TOPIX Mid 400'],
      [20261130, 5253, 'カバー', 'グロース（内国株式）', 9000, '情報・通信業', 11, 'IT・通信', 6, 'TOPIX Small 1'],
      [20261130, 1301, '極洋（重複行）', 'プライム（内国株式）', 50, '水産・農林業', 1, '食品', 6, 'TOPIX Small 1'],
    ];
    expect(catalogRowsOf(rows).map((row) => row.ticker)).toEqual(['1301', '7203', '9020', '5253']);
    expect(catalogRowsOf(rows)[1]?.name).toBe('トヨタ自動車');
  });

  it('表头不认识时返回空', () => {
    expect(catalogRowsOf([['a', 'b'], [1, 2]])).toEqual([]);
  });
});

describe('日线解析', () => {
  it('O/H/L/C/Vo 折成 bar，Date 是 00:00 UTC', () => {
    const body = jquantsBody([
      { date: '20261210', o: 3000, h: 3050, l: 2980, c: 3010, v: 1000 },
    ]);
    const bars = barsOf(body);
    expect(bars.bars).toHaveLength(1);
    expect(bars.bars[0]).toMatchObject({
      eventTime: Date.UTC(2026, 11, 10), open: 3000, high: 3050, low: 2980, close: 3010, volume: 1000,
    });
    expect(bars.next).toBeUndefined();
  });

  it('上游用带短横线的日期（2026-12-10）', () => {
    const bars = barsOf(jquantsBody([
      { date: '2026-12-10', o: 3000, h: 3050, l: 2980, c: 3010 },
    ])).bars;
    expect(bars[0]?.eventTime).toBe(Date.UTC(2026, 11, 10));
  });

  it('pagination_key 透传；缺价的行丢掉', () => {
    const body = jquantsBody([
      { date: '20261209', o: 1, h: 2, l: 1, c: 2 },
    ], 'abc');
    const bars = barsOf(body);
    expect(bars.next).toBe('abc');
    expect(barsOf({ data: [{ Date: '20261209', O: 1, H: 2, L: 1 }] }).bars).toEqual([]);
  });
});
