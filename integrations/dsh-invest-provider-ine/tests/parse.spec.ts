import { describe, expect, it } from 'vitest';
import { ShfeError, numOf, parseDaily, parseOptions, parseRank, reportDayOf } from '../src/host/parse.ts';

/** 一条上期所期货行（官方字段名）。 */
function futuresRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    OPENINTEREST: 80872,
    HIGHESTPRICE: 96770,
    TURNOVER: 2383791.86,
    TASVOLUME: '',
    PRODUCTGROUPID: 'cu',
    PRODUCTCLASS: '1',
    CLOSEPRICE: 95980,
    VOLUME: 50557,
    OPENINTERESTCHG: -14197,
    PRODUCTID: 'cu_f',
    PRODUCTNAME: '铜',
    OPENPRICE: 92050,
    SETTLEMENTPRICE: 94300,
    DELIVERYMONTH: '2612',
    PRESETTLEMENTPRICE: 91610,
    LOWESTPRICE: 91600,
    ...over,
  };
}

/** 一条上期所期权行。 */
function optionRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    INSTRUMENTID: 'cu2701C76000',
    OPENINTEREST: 12,
    HIGHESTPRICE: 500,
    TURNOVER: 6,
    PRODUCTGROUPID: 'cu',
    CLOSEPRICE: 300,
    DELTA: 0.5,
    VOLUME: 2,
    OPENINTERESTCHG: 1,
    STRIKEPRICE: 76000,
    OPTIONSTYPE: '1',
    PRODUCTID: 'cu_o',
    OPENPRICE: 290,
    SETTLEMENTPRICE: 305,
    PRESETTLEMENTPRICE: 299,
    LOWESTPRICE: 280,
    UNDERLYINGINSTRID: 'cu2701',
    ...over,
  };
}

/** 一条排名行。 */
function rankRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    INSTRUMENTID: 'cu2612',
    RANK: 1,
    PARTICIPANTABBR1: '国泰君安',
    CJ1: 15618,
    CJ1_CHG: -4910,
    PARTICIPANTABBR2: '金瑞期货',
    CJ2: 9921,
    CJ2_CHG: -1966,
    PARTICIPANTABBR3: '中信期货',
    CJ3: 8355,
    CJ3_CHG: -1565,
    PRODUCTNAME: '铜',
    ...over,
  };
}

describe('numOf', () => {
  it('空串与缺失是 undefined，不是 0', () => {
    expect(numOf('')).toBeUndefined();
    expect(numOf(undefined)).toBeUndefined();
    expect(numOf(0)).toBe(0);
    expect(numOf('-3.2')).toBe(-3.2);
  });
});

describe('reportDayOf', () => {
  it('取上游的 report_date', () => {
    expect(reportDayOf({ report_date: '20261127' })).toBe('20261127');
    expect(reportDayOf({})).toBeUndefined();
  });
});

describe('parseDaily', () => {
  it('只留上期能源的品种，剔除汇总行与上期所品种', () => {
    const body = {
      o_curinstrument: [
        futuresRow(),
        futuresRow({ PRODUCTGROUPID: 'ag', PRODUCTID: 'ag_f', DELIVERYMONTH: '2612' }),
        // 上期能源：归 provider-ine
        futuresRow({ PRODUCTGROUPID: 'sc', PRODUCTID: 'sc_f', DELIVERYMONTH: '2701' }),
        // TAS：不是可交割合约
        futuresRow({ PRODUCTCLASS: '6', PRODUCTGROUPID: 'sc_tas', PRODUCTID: 'sc_tas', DELIVERYMONTH: '2701' }),
        // 总计行
        futuresRow({ PRODUCTGROUPID: '', PRODUCTID: '总计', DELIVERYMONTH: '' }),
      ],
    };
    const rows = parseDaily(body, 'ine');
    expect(rows.map((row) => row.symbol)).toEqual(['sc2701']);
    expect(rows[0]).toMatchObject({ product: 'sc', deliveryMonth: '2701' });
  });

  it('shfe 那一半不要（铜、白银都不是上期能源的）', () => {
    const body = {
      o_curinstrument: [
        futuresRow(),
        futuresRow({ PRODUCTGROUPID: 'sc', PRODUCTID: 'sc_f', DELIVERYMONTH: '2701' }),
      ],
    };
    expect(parseDaily(body, 'shfe').map((row) => row.symbol)).toEqual(['cu2612']);
  });

  it('成交额从万元换算成元', () => {
    const rows = parseDaily({ o_curinstrument: [futuresRow({ PRODUCTGROUPID: 'sc', PRODUCTID: 'sc_f' })] }, 'ine');
    expect(rows[0]?.turnover).toBe(23837918600);
  });

  it('缺 o_curinstrument 是上游变了', () => {
    expect(() => parseDaily({}, 'ine')).toThrow(ShfeError);
    expect(() => parseDaily({ o_curinstrument: [futuresRow()] }, 'ine')).not.toThrow();
  });
});

describe('parseOptions', () => {
  it('按合约代码取方向与行权价，Delta 保留', () => {
    const rows = parseOptions({ o_curinstrument: [
      optionRow({ INSTRUMENTID: 'sc2701C415', PRODUCTGROUPID: 'sc', UNDERLYINGINSTRID: 'sc2701' }),
      optionRow({ INSTRUMENTID: 'sc2701P415', PRODUCTGROUPID: 'sc', OPTIONSTYPE: '2', UNDERLYINGINSTRID: 'sc2701' }),
    ] }, 'ine');
    expect(rows.map((row) => row.right)).toEqual(['call', 'put']);
    expect(rows[0]).toMatchObject({ symbol: 'sc2701C415', underlying: 'sc2701', strike: 415 });
  });

  it('上期所的期权不要', () => {
    const body = { o_curinstrument: [optionRow({ INSTRUMENTID: 'cu2701C76000', PRODUCTGROUPID: 'cu' })] };
    expect(parseOptions(body, 'ine')).toHaveLength(0);
    expect(parseOptions(body, 'shfe')).toHaveLength(1);
  });

  it('认不出的合约代码跳过（上游混进来的非合约行）', () => {
    expect(parseOptions({ o_curinstrument: [optionRow({ INSTRUMENTID: '总计' })] }, 'ine')).toEqual([]);
  });
});

describe('parseRank', () => {
  it('只留 1–20 名，三个口径摊平', () => {
    const rows = parseRank({ o_cursor: [rankRow({ INSTRUMENTID: 'sc2701' })] }, 'ine');
    expect(rows.map((row) => row.kind)).toEqual(['volume', 'long', 'short']);
    expect(rows[0]).toMatchObject({ symbol: 'sc2701', level: 'contract', rank: 1, member: '国泰君安', value: 15618, change: -4910 });
  });

  it('汇总行（-1 / 0 / 999）不进排名', () => {
    const body = { o_cursor: [rankRow({ RANK: -1 }), rankRow({ RANK: 0 }), rankRow({ RANK: 999 })] };
    expect(parseRank(body, 'ine')).toEqual([]);
  });

  it('品种合计行是 product 粒度，symbol 去掉 all', () => {
    const rows = parseRank({ o_cursor: [rankRow({ INSTRUMENTID: 'scall' })] }, 'ine');
    expect(rows[0]).toMatchObject({ symbol: 'sc', level: 'product', product: 'sc' });
  });

  it('上期所的排名不要', () => {
    const body = { o_cursor: [rankRow({ INSTRUMENTID: 'cu2612' })] };
    expect(parseRank(body, 'ine')).toHaveLength(0);
    expect(parseRank(body, 'shfe')).toHaveLength(3);
  });
});
