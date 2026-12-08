// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { GfexError, futuresOf, optionOf, parseDailyResponse, type GfexRow } from '../src/host/parse.ts';
import { futuresDay, idleDay, optionDay } from './fixtures.ts';

/** 取一个请求标识。 */
const FUTURES_REQUEST = { ymd: '20261204', tradeType: 0 } as const;

/** 取第 N 行（夹具固定）。 */
function rowAt(rows: readonly GfexRow[], index: number): GfexRow {
  const row = rows[index];
  if (row === undefined) throw new Error(`夹具没有第 ${index} 行`);
  return row;
}

/** 改夹具里的第一行。 */
function firstRow(body: Record<string, unknown>): Record<string, unknown> {
  const data = body['data'] as Record<string, unknown>[];
  const row = data[0];
  if (row === undefined) throw new Error('夹具没有行');
  return row;
}

describe('信封', () => {
  it('非对象响应是 upstream-error', () => {
    expect(() => parseDailyResponse('<html></html>', FUTURES_REQUEST)).toThrow(/不是 JSON 对象/);
  });

  it('code 不是 "0" 是 upstream-error，并带上上游的 msg', () => {
    const body = futuresDay();
    body['code'] = '-1';
    body['msg'] = '参数错误';
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(/参数错误/);
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(GfexError);
  });

  it('param 回显的交易日与请求不符是 upstream-error', () => {
    const body = futuresDay();
    body['param'] = { trade_date: ['20261203'], trade_type: ['0'] };
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(/回显的交易日/);
  });

  it('param 回显的 trade_type 与请求不符是 upstream-error', () => {
    const body = futuresDay();
    body['param'] = { trade_date: ['20261204'], trade_type: ['1'] };
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(/回显的却是/);
  });

  it('没有 param 回显是 upstream-error', () => {
    const body = futuresDay();
    delete body['param'];
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(/没有回显请求参数/);
  });

  it('data 不是数组是 upstream-error', () => {
    const body = futuresDay();
    body['data'] = {};
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(/data 不是数组/);
  });
});

describe('行', () => {
  it('剔除「小计」「总计」，只剩合约行', () => {
    const rows = parseDailyResponse(futuresDay(), FUTURES_REQUEST);
    expect(rows).toHaveLength(3);
    expect(rows.map((one) => one['delivMonth'])).toEqual(['2612', '2701', '2612']);
  });

  it('非交易日只有总计行，结果是空数组', () => {
    expect(parseDailyResponse(idleDay(), { ymd: '20261205', tradeType: 0 })).toEqual([]);
  });

  it('空 data 也是空数组', () => {
    const body = futuresDay();
    body['data'] = [];
    expect(parseDailyResponse(body, FUTURES_REQUEST)).toEqual([]);
  });

  it('合约行缺 delivMonth 是 upstream-error，不折成「非交易日」', () => {
    const body = futuresDay();
    delete firstRow(body)['delivMonth'];
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(/缺 delivMonth/);
  });

  it('合约行缺 varietyOrder 是 upstream-error', () => {
    const body = futuresDay();
    delete firstRow(body)['varietyOrder'];
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(/缺 varietyOrder/);
  });

  it('不是对象的行是 upstream-error', () => {
    const body = futuresDay();
    (body['data'] as unknown[]).push(1);
    expect(() => parseDailyResponse(body, FUTURES_REQUEST)).toThrow(/不是对象的行/);
  });
});

describe('期货行', () => {
  it('品种 + 交割年月拼成合约代码，结算价来自 clearPrice / lastClear', () => {
    const quote = futuresOf(rowAt(parseDailyResponse(futuresDay(), FUTURES_REQUEST), 1));
    expect(quote).toMatchObject({
      symbol: 'ps2701',
      product: 'ps',
      deliveryMonth: '2701',
      open: 33100,
      high: 33350,
      low: 32635,
      close: 32900,
      settle: 32940,
      prevSettle: 33445,
      volume: 29486,
      openInterest: 60481,
      openInterestChange: -2404,
    });
  });

  it('成交额从万元换算成元', () => {
    const row = rowAt(parseDailyResponse(futuresDay(), FUTURES_REQUEST), 1);
    expect(futuresOf(row).turnover).toBe(2914110225);
  });

  it('价格为 0 折成 null，成交量为 0 保留 0', () => {
    const quote = futuresOf(rowAt(parseDailyResponse(futuresDay(), FUTURES_REQUEST), 0));
    expect(quote).toMatchObject({ symbol: 'ps2612', open: null, high: null, low: null, close: 33000, volume: 0 });
    expect(quote.openInterest).toBe(655);
  });

  it('数值列出现字符串是 upstream-error', () => {
    const body = futuresDay();
    firstRow(body)['volumn'] = '0';
    expect(() => futuresOf(rowAt(parseDailyResponse(body, FUTURES_REQUEST), 0))).toThrow(/volumn 不是数字/);
  });
});

describe('期权行', () => {
  it('拆出标的、方向、行权价与 Delta', () => {
    const rows = parseDailyResponse(optionDay(), { ymd: '20261204', tradeType: 1 });
    expect(optionOf(rowAt(rows, 1))).toMatchObject({
      symbol: 'ps2701-C-30500',
      product: 'ps',
      underlying: 'ps2701',
      right: 'call',
      strike: 30500,
      open: 2430,
      settle: 2444,
      prevSettle: 2960,
      volume: 52,
      delta: 0.988996,
      impliedVolatility: 0.4213,
    });
  });

  it('看跌的方向是 put，负 Delta 原样保留', () => {
    const rows = parseDailyResponse(optionDay(), { ymd: '20261204', tradeType: 1 });
    expect(optionOf(rowAt(rows, 2))).toMatchObject({ right: 'put', delta: -0.001533, strike: 27000 });
  });

  it('上游没给 impliedVolatility 时载荷里就没有这个键', () => {
    const rows = parseDailyResponse(optionDay(), { ymd: '20261204', tradeType: 1 });
    expect(optionOf(rowAt(rows, 0))).not.toHaveProperty('impliedVolatility');
  });

  it('期权合约代码解析不了是 upstream-error', () => {
    const body = optionDay();
    firstRow(body)['delivMonth'] = 'ps2701';
    const rows = parseDailyResponse(body, { ymd: '20261204', tradeType: 1 });
    expect(() => optionOf(rowAt(rows, 0))).toThrow(/解析不了/);
  });
});
