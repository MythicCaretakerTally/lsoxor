// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `hkex:southbound`：南向表的解析、单位（港元）与「往回找交易日」。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { hkexDatasets } from '../src/host/northbound.ts';
import { HkexError, parseSouthbound } from '../src/host/parse.ts';
import type { SouthboundPayload } from '../src/shared/southbound.ts';

/** 一条南向通道 + 两张表；表头与行都可改，用来钉住「表头不对就报错」。 */
function tabOf(options: {
  readonly market?: string;
  readonly date?: string;
  readonly tradingDay?: number;
  readonly summaryHeader?: readonly string[];
  readonly summaryRows?: readonly string[];
  readonly activeRows?: readonly string[][];
} = {}): string {
  const summaryHeader = options.summaryHeader ?? [
    'Total Turnover', 'Buy Turnover', 'Sell Turnover',
    'Total Trade Count', 'Buy Trade Count', 'Sell Trade Count', 'ETF Turnover',
  ];
  const summaryRows = options.summaryRows ?? [
    '65,747.16', '34,729.03', '31,018.13', '1,573,044', '851,898', '721,146', '1,234.56',
  ];
  const activeRows = options.activeRows ?? [
    ['1', '00700', '騰訊控股', '1,000,000', '900,000', '1,900,000'],
  ];
  const tr = (cells: readonly string[]) => ({ td: [cells] });
  return `tabData = ${JSON.stringify([{
    date: options.date ?? '2026-12-04',
    market: options.market ?? 'SSE Southbound',
    tradingDay: options.tradingDay ?? 1,
    content: [
      {
        style: 1,
        table: {
          classname: 'tradingTable',
          schema: [summaryHeader],
          tr: summaryRows.map((value) => tr([value])),
        },
      },
      {
        style: 2,
        table: {
          classname: 'top10Table',
          schema: [['Rank', 'Stock Code', 'Stock Name', 'Buy Turnover', 'Sell Turnover', 'Total Turnover']],
          tr: activeRows.map((row) => tr(row)),
        },
      },
    ],
  }])}`;
}

function payloadOf(text: string): SouthboundPayload | undefined {
  return parseSouthbound(text);
}

describe('parseSouthbound', () => {
  it('汇总表按百万元 ×100 万；活跃股表是绝对港元（不乘）', () => {
    const payload = payloadOf(tabOf());
    expect(payload?.date).toBe('2026-12-04');
    expect(payload?.markets).toEqual([{
      market: 'SSE Southbound',
      turnover: 65_747_160_000,
      buyTurnover: 34_729_030_000,
      sellTurnover: 31_018_130_000,
      tradeCount: 1_573_044,
      buyTradeCount: 851_898,
      sellTradeCount: 721_146,
      etfTurnover: 1_234_560_000,
    }]);
    expect(payload?.topActive).toEqual([{
      market: 'SSE Southbound',
      rank: 1,
      code: '00700',
      name: '騰訊控股',
      buyTurnover: 1_000_000,
      sellTurnover: 900_000,
      turnover: 1_900_000,
    }]);
  });

  it('只取 Southbound 块；北向块被忽略', () => {
    const text = tabOf().replace('SSE Southbound', 'SSE Southbound')
      .replace('tabData = [', 'tabData = [{"date":"2026-12-04","market":"SSE Northbound","tradingDay":1,"content":[]},');
    expect(payloadOf(text)?.markets).toHaveLength(1);
  });

  it('假日文件（tradingDay=0）返回 undefined，让调用方继续往回找', () => {
    expect(payloadOf(tabOf({ tradingDay: 0 }))).toBeUndefined();
  });

  it('没有南向块时返回 undefined', () => {
    expect(payloadOf('tabData = []')).toBeUndefined();
  });

  it('表头变了是 upstream-error，不错列', () => {
    expect(() => parseSouthbound(tabOf({ summaryHeader: ['Total Turnover', 'Trade Count'] })))
      .toThrow(HkexError);
    expect(() => parseSouthbound(tabOf({ summaryHeader: ['Total Turnover', 'Trade Count'] })))
      .toThrow(/成交额表/);
  });

  it('行数对不上表头是 upstream-error', () => {
    expect(() => parseSouthbound(tabOf({ summaryRows: ['1,000'] }))).toThrow(/行数/);
  });
});

/** 假出站面：按 URL 片段命中，未命中的一律 404（上游对非交易日就是这样）。 */
function portOf(routes: ReadonlyArray<{ match: string; body?: unknown }>, calls: string[] = []): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push(url);
      const hit = routes.find((one) => url.includes(one.match));
      if (hit === undefined) return { status: 404, body: '<!DOCTYPE html><html>404</html>' };
      return { status: 200, body: hit.body };
    },
  } as unknown as EgressPort;
}

function datasetOf(): DatasetProvider {
  const found = hkexDatasets().find((one) => one.id === 'hkex:southbound');
  if (found === undefined) throw new Error('没有 hkex:southbound');
  return found;
}

describe('hkex:southbound', () => {
  it('缺省往回找到最近一个有文件的交易日，并核对日期', async () => {
    const calls: string[] = [];
    const saturday = Date.parse('2026-12-04T18:35:00Z');
    const provider = hkexDatasets({
      now: () => saturday,
      fetch: portOf([{ match: 'daily_20261204c.js', body: tabOf({ date: '2026-12-04' }) }], calls).fetchJson,
    }).find((one) => one.id === 'hkex:southbound')!;
    const payload = await provider.read({
      params: {},
      port: portOf([]),
      signal: new AbortController().signal,
    }) as SouthboundPayload;
    expect(payload.date).toBe('2026-12-04');
    // 北京时间已是 12-05，先试 12-05 再回退到 12-04
    expect(calls.some((url) => url.includes('daily_20261205c.js'))).toBe(true);
    expect(calls.some((url) => url.includes('daily_20261204c.js'))).toBe(true);
  });

  it('文件日期与请求不符是 upstream-error', async () => {
    const provider = hkexDatasets({
      fetch: portOf([{ match: 'daily_20261204c.js', body: tabOf({ date: '2026-12-03' }) }]).fetchJson,
    }).find((one) => one.id === 'hkex:southbound')!;
    await expect(provider.read({
      params: { date: '2026-12-04' },
      port: portOf([]),
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('几天都没有文件是 not-covered', async () => {
    const provider = hkexDatasets({ fetch: portOf([]).fetchJson })
      .find((one) => one.id === 'hkex:southbound')!;
    await expect(provider.read({
      params: { date: '2026-12-04' },
      port: portOf([]),
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'not-covered' });
  });
});
