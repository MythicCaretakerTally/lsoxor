/**
 * `sse:dragon-tiger`：从官方「每日交易信息」纯文本里按行解析上榜证券与营业部席位。
 *
 * fixture 是 2026-12-03 的真实响应（裁掉三、四两个小节，保留 一/五/六 与页脚），
 * 所以断言直接对着交易所原文，不是对着自造的样例。
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { dragonTigerUrl, parseDragonTiger, sseDatasets } from '../src/host/datasets.ts';
import { DRAGON_TIGER_DATASET } from '../src/shared/datasets.ts';

/** 真实响应裁剪版（2026-12-03）。 */
const FIXTURE = JSON.parse(
  readFileSync(new URL('./fixtures/dragon-tiger-20261203.json', import.meta.url), 'utf8'),
) as unknown;

function provider(now?: () => number): DatasetProvider {
  const found = sseDatasets(now === undefined ? {} : { now }).find((one) => one.id === DRAGON_TIGER_DATASET);
  if (found === undefined) throw new Error('没有 sse:dragon-tiger');
  return found;
}

function read(port: EgressPort, params: Record<string, unknown> = {}, now?: () => number): Promise<unknown> {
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

const payloadOf = (body: unknown, date = '2026-12-03') => parseDragonTiger(body, date);

/** 上游是 JSONP：`cb({...})`。核心的 fetchJson 对非 JSON 响应保留原文。 */
function jsonp(body: unknown): string {
  return `cb(${JSON.stringify(body)})`;
}

describe('parseDragonTiger', () => {
  it('按小节标题给出上榜原因，板块与指标列名取自小节内的表头', () => {
    const payload = payloadOf(FIXTURE)!;
    expect(payload.date).toBe('2026-12-03');
    const first = payload.rows.find((one) => one.code === '600212');
    expect(first).toMatchObject({
      name: '绿能慧充',
      reason: '有价格涨跌幅限制的日收盘价格涨幅偏离值达到7%的前五只证券',
      board: 'A股',
      metricLabel: '偏离值%',
      metricValue: 10.2,
      volume: 8634200,
      amountWan: 3577.92,
    });
  });

  it('营业部席位挂在正确的证券上（买入与卖出各前五）', () => {
    const payload = payloadOf(FIXTURE)!;
    const first = payload.rows.find((one) => one.code === '600212')!;
    expect(first.buySeats).toHaveLength(5);
    expect(first.buySeats?.[0]).toEqual({
      name: '开源证券股份有限公司西安太华路证券营业部',
      amount: 8_351_868,
    });
    expect(first.sellSeats).toHaveLength(5);
    expect(first.sellSeats?.[0]).toEqual({ name: '沪股通专用', amount: 1_468_471 });
  });

  it('「连续三个交易日」小节多出异常期间列，指标列名是累计偏离值%', () => {
    const payload = payloadOf(FIXTURE)!;
    const row = payload.rows.find((one) => one.code === '600340');
    expect(row).toMatchObject({
      reason: '非S证券连续三个交易日内收盘价格涨幅偏离值累计达到20%的证券',
      metricLabel: '累计偏离值%',
      period: '12.01-12.03',
    });
    expect(row?.metricValue).toBeCloseTo(22.71, 2);
  });

  it('空小节（无涨跌幅限制首个交易日没有证券）不产生行', () => {
    const payload = payloadOf(FIXTURE)!;
    expect(payload.rows.some((one) => one.reason.includes('无价格涨跌幅限制'))).toBe(false);
  });

  it('非交易日返回 undefined；dateTx 不符是 upstream-error', () => {
    expect(payloadOf({ isTradeDate: false, fileContents: null })).toBeUndefined();
    expect(() => payloadOf({ isTradeDate: true, dateTx: '2026-12-02', fileContents: [] }, '2026-12-03'))
      .toThrow(/2026-12-03/);
    expect(() => payloadOf({ isTradeDate: true, fileContents: 'oops' })).toThrow(/fileContents/);
  });
});

describe('sse:dragon-tiger', () => {
  it('缺省往回找：非交易日继续退，命中后返回那天的载荷', async () => {
    // 北京时间 2026-12-05 10:00（周六）
    const saturday = Date.parse('2026-12-05T02:00:00Z');
    const { port, urls } = routedPort((url) => {
      if (url.includes('dateTx=2026-12-03')) return { body: jsonp(FIXTURE) };
      return { body: jsonp({ isTradeDate: false, fileContents: null, dateTx: url.split('dateTx=')[1] ?? '' }) };
    });
    const payload = await read(port, {}, () => saturday) as { date: string; rows: unknown[] };
    expect(payload.date).toBe('2026-12-03');
    expect(urls.some((one) => one.includes('dateTx=2026-12-05'))).toBe(true);
    expect(urls.some((one) => one.includes('dateTx=2026-12-03'))).toBe(true);
  });

  it('ticker 只回那一只；limit 截断；两页都没有是 not-covered', async () => {
    const { port } = routedPort(() => ({ body: jsonp(FIXTURE) }));
    const one = await read(port, { date: '2026-12-03', ticker: '600212' }) as {
      rows: Array<{ code: string }>;
    };
    expect(one.rows).toHaveLength(1);
    expect(one.rows[0]?.code).toBe('600212');

    const limited = await read(port, { date: '2026-12-03', limit: 2 }) as { rows: unknown[] };
    expect(limited.rows).toHaveLength(2);

    const empty = routedPort(() => ({ body: jsonp({ isTradeDate: false, fileContents: null }) }));
    expect(await codeOf(read(empty.port, { date: '2026-12-05' }))).toBe('not-covered');
  });

  it('ticker / limit / date 不合法是 bad-args', async () => {
    const { port } = routedPort(() => ({ body: jsonp(FIXTURE) }));
    expect(await codeOf(read(port, { ticker: '60021' }))).toBe('bad-args');
    expect(await codeOf(read(port, { limit: 0 }))).toBe('bad-args');
    expect(await codeOf(read(port, { limit: 201 }))).toBe('bad-args');
    expect(await codeOf(read(port, { date: '2026/12/03' }))).toBe('bad-args');
  });

  it('URL 形状', () => {
    const url = dragonTigerUrl('2026-12-03');
    expect(url).toContain('showTradePublicFile.do?');
    expect(url).toContain('dateTx=2026-12-03');
    expect(url).toContain('jsonCallBack=cb');
  });
});
