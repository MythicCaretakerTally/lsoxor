// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { CzceError, decodeText, numOf, parseFuturesDaily, parseOptionDaily, parseRank, titleDateOf } from '../src/host/parse.ts';
import { gbkBytes } from './gbk.ts';

/** 上游标题行。 */
const TITLE = '\t\t\t\t\t郑州商品交易所期货每日行情表(2026-11-27)';

/** 期货表头（上游用空格把列拉齐，切完要 trim）。 */
const FUTURES_HEADER = '合约代码|昨结算    |今开盘    |最高价    |最低价    |今收盘    |今结算    |涨跌1    |涨跌2    |成交量(手)|持仓量    |增减量    |成交额(万元)|交割结算价';

/** 一条期货行。 */
const AP612 = 'AP612 |6,925.00  |6,959.00  |7,050.00  |6,951.00  |7,009.00  |7,007.00  |84.00    |82.00    |433       |475       |-190      |3,034.06    |';

/** 一条 `小计` 行。 */
const SUMMARY = '小计    |          |          |          |          |          |          |         |         |305,250   |234,634   |-21,775   |1,840,158.44|';

describe('numOf', () => {
  it('去千分位逗号；空串是缺失不是 0', () => {
    expect(numOf('208,042')).toBe(208042);
    expect(numOf('1,307,074.28')).toBe(1307074.28);
    expect(numOf('')).toBeUndefined();
    expect(numOf(undefined)).toBeUndefined();
    expect(numOf('0')).toBe(0);
  });
});

describe('decodeText', () => {
  it('UTF-8 与 GBK 都能解（2017 年的文件是 GBK 而响应头不承认）', () => {
    expect(decodeText(new TextEncoder().encode('合约代码'))).toBe('合约代码');
    expect(decodeText(gbkBytes('合约代码'))).toBe('合约代码');
  });

  it('去掉 BOM', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('合约代码')]);
    expect(decodeText(bytes)).toBe('合约代码');
  });
});

describe('titleDateOf', () => {
  it('从标题里取交易日', () => {
    expect(titleDateOf(TITLE)).toBe('2026-11-27');
    expect(titleDateOf('郑州商品交易所期货持仓排名表(2026-11-27)')).toBe('2026-11-27');
    expect(titleDateOf('没有日期')).toBeUndefined();
  });
});

describe('parseFuturesDaily', () => {
  it('按列序取价量，跳过标题 / 表头 / 小计', () => {
    const rows = parseFuturesDaily([TITLE, FUTURES_HEADER, AP612, SUMMARY].join('\n'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      symbol: 'AP612', product: 'AP', deliveryMonth: '612',
      prevSettle: 6925, open: 6959, high: 7050, low: 6951, close: 7009, settle: 7007,
      volume: 433, openInterest: 475, openInterestChange: -190,
    });
    expect(rows[0]?.turnover).toBe(30340600);
  });

  it('表头变了就报错', () => {
    expect(() => parseFuturesDaily([TITLE, '合约代码|收盘价', 'AP612|7009'].join('\n'))).toThrow(CzceError);
    expect(() => parseFuturesDaily([TITLE, '合约代码|收盘价', 'AP612|7009'].join('\n'))).toThrow(/表头/);
  });

  it('没有表头就不是「没有数据」', () => {
    expect(() => parseFuturesDaily(TITLE)).toThrow(/没有表头/);
  });
});

describe('parseOptionDaily', () => {
  const header = '合约代码  |昨结算    |今开盘    |最高价    |最低价    |今收盘    |今结算    |涨跌1     |涨跌2     |成交量(手)|持仓量    |增减量    |成交额(万元)|DELTA     |隐含波动率|行权量';
  const row = 'AP703C4500|1,214.50  |0.00      |0.00      |0.00      |0.00      |1,212.50  |-2.00     |-2.00     |0         |0         |0         |0.00        |0.9378    |39.33     |0';

  it('多出 DELTA 与隐含波动率两列', () => {
    const rows = parseOptionDaily([TITLE, header, row].join('\n'));
    expect(rows[0]).toMatchObject({ symbol: 'AP703C4500', product: 'AP', underlying: 'AP703', right: 'call', strike: 4500, delta: 0.9378, impliedVolatility: 39.33 });
  });

  it('期货表交给期权解析器是表头变了', () => {
    expect(() => parseOptionDaily([TITLE, FUTURES_HEADER, AP612].join('\n'))).toThrow(/表头/);
  });
});

describe('parseRank', () => {
  const rankHeader = '名次  |会员简称        |交易量（手）|增减量    |会员简称        |持买仓量  |增减量    |会员简称        |持卖仓量  |增减量';
  const productLine = '品种：苹果AP              日期：2026-11-27';
  const contractLine = '合约：AP612              日期：2026-11-27';
  const productRow = '1     |国泰君安（代客）    |76,711      |-36,471   |国泰君安（代客）    |18,160     |-5,206    |国泰君安（代客）    |15,079     |-3,733';
  const contractRow = '1     |中信期货（代客）    |30,000      |-1,000    |中信期货（代客）    |9,000      |-500      |永安期货（代客）    |8,000      |-400';
  const total = '合计  |            |400,706     |-270,826  |            |133,454    |-17,775   |            |';

  it('分段决定粒度：品种段与合约段各归各', () => {
    const rows = parseRank([TITLE, productLine, rankHeader, productRow, total, contractLine, rankHeader, contractRow].join('\n'));
    const product = rows.filter((one) => one.level === 'product');
    const contract = rows.filter((one) => one.level === 'contract');
    expect(product).toHaveLength(3);
    expect(contract).toHaveLength(3);
    expect(product[0]).toMatchObject({ symbol: 'AP', product: 'AP', kind: 'volume', rank: 1, member: '国泰君安（代客）', value: 76711, change: -36471 });
    expect(contract[0]).toMatchObject({ symbol: 'AP612', level: 'contract', member: '中信期货（代客）', value: 30000 });
  });

  it('合计行与表头不进排名', () => {
    const rows = parseRank([TITLE, productLine, rankHeader, productRow, total].join('\n'));
    expect(rows.every((one) => one.rank >= 1)).toBe(true);
    expect(rows.some((one) => one.member === '')).toBe(false);
  });

  it('数据行出现在分段标记之前是上游变了', () => {
    expect(() => parseRank([TITLE, rankHeader, productRow].join('\n'))).toThrow(/分段标记/);
  });

  it('品种行认不出代码是上游变了', () => {
    expect(() => parseRank([TITLE, '品种：苹果              日期：2026-11-27', rankHeader, productRow].join('\n'))).toThrow(/品种行/);
  });
});
