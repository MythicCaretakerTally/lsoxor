import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DAILY_ENDPOINT,
  DAILY_REFERER,
  FUTURES_DAILY_DATASET,
  MAX_BYTES,
  OPTION_DAILY_DATASET,
} from '../src/shared/datasets.ts';
import { dateOf, gfexDatasets, shanghaiToday } from '../src/host/datasets.ts';
import { futuresDay, idleDay, optionDay } from './fixtures.ts';

/** 一次出站请求。 */
interface Call {
  readonly url: string;
  readonly init?: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  };
}

/** 假出站面：固定应答，把每次请求记下来。 */
function portOf(body: unknown, calls: Call[], status = 200): EgressPort {
  return {
    async fetchJson(url: string, init?: Call['init']) {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      return { status, body };
    },
  } as unknown as EgressPort;
}

/** 取某个 dataset。 */
function datasetOf(id: string, options: Parameters<typeof gfexDatasets>[0] = {}): DatasetProvider {
  const found = gfexDatasets(options).find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 ${id}`);
  return found;
}

/** 缺省时钟：北京时间 2026-12-04 12:00。 */
const NOW = (): number => Date.parse('2026-12-04T04:00:00Z');

describe('请求', () => {
  it('POST 表单，带 trade_date / trade_type 与 Referer', async () => {
    const calls: Call[] = [];
    await datasetOf(FUTURES_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-12-04' }, port: portOf(futuresDay(), calls), signal: new AbortController().signal,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(DAILY_ENDPOINT);
    expect(calls[0]?.url).toBe('http://www.gfex.com.cn/u/interfacesWebTiDayQuotes/loadList');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBe('trade_date=20261204&trade_type=0');
    expect(calls[0]?.init?.headers?.['referer']).toBe(DAILY_REFERER);
  });

  it('期权那条腿用 trade_type=1', async () => {
    const calls: Call[] = [];
    await datasetOf(OPTION_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-12-04' }, port: portOf(optionDay(), calls), signal: new AbortController().signal,
    });
    expect(calls[0]?.init?.body).toBe('trade_date=20261204&trade_type=1');
  });

  it('不填 date 就请求北京时间今天', async () => {
    const calls: Call[] = [];
    const payload = await datasetOf(FUTURES_DAILY_DATASET, { now: NOW }).read({
      params: {}, port: portOf(futuresDay(), calls), signal: new AbortController().signal,
    }) as { date: string };
    expect(calls[0]?.init?.body).toBe('trade_date=20261204&trade_type=0');
    expect(payload.date).toBe('2026-12-04');
  });
});

describe('日期', () => {
  it('上海时区的今天不跟着进程时区跑', () => {
    // 2026-12-04T16:30:00Z = 北京时间 2026-12-05 00:30
    expect(shanghaiToday(Date.parse('2026-12-04T16:30:00Z'))).toBe('2026-12-05');
    expect(shanghaiToday(Date.parse('2026-12-04T15:30:00Z'))).toBe('2026-12-04');
  });

  it('坏日期是 bad-args，且一次上游都不打', async () => {
    for (const date of ['2026-02-30', '20261204', '2026-12-4', '']) {
      expect(() => dateOf({ date }, NOW())).toThrow(/date 必须是 YYYY-MM-DD/);
    }
    const calls: Call[] = [];
    await expect(datasetOf(FUTURES_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-02-30' }, port: portOf(futuresDay(), calls), signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toHaveLength(0);
  });
});

describe('载荷', () => {
  it('期货：一行一个合约，剔除小计与总计', async () => {
    const payload = await datasetOf(FUTURES_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-12-04' }, port: portOf(futuresDay(), []), signal: new AbortController().signal,
    }) as { date: string; total: number; rows: Array<{ symbol: string }> };
    expect(payload.date).toBe('2026-12-04');
    expect(payload.total).toBe(3);
    expect(payload.rows.map((one) => one.symbol)).toEqual(['ps2612', 'ps2701', 'si2612']);
  });

  it('期权：合约代码、标的与 Delta 都在', async () => {
    const payload = await datasetOf(OPTION_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-12-04' }, port: portOf(optionDay(), []), signal: new AbortController().signal,
    }) as { total: number; rows: Array<Record<string, unknown>> };
    expect(payload.total).toBe(3);
    expect(payload.rows[1]).toMatchObject({
      symbol: 'ps2701-C-30500', underlying: 'ps2701', right: 'call', strike: 30500, delta: 0.988996,
    });
  });

  it('非交易日返回空表，不报错也不往回找', async () => {
    const calls: Call[] = [];
    const payload = await datasetOf(FUTURES_DAILY_DATASET, { now: () => Date.parse('2026-12-05T04:00:00Z') }).read({
      params: {}, port: portOf(idleDay(), calls), signal: new AbortController().signal,
    }) as { date: string; total: number; rows: unknown[] };
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init?.body).toBe('trade_date=20261205&trade_type=0');
    expect(payload).toEqual({ date: '2026-12-05', total: 0, rows: [] });
  });

  it('两个面都声明了能装下全表的载荷上限', () => {
    expect(datasetOf(FUTURES_DAILY_DATASET).maxBytes).toBe(MAX_BYTES);
    expect(datasetOf(OPTION_DAILY_DATASET).maxBytes).toBe(MAX_BYTES);
    expect(MAX_BYTES).toBeGreaterThan(1.4 * 1024 * 1024);
  });
});

describe('失败分类', () => {
  it('429 是 rate-limited', async () => {
    await expect(datasetOf(FUTURES_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-12-04' }, port: portOf('', [], 429), signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('5xx 是 upstream-error', async () => {
    await expect(datasetOf(FUTURES_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-12-04' }, port: portOf('', [], 503), signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('上游 code 不是 "0" 是 upstream-error，不折成空表', async () => {
    const body = futuresDay();
    body['code'] = '1';
    await expect(datasetOf(FUTURES_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-12-04' }, port: portOf(body, []), signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('回显的交易日与请求不符是 upstream-error', async () => {
    const body = futuresDay();
    body['param'] = { trade_date: ['20261203'], trade_type: ['0'] };
    await expect(datasetOf(FUTURES_DAILY_DATASET, { now: NOW }).read({
      params: { date: '2026-12-04' }, port: portOf(body, []), signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });
});
