// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `sse:margin-trading`：分页、字段映射（融券余额为 null 不是 0）、排序与「往回找交易日」。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { marginUrl, parseMarginPage, sseDatasets } from '../src/host/datasets.ts';
import { MARGIN_TRADING_DATASET } from '../src/shared/datasets.ts';

/** 一行两融明细。 */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    opDate: '20261203',
    stockCode: '510050',
    securityAbbr: '50ETF',
    rzye: 1423618660,
    rzmre: 31414057,
    rzche: 23415264,
    rqyl: 20071820,
    rqmcl: 7502600,
    rqchl: 3273500,
    rqylje: null,
    ...overrides,
  };
}

/** 数据中心的一页响应。 */
function pageOf(rows: readonly Record<string, unknown>[], total = rows.length): unknown {
  return { pageHelp: { total, data: rows, pageNo: 1, pageSize: 2000 } };
}

function provider(now?: () => number): DatasetProvider {
  const found = sseDatasets(now === undefined ? {} : { now }).find((one) => one.id === MARGIN_TRADING_DATASET);
  if (found === undefined) throw new Error('没有 sse:margin-trading');
  return found;
}

function read(
  port: EgressPort,
  params: Record<string, unknown> = {},
  now?: () => number,
): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider(now).read(ctx);
}

function routedPort(resolve: (url: string) => { status?: number; body: unknown }): {
  port: EgressPort;
  urls: string[];
} {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        const { status = 200, body } = resolve(url);
        return { status, body };
      },
    } as unknown as EgressPort,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('parseMarginPage', () => {
  it('字段映射：融券余额缺失是 null，不是 0', () => {
    const parsed = parseMarginPage(pageOf([row()]), '2026-12-03', 1);
    expect(parsed.total).toBe(1);
    expect(parsed.rows[0]).toEqual({
      code: '510050',
      name: '50ETF',
      marginBalance: 1423618660,
      marginBuy: 31414057,
      marginRepay: 23415264,
      shortVolume: 20071820,
      shortSellVolume: 7502600,
      shortRepayVolume: 3273500,
      shortBalance: null,
    });
  });

  it('交易日与请求不符是 upstream-error', () => {
    expect(() => parseMarginPage(pageOf([row({ opDate: '20261202' })]), '2026-12-03', 1))
      .toThrow(/2026-12-03/);
  });

  it('缺融资余额 / 代码坏是 upstream-error', () => {
    expect(() => parseMarginPage(pageOf([row({ rzye: null })]), '2026-12-03', 1)).toThrow(/融资余额/);
    expect(() => parseMarginPage(pageOf([row({ stockCode: '51005' })]), '2026-12-03', 1)).toThrow(/6 位/);
  });

  it('pageHelp 不完整是 upstream-error', () => {
    expect(() => parseMarginPage({}, '2026-12-03', 1)).toThrow(/pageHelp/);
  });
});

describe('sse:margin-trading', () => {
  it('缺省往回找：非交易日 total=0 就继续退', async () => {
    // 北京时间 2026-12-05 10:00（周六）
    const saturday = Date.parse('2026-12-05T02:00:00Z');
    const { port, urls } = routedPort((url) => {
      const day = /detailsDate=(\d{8})/u.exec(url)?.[1] ?? '';
      return { body: pageOf(day === '20261204' ? [row({ opDate: '20261204' })] : [], day === '20261204' ? 1 : 0) };
    });
    const payload = await read(port, {}, () => saturday) as { date: string; rows: unknown[] };
    expect(payload.date).toBe('2026-12-04');
    expect(urls[0]).toContain('detailsDate=20261205');
    expect(urls[1]).toContain('detailsDate=20261204');
  });

  it('按 total 翻页，行数对不上自报总数是 upstream-error', async () => {
    // 服务端把单页压到 2000，所以 2001 行才是两页。
    const first = Array.from({ length: 2000 }, (_, at) => row({
      stockCode: String(600_000 + at).slice(0, 6),
      securityAbbr: `S${String(at)}`,
    }));
    const { port, urls } = routedPort((url) => {
      const page = Number(/pageHelp\.pageNo=(\d+)/u.exec(url)?.[1] ?? '1');
      return { body: pageOf(page === 1 ? first : [row({ stockCode: '510500', securityAbbr: '500ETF' })], 2001) };
    });
    const payload = await read(port, { date: '2026-12-03' }) as { total: number; rows: unknown[] };
    // 载荷只回前 limit 行（缺省 50），但 total 是上游的全市场行数。
    expect(payload.total).toBe(2001);
    expect(payload.rows).toHaveLength(50);
    expect(urls).toHaveLength(2);

    const short = routedPort((url) => {
      const page = Number(/pageHelp\.pageNo=(\d+)/u.exec(url)?.[1] ?? '1');
      return { body: pageOf(page === 1 ? first : [], 2001) };
    });
    expect(await codeOf(read(short.port, { date: '2026-12-03' }))).toBe('upstream-error');
  });

  it('默认按融资余额降序并截到 limit；ticker 只回那一行', async () => {
    const rows = [
      row({ stockCode: '600000', securityAbbr: '浦发银行', rzye: 10 }),
      row({ stockCode: '600519', securityAbbr: '贵州茅台', rzye: 90 }),
      row({ stockCode: '601318', securityAbbr: '中国平安', rzye: 50 }),
    ];
    const { port } = routedPort(() => ({ body: pageOf(rows, 3) }));
    const ranked = await read(port, { date: '2026-12-03', limit: 2 }) as {
      rows: Array<{ code: string }>;
    };
    expect(ranked.rows.map((one) => one.code)).toEqual(['600519', '601318']);

    const filtered = await read(port, { date: '2026-12-03', ticker: '601318' }) as {
      rows: Array<{ code: string; name: string }>;
    };
    expect(filtered.rows).toEqual([expect.objectContaining({ code: '601318', name: '中国平安' })]);
  });

  it('limit / ticker 不合法是 bad-args；连休是 not-covered', async () => {
    const { port } = routedPort(() => ({ body: pageOf([row()]) }));
    expect(await codeOf(read(port, { limit: 0 }))).toBe('bad-args');
    expect(await codeOf(read(port, { limit: 101 }))).toBe('bad-args');
    expect(await codeOf(read(port, { ticker: '60051' }))).toBe('bad-args');

    const empty = routedPort(() => ({ body: pageOf([], 0) }));
    expect(await codeOf(read(empty.port, {}))).toBe('not-covered');
  });

  it('URL 形状', () => {
    const url = marginUrl('2026-12-03', 2);
    expect(url).toContain('queryMargin.do?');
    expect(url).toContain('detailsDate=20261203');
    expect(url).toContain('pageHelp.pageNo=2');
    // 服务端按 beginPage/endPage 回页；写死 1 会让第 2 页重复返回第 1 页。
    expect(url).toContain('pageHelp.beginPage=2');
    expect(url).toContain('pageHelp.endPage=2');
  });
});
