/**
 * 第一列 A 股标签:板块按代码段,交收按场内基金代码段与名称。
 */

import { describe, expect, it } from 'vitest';
import { ashareTagsOf } from '../../src/client/instrument-tags.ts';

describe('ashareTagsOf', () => {
  it('沪市主板与科创板', () => {
    expect(ashareTagsOf({ ticker: '600519', family: 'stock' })).toEqual({ board: 'main', settle: 't1' });
    expect(ashareTagsOf({ ticker: '601318' })).toEqual({ board: 'main', settle: 't1' });
    expect(ashareTagsOf({ ticker: '603986', family: 'stock' })).toEqual({ board: 'main', settle: 't1' });
    expect(ashareTagsOf({ ticker: '688981', family: 'stock' })).toEqual({ board: 'star', settle: 't1' });
    expect(ashareTagsOf({ ticker: '689009' })).toEqual({ board: 'star', settle: 't1' });
  });

  it('深市主板与创业板', () => {
    expect(ashareTagsOf({ ticker: '000001', family: 'stock' })).toEqual({ board: 'main', settle: 't1' });
    expect(ashareTagsOf({ ticker: '002594' })).toEqual({ board: 'main', settle: 't1' });
    expect(ashareTagsOf({ ticker: '300750', family: 'stock' })).toEqual({ board: 'chinext', settle: 't1' });
    expect(ashareTagsOf({ ticker: '301308' })).toEqual({ board: 'chinext', settle: 't1' });
  });

  it('北交所按 43/83/87/92 段', () => {
    expect(ashareTagsOf({ ticker: '920593' })).toEqual({ board: 'bse', settle: 't1' });
    expect(ashareTagsOf({ ticker: 'bj430047' })).toEqual({ board: 'bse', settle: 't1' });
    expect(ashareTagsOf({ ticker: '831010' })).toEqual({ board: 'bse', settle: 't1' });
    expect(ashareTagsOf({ ticker: '870299' })).toEqual({ board: 'bse', settle: 't1' });
  });

  it('显式交易所前缀与后缀都能识别', () => {
    expect(ashareTagsOf({ ticker: 'sh600519' })).toEqual({ board: 'main', settle: 't1' });
    expect(ashareTagsOf({ ticker: 'SZ300750' })).toEqual({ board: 'chinext', settle: 't1' });
    expect(ashareTagsOf({ ticker: '600519.SH' })).toEqual({ board: 'main', settle: 't1' });
    // Yahoo 的上交所后缀。
    expect(ashareTagsOf({ ticker: '600519.SS' })).toEqual({ board: 'main', settle: 't1' });
  });

  it('指数不是可交易标的,不给标签', () => {
    expect(ashareTagsOf({ ticker: 'sh000001' })).toEqual({});
    expect(ashareTagsOf({ ticker: 'sz399006' })).toEqual({});
    expect(ashareTagsOf({ ticker: 'sh000300' })).toEqual({});
  });

  it('场内基金按代码段与名称判交收', () => {
    expect(ashareTagsOf({ ticker: '510300', family: 'etf' })).toEqual({ settle: 't1' });
    expect(ashareTagsOf({ ticker: '513100', family: 'etf' })).toEqual({ settle: 't0' });
    expect(ashareTagsOf({ ticker: '511010', family: 'etf' })).toEqual({ settle: 't0' });
    expect(ashareTagsOf({ ticker: '518880', family: 'etf' })).toEqual({ settle: 't0' });
    // 深市 159 段混在一起,只能看名称。
    expect(ashareTagsOf({ ticker: '159915', name: '创业板ETF易方达', family: 'etf' })).toEqual({ settle: 't1' });
    expect(ashareTagsOf({ ticker: '159920', name: '恒生ETF', family: 'etf' })).toEqual({ settle: 't0' });
    expect(ashareTagsOf({ ticker: '159934', name: '黄金ETF', family: 'etf' })).toEqual({ settle: 't0' });
    expect(ashareTagsOf({ ticker: '159509', name: '纳指科技ETF' })).toEqual({ settle: 't0' });
    // 名称缺席按 T+1,不猜。
    expect(ashareTagsOf({ ticker: '159999' })).toEqual({ settle: 't1' });
  });

  it('非 A 股与判不出的写法一律不给标签', () => {
    expect(ashareTagsOf({ ticker: 'BTC/USDT', family: 'spot' })).toEqual({});
    expect(ashareTagsOf({ ticker: 'AAPL', family: 'stock' })).toEqual({});
    expect(ashareTagsOf({ ticker: 'hk00700' })).toEqual({});
    expect(ashareTagsOf({ ticker: '00700' })).toEqual({});
    // 沪/深 B 股不是这两类标签的适用对象。
    expect(ashareTagsOf({ ticker: '900901' })).toEqual({});
    expect(ashareTagsOf({ ticker: '200002' })).toEqual({});
    // 声明成非股票家族时,代码段再怎么像也不给。
    expect(ashareTagsOf({ ticker: '600519', family: 'perp' })).toEqual({});
  });
});
