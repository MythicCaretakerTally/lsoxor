// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 热榜 dataset 的解析:缺字段不编数据、涨跌幅方向。
 *
 * @module tests/client/hotboard/rows
 */

import { describe, expect, it } from 'vitest';
import { parseHot, pctOf } from '../../../src/client/discover/hot-rows.ts';

describe('人气榜解析', () => {
  it('按名次排序,缺代码/名称的行跳过,其余字段原样保留', () => {
    const rows = parseHot({
      items: [
        { ticker: '000530', name: '第三', rank: 3 },
        { ticker: '', name: '缺代码', rank: 1 },
        { ticker: '002242', name: '第一', rank: 1, changePct: 1.2, rankChange: 2, concepts: ['a', 'b'], tag: '首板' },
        { name: '缺代码2', rank: 2 },
        { ticker: '600410', name: '第二', rank: 2, reason: '归因' },
      ],
    });
    expect(rows.map((row) => row.ticker)).toEqual(['002242', '600410', '000530']);
    expect(rows[0]).toMatchObject({ rankChange: 2, tag: '首板', concepts: ['a', 'b'] });
    expect(rows[1]?.reason).toBe('归因');
    // 缺的字段不拿 0 顶替。
    expect(rows[2]?.changePct).toBeUndefined();
  });

  it('载荷形状不对时给空数组,不抛', () => {
    expect(parseHot(null)).toEqual([]);
    expect(parseHot({ items: 'nope' })).toEqual([]);
  });
});

describe('涨跌幅', () => {
  it('缺值画破折号并归到中性', () => {
    expect(pctOf(undefined)).toEqual({ text: '—', tone: 'flat' });
    expect(pctOf(Number.NaN)).toEqual({ text: '—', tone: 'flat' });
  });

  it('方向与文本一致', () => {
    expect(pctOf(3.71)).toEqual({ text: '+3.71%', tone: 'up' });
    expect(pctOf(-7.21)).toEqual({ text: '-7.21%', tone: 'down' });
    expect(pctOf(0)).toEqual({ text: '0.00%', tone: 'flat' });
  });
});
