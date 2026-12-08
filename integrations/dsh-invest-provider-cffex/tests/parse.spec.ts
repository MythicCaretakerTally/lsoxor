// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { DAILY_HEADER, CffexError, isHtml, numOf, parseDailyCsv, parseRankCsv, rankDayOf } from '../src/host/parse.ts';

const header = DAILY_HEADER.join(',');

/** 一行期货（IF2612）。 */
const IF2612 = 'IF2612,3862,4084.8,3848.6,159665,19062336.108,191400,26347,4075,4058.6,3844,231,214.6,--';

/** 一行期权（HO2612-C-2450）。 */
const HO_CALL = 'HO2612-C-2450,279,375.6,279,61,210.932,75,26,364,377.4,269.4,94.6,108,0.9880';

/** 一行小计：上游每段末尾都有，不能当合约。 */
const SUMMARY = '小计,,,,79639,35853.142,77837,-5963,,,,,,--';

describe('numOf', () => {
  it('空串与 -- 是缺失，不是 0', () => {
    expect(numOf('')).toBeUndefined();
    expect(numOf('--')).toBeUndefined();
    expect(numOf(undefined)).toBeUndefined();
    expect(numOf('0')).toBe(0);
    expect(numOf('-3.2')).toBe(-3.2);
  });
});

describe('isHtml', () => {
  it('认出跟随 302 之后拿到的错误页', () => {
    expect(isHtml('<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html>')).toBe(true);
    expect(isHtml('  \n<html><head></head></html>')).toBe(true);
    expect(isHtml('合约代码,今开盘')).toBe(false);
  });
});

describe('parseDailyCsv', () => {
  it('按合约代码拆成期货与期权，并跳过小计', () => {
    const { futures, options } = parseDailyCsv([header, IF2612, HO_CALL, SUMMARY].join('\n'));
    expect(futures).toHaveLength(1);
    expect(options).toHaveLength(1);
    expect(futures[0]).toMatchObject({ symbol: 'IF2612', product: 'IF', deliveryMonth: '2612', close: 4075, settle: 4058.6 });
    expect(options[0]).toMatchObject({ symbol: 'HO2612-C-2450', underlying: 'HO2612', right: 'call', strike: 2450, delta: 0.988 });
  });

  it('成交额从万元换算成元', () => {
    const { futures } = parseDailyCsv([header, IF2612].join('\n'));
    expect(futures[0]?.turnover).toBe(190623361080);
  });

  it('空列不进载荷（键集合稳定）', () => {
    const { options } = parseDailyCsv([header, 'MO2612-P-6000,,,,,,,,,,,--,,'].join('\n'));
    expect(options[0]).not.toHaveProperty('open');
    expect(options[0]).not.toHaveProperty('delta');
  });

  it('表头变了就报错，不按原列序硬解', () => {
    expect(() => parseDailyCsv(['合约代码,开盘价\nIF2612,1'].join('\n'))).toThrow(CffexError);
    expect(() => parseDailyCsv(['合约代码,开盘价\nIF2612,1'].join('\n'))).toThrow(/表头/);
  });

  it('不认识的合约代码是上游变了，不是「没有数据」', () => {
    expect(() => parseDailyCsv([header, 'weird-code,1'].join('\n'))).toThrow(/不认识的合约代码/);
  });

  it('一页 HTML 是「这天没有文件」', () => {
    expect(() => parseDailyCsv('<!DOCTYPE html><html></html>')).toThrow(/没有日行情/);
  });
});

describe('parseRankCsv', () => {
  const first = '交易日,合约,排名,成交量排名,,,持买单量排名,,,持卖单量排名,,';
  const second = ',,,会员简称,成交量,比上一交易日增减,会员简称,持买单量,比上一交易日增减,会员简称,持卖单量,比上一交易日增减';
  const row = '20261127,IF2612,1,中信期货(代客),62543,32578,国泰君安(代客),30833,6076,中信期货(代客),37081,7186';

  it('一行摊成三个口径', () => {
    const rows = parseRankCsv([first, second, row].join('\n'), 'IF');
    expect(rows.map((one) => one.kind)).toEqual(['volume', 'long', 'short']);
    expect(rows[0]).toMatchObject({ symbol: 'IF2612', product: 'IF', rank: 1, member: '中信期货(代客)', value: 62543, change: 32578 });
    expect(rows[1]).toMatchObject({ kind: 'long', member: '国泰君安(代客)', value: 30833 });
  });

  it('表头变了就报错', () => {
    expect(() => parseRankCsv(['交易日,合约,名次\n20261127,IF2612,1'].join('\n'), 'IF')).toThrow(CffexError);
  });

  it('成员缺失的口径跳过，不产出一行空会员', () => {
    const sparse = '20261127,IF2612,1,中信期货(代客),62543,32578,,,,,,';
    const rows = parseRankCsv([first, second, sparse].join('\n'), 'IF');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe('volume');
  });

  it('期权排名写「合约系列」，粒度要跟着变', () => {
    const optionFirst = '交易日,合约系列,排名,成交量排名,,,持买单量排名,,,持卖单量排名,,';
    const rows = parseRankCsv([optionFirst, second, '20261127,IO2612,1,A,1,2,B,3,4,C,5,6'].join('\n'), 'IO');
    expect(rows.every((one) => one.level === 'series')).toBe(true);
    expect(rows[0]?.symbol).toBe('IO2612');
  });

  it('rankDayOf 取出交易日', () => {
    expect(rankDayOf([first, second, row].join('\n'))).toBe('20261127');
    expect(rankDayOf('')).toBeUndefined();
  });
});
