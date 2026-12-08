// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { NorthboundPayload } from '../src/shared/northbound.ts';
import { HkexError, numOf, parseNorthbound, parseTabData } from '../src/host/parse.ts';

/** 真实文件裁剪版（2026-12-03，两条北向通道，活跃股各留前 3 名）。 */
const NORMAL = readFileSync(new URL('./fixtures/northbound-20261203.js', import.meta.url), 'utf8');

/** 公众假期文件（2026-10-01，tradingDay = 0，整表写 `-`，文件带 BOM）。 */
const HOLIDAY = readFileSync(new URL('./fixtures/holiday-20261001.js', import.meta.url), 'utf8');

/** 一天的最小外壳：一条北向通道 + 两张表。 */
function tabOf(options: {
  readonly market?: string;
  readonly date?: string;
  readonly tradingDay?: number;
  readonly turnoverHeader?: readonly string[];
  readonly activeRows?: readonly string[][];
  readonly turnoverRows?: readonly string[];
} = {}): string {
  const turnoverHeader = options.turnoverHeader ?? ['Total Turnover', 'Total Trade Count', 'DQB', 'ETF Turnover'];
  const turnoverRows = options.turnoverRows ?? ['101,104.59', '5,257,273', '999,999,999', '2,257.51'];
  const activeRows = options.activeRows ?? [['1', '600519', '貴州茅台', '2,319,146,737']];
  const tr = (cells: readonly string[]) => ({ td: [cells] });
  return `tabData = ${JSON.stringify([{
    date: options.date ?? '2026-12-03',
    market: options.market ?? 'SSE Northbound',
    tradingDay: options.tradingDay ?? 1,
    content: [
      {
        style: 1,
        table: {
          classname: 'tradingTable',
          schema: [turnoverHeader],
          tr: turnoverRows.map((value) => tr([value])),
        },
      },
      {
        style: 2,
        table: {
          classname: 'top10Table',
          schema: [['Rank', 'Stock Code', 'Stock Name', 'Total Turnover']],
          tr: activeRows.map((row) => tr(row)),
        },
      },
    ],
  }])}`;
}

describe('numOf', () => {
  it('剥千分位，缺失不是 0', () => {
    expect(numOf('2,319,146,737')).toBe(2_319_146_737);
    expect(numOf('-')).toBeUndefined();
    expect(numOf('')).toBeUndefined();
    expect(numOf(undefined)).toBeUndefined();
    expect(numOf('0')).toBe(0);
  });
});

describe('parseTabData', () => {
  it('剥掉 `tabData = ` 外壳，CRLF 也照读', () => {
    const entries = parseTabData(NORMAL);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ market: 'SSE Northbound', tradingDay: 1 });
  });

  it('带 BOM 的文件也能读', () => {
    expect(parseTabData(HOLIDAY)).toHaveLength(2);
  });

  it('外壳不见了是结构变了', () => {
    expect(() => parseTabData('var data = [];')).toThrow(HkexError);
    expect(() => parseTabData('var data = [];')).toThrow(/tabData/);
  });

  it('不是 JSON 字面量就是结构变了', () => {
    expect(() => parseTabData('tabData = [oops];')).toThrow(/JSON/);
    expect(() => parseTabData('tabData = {}')).toThrow(/数组/);
  });
});

describe('parseNorthbound', () => {
  it('只取北向两条，成交额从百万元换成元', () => {
    const payload = parseNorthbound(NORMAL) as NorthboundPayload;
    expect(payload.date).toBe('2026-12-03');
    expect(payload.markets).toEqual([
      { market: 'SSE Northbound', turnover: 101_104_590_000, tradeCount: 5_257_273, etfTurnover: 2_257_510_000 },
      { market: 'SZSE Northbound', turnover: 107_724_280_000, tradeCount: 5_750_441, etfTurnover: 1_889_520_000 },
    ]);
  });

  it('额度余额的 999,999,999 占位不进载荷', () => {
    const payload = parseNorthbound(NORMAL) as NorthboundPayload;
    for (const row of payload.markets) expect(row).not.toHaveProperty('quotaBalance');
  });

  it('活跃股保留上游原文代码与名称，金额是元', () => {
    const payload = parseNorthbound(NORMAL) as NorthboundPayload;
    expect(payload.topActive).toHaveLength(6);
    expect(payload.topActive[0]).toEqual({
      market: 'SSE Northbound',
      rank: 1,
      code: '600519',
      name: '貴州茅台',
      turnover: 2_319_146_737,
    });
  });

  it('假日文件（tradingDay = 0）是「没有数据」，不是错误', () => {
    expect(parseNorthbound(HOLIDAY)).toBeUndefined();
  });

  it('没有北向块的文件也是「没有数据」', () => {
    const southbound = readFileSync(new URL('./fixtures/holiday-20261001.js', import.meta.url), 'utf8')
      .replaceAll('Northbound', 'Southbound');
    expect(parseNorthbound(southbound)).toBeUndefined();
  });

  it('名称里的全角补白去掉', () => {
    const payload = parseNorthbound(tabOf({ activeRows: [['1', '00700', '騰訊控股　　　　', '711,333,320']] })) as NorthboundPayload;
    expect(payload.topActive[0]?.name).toBe('騰訊控股');
  });

  it('表头变了就报错，不按原列序硬解', () => {
    const header = ['Turnover', 'Total Trade Count', 'DQB', 'ETF Turnover'];
    expect(() => parseNorthbound(tabOf({ turnoverHeader: header }))).toThrow(/缺成交额表/);
  });

  it('活跃股行短了是结构变了', () => {
    expect(() => parseNorthbound(tabOf({ activeRows: [['1', '600519']] }))).toThrow(/活跃股表/);
  });

  it('同一天里两个交易日是上游串日', () => {
    const one = tabOf();
    const two = tabOf({ date: '2026-12-02' });
    const merged = `tabData = ${JSON.stringify([...JSON.parse(one.slice('tabData = '.length)), ...JSON.parse(two.slice('tabData = '.length))])}`;
    expect(() => parseNorthbound(merged)).toThrow(/两个交易日/);
  });

  it('tabData 里不是对象就是结构变了', () => {
    expect(() => parseNorthbound('tabData = [1]')).toThrow(/不是对象/);
  });

  it('tradingDay 不是 0/1 就是结构变了，不当成假日跳过', () => {
    expect(() => parseNorthbound(tabOf({ tradingDay: 2 }))).toThrow(/tradingDay/);
  });
});
