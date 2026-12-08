/**
 * 东财湖驱动：只回填 `etf` 日线、只存已收线的 bar、目录与图表同一份来源。
 * @module tests/lake
 */

import { describe, expect, it } from 'vitest';
import type { BarRequest, FetchJson } from 'dsh-invest';
import { marketOfDriver } from '../../../packages/dsh-invest/src/host/lake/market.ts';
import { createEastmoneyEtfDriver, eastmoneyDailyUrl } from '../src/host/lake.ts';

/** 东财 K 线的列序：date, open, close, high, low, volume, amount。 */
function row(date: string, open = '1.000', close = '1.010', high = '1.020', low = '0.990', volume = '1000'): string {
  return `${date},${open},${close},${high},${low},${volume},1020.5`;
}

/** 一页目录：clist 的 `f12/f13/f14`。 */
function catalogHttp(): FetchJson {
  return async () => ({
    status: 200,
    body: {
      rc: 0,
      data: {
        total: 2,
        diff: [
          { f12: '510050', f13: 1, f14: '上证50ETF' },
          { f12: '159915', f13: 0, f14: '创业板ETF' },
        ],
      },
    },
  });
}

/** 固定响应的出站面，记下 URL。 */
function klineHttp(klines: string[]): { fetchJson: FetchJson; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fetchJson: async (url) => {
      calls.push(url);
      return { status: 200, body: { rc: 0, data: { klines } } };
    },
  };
}

const NOW = Date.parse('2026-11-18T20:00:00+08:00');

const request: BarRequest = {
  venue: 'eastmoney.sh.etf',
  marketType: 'etf',
  symbol: '510050',
  kind: 'trade',
  tf: '1d',
  from: Date.parse('2026-11-16T00:00:00Z'),
  to: Date.parse('2026-11-19T00:00:00Z'),
  limit: 100,
};

describe('createEastmoneyEtfDriver', () => {
  it('声明 eastmoney / etf / trade / 日线，权重保守', () => {
    const driver = createEastmoneyEtfDriver('eastmoney.sh.etf', catalogHttp(), () => NOW);
    expect(driver.id).toBe('eastmoney.sh.etf');
    expect(driver.marketTypes).toEqual(['etf']);
    expect(driver.kinds).toEqual(['trade']);
    // 湖只回填日线；/markets 从这里读周期。
    expect(driver.timeframes).toEqual(['1d']);
    expect(marketOfDriver(driver, 'etf').timeframes).toEqual(['1d']);
    expect(driver.limits.weightPerMinute).toBe(30);
  });

  it('同一代码在不同 venue 的 lake 身份不串', async () => {
    const sh = await createEastmoneyEtfDriver('eastmoney.sh.etf', catalogHttp(), () => NOW).listInstruments();
    const sz = await createEastmoneyEtfDriver('eastmoney.sz.etf', catalogHttp(), () => NOW).listInstruments();
    expect(sh[0]).toMatchObject({ venue: 'eastmoney.sh.etf', marketType: 'etf', symbol: '510050' });
    expect(sz[0]).toMatchObject({ venue: 'eastmoney.sz.etf', marketType: 'etf', symbol: '159915' });
    expect(sh[0]!.venue).not.toBe(sz[0]!.venue);
  });

  it('目录 → instrument.json：代码段即标的，带中文名与三位小数 tickSize', async () => {
    const files = await createEastmoneyEtfDriver('eastmoney.sh.etf', catalogHttp(), () => NOW).listInstruments();
    // 单 venue 只收本市场代码；深市 159915 属于 eastmoney.sz。
    expect(files.map((one) => one.symbol)).toEqual(['510050']);
    expect(files[0]).toMatchObject({
      venue: 'eastmoney.sh.etf',
      marketType: 'etf',
      name: '上证50ETF',
      status: 'TRADING',
      tickSize: 0.001,
    });
  });

  it('日线请求带 secid / klt=101 / fqt=1 与上海日期区间', () => {
    const url = eastmoneyDailyUrl('510050', 1, Date.parse('2026-11-16T00:00:00Z'), Date.parse('2026-11-19T00:00:00Z'), 100);
    expect(url).toContain('secid=1.510050');
    expect(url).toContain('klt=101');
    expect(url).toContain('fqt=1');
    expect(url).toContain('beg=20261116');
    expect(url).toContain('end=20261119');
  });

  it('只回已收线的 bar：当天 15:00 之后入库，之前丢掉', async () => {
    const { fetchJson } = klineHttp([
      row('2026-11-16'),
      row('2026-11-17'),
      row('2026-11-18'),
      row('2026-11-19'), // 未来
    ]);
    const early = await createEastmoneyEtfDriver('eastmoney.sh.etf', fetchJson, () => Date.parse('2026-11-18T10:00:00+08:00'))
      .fetchBars(request);
    expect(early.records.map((one) => new Date(one.eventTime).toISOString().slice(0, 10)))
      .toEqual(['2026-11-16', '2026-11-17']);

    const late = await createEastmoneyEtfDriver('eastmoney.sh.etf', fetchJson, () => Date.parse('2026-11-18T15:30:00+08:00'))
      .fetchBars(request);
    expect(late.records).toHaveLength(3);
    // nextFrom 指向下一根（11-19）的 00:00 UTC。
    expect(late.nextFrom).toBe(Date.parse('2026-11-19T00:00:00Z'));
  });

  it('按请求区间裁掉区间外的行', async () => {
    const { fetchJson } = klineHttp([row('2026-11-10'), row('2026-11-17')]);
    const page = await createEastmoneyEtfDriver('eastmoney.sh.etf', fetchJson, () => NOW).fetchBars(request);
    expect(page.records).toHaveLength(1);
    expect(page.records[0]!.close).toBe(1.01);
  });

  it('非日线 / 非 trade / 非场内基金代码都抛可读错误', async () => {
    const { fetchJson } = klineHttp([row('2026-11-17')]);
    const driver = createEastmoneyEtfDriver('eastmoney.sh.etf', fetchJson, () => NOW);
    await expect(driver.fetchBars({ ...request, tf: '1h' })).rejects.toThrow(/只支持日线/);
    await expect(driver.fetchBars({ ...request, kind: 'funding' as never })).rejects.toThrow(/只支持 trade/);
    await expect(driver.fetchBars({ ...request, symbol: '301348' })).rejects.toThrow(/不是场内基金代码/);
  });

  it('HTTP 429 / 5xx / 网络错误折成 rate-limit / transient', async () => {
    const driver = createEastmoneyEtfDriver('eastmoney.sh.etf', async () => ({ status: 429, body: null }), () => NOW);
    await expect(driver.fetchBars(request)).rejects.toThrow(/HTTP 429/);
    expect(driver.classifyError(new Error('东方财富日线返回 HTTP 429。'))).toMatchObject({ kind: 'rate-limit' });
    expect(driver.classifyError(new Error('东方财富日线返回 HTTP 502。'))).toMatchObject({ kind: 'transient' });
    expect(driver.classifyError(new Error('fetch failed'))).toMatchObject({ kind: 'transient' });
    expect(driver.classifyError(new Error('东方财富 K 线缺 data.klines 数组。'))).toMatchObject({ kind: 'fatal' });
  });
});
