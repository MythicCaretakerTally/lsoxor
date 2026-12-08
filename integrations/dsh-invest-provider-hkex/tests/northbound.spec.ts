// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  beijingToday,
  dateOf,
  fetchTab,
  hkexDatasets,
  northboundUrl,
  shiftDay,
} from '../src/host/northbound.ts';
import type { NorthboundPayload } from '../src/shared/northbound.ts';

/** 真实文件裁剪版（2026-12-03）。 */
const NORMAL = readFileSync(new URL('./fixtures/northbound-20261203.js', import.meta.url), 'utf8');

/** 公众假期文件（2026-10-01）。 */
const HOLIDAY = readFileSync(new URL('./fixtures/holiday-20261001.js', import.meta.url), 'utf8');

/** 一次请求记一笔，断言「几天都 404 时打了几次」。 */
interface Call {
  readonly url: string;
}

interface Route {
  readonly match: string;
  readonly status?: number;
  readonly body?: unknown;
}

/** 假出站面：按 URL 片段命中给出应答，未命中的一律 404（上游对非交易日就是这样）。 */
function portOf(routes: readonly Route[], calls: Call[]): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push({ url });
      const hit = routes.find((one) => url.includes(one.match));
      if (hit === undefined) return { status: 404, body: '<!DOCTYPE html><html>404</html>' };
      return { status: hit.status ?? 200, body: hit.body };
    },
  } as unknown as EgressPort;
}

/** 取 `hkex:northbound`。 */
function datasetOf(options: Parameters<typeof hkexDatasets>[0] = {}): DatasetProvider {
  const found = hkexDatasets(options).find((one) => one.id === 'hkex:northbound');
  if (found === undefined) throw new Error('没有 hkex:northbound');
  return found;
}

/** 取 URL 里的交易日，断言「往回找了哪几天」。 */
function dayOfUrl(url: string): string {
  return /daily_(\d{8})c\.js/.exec(url)?.[1] ?? '';
}

/** 北京时间 2026-12-05 02:35（周六）。 */
const SATURDAY = Date.parse('2026-12-04T18:35:00Z');

describe('URL 与日期', () => {
  it('按日期落到 chi 站点的静态文件', () => {
    expect(northboundUrl('2026-12-03'))
      .toBe('https://www.hkex.com.hk/chi/csm/DailyStat/data_tab_daily_20261203c.js');
  });

  it('北京时间的今天不跟着进程时区跑', () => {
    expect(beijingToday(Date.parse('2026-12-04T16:30:00Z'))).toBe('2026-12-05');
    expect(beijingToday(Date.parse('2026-12-04T15:30:00Z'))).toBe('2026-12-04');
  });

  it('shiftDay 跨月', () => {
    expect(shiftDay('2026-12-01', -1)).toBe('2026-11-30');
  });

  it('坏日期是 bad-args', () => {
    for (const value of ['2026-02-30', '20261203', 20261203, null]) {
      expect(() => dateOf(value)).toThrow(/YYYY-MM-DD/);
    }
    expect(dateOf(undefined)).toBeUndefined();
    expect(dateOf('2026-12-03')).toBe('2026-12-03');
  });
});

describe('读一天', () => {
  it('给了 date 就只请求那一天', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: '20261203', body: NORMAL }], calls);
    const payload = await datasetOf().read({
      params: { date: '2026-12-03' }, port, signal: new AbortController().signal,
    }) as NorthboundPayload;
    expect(calls).toHaveLength(1);
    expect(payload.date).toBe('2026-12-03');
    expect(payload.markets.map((one) => one.market)).toEqual(['SSE Northbound', 'SZSE Northbound']);
    expect(payload.topActive).toHaveLength(6);
  });

  it('周末没有文件就往回找，载荷带实际交易日', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: '20261203', body: NORMAL }], calls);
    const payload = await datasetOf({ now: () => SATURDAY }).read({
      params: {}, port, signal: new AbortController().signal,
    }) as NorthboundPayload;
    expect(payload.date).toBe('2026-12-03');
    expect(calls.map((one) => dayOfUrl(one.url))).toEqual(['20261205', '20261204', '20261203']);
  });

  it('假日文件（tradingDay = 0）继续往回找', async () => {
    const calls: Call[] = [];
    const port = portOf([
      { match: '20261001', body: HOLIDAY },
      { match: '20260930', body: NORMAL.replaceAll('2026-12-03', '2026-09-30') },
    ], calls);
    const payload = await datasetOf({ now: () => Date.parse('2026-10-01T04:00:00Z') }).read({
      params: {}, port, signal: new AbortController().signal,
    }) as NorthboundPayload;
    expect(payload.date).toBe('2026-09-30');
    expect(calls.map((one) => dayOfUrl(one.url))).toEqual(['20261001', '20260930']);
  });

  it('往回找满 5 天仍没有就是 not-covered，不再多打', async () => {
    const calls: Call[] = [];
    const port = portOf([], calls);
    await expect(datasetOf({ now: () => SATURDAY }).read({
      params: {}, port, signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'not-covered' });
    expect(calls.map((one) => dayOfUrl(one.url)))
      .toEqual(['20261205', '20261204', '20261203', '20261202', '20261201', '20261130']);
  });

  it('显式日期是假日就只打一次，报 not-covered', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: '20261001', body: HOLIDAY }], calls);
    await expect(datasetOf().read({
      params: { date: '2026-10-01' }, port, signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(1);
  });

  it('文件里的交易日与请求不符就报错', async () => {
    const port = portOf([{ match: '20261204', body: NORMAL }], []);
    await expect(datasetOf().read({
      params: { date: '2026-12-04' }, port, signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('空体与错误页都算「这天没有文件」，继续往前看', async () => {
    for (const empty of ['', '   ', '<!DOCTYPE html><html>maintenance</html>']) {
      const calls: Call[] = [];
      const port = portOf([
        { match: '20261204', body: empty },
        { match: '20261203', body: NORMAL },
      ], calls);
      const payload = await datasetOf({ now: () => SATURDAY }).read({
        params: {}, port, signal: new AbortController().signal,
      }) as NorthboundPayload;
      expect(payload.date).toBe('2026-12-03');
      expect(calls).toHaveLength(3);
    }
  });
});

describe('失败分类', () => {
  it('429 是 rate-limited', async () => {
    const port = portOf([{ match: '20261203', status: 429 }], []);
    await expect(datasetOf().read({
      params: { date: '2026-12-03' }, port, signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('5xx 是 upstream-error', async () => {
    const port = portOf([{ match: '20261203', status: 503 }], []);
    await expect(datasetOf().read({
      params: { date: '2026-12-03' }, port, signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('200 但不是文本是 upstream-error，不折成「没有数据」', async () => {
    const port = portOf([{ match: '20261203', body: { tabData: [] } }], []);
    await expect(fetchTab(
      port, northboundUrl('2026-12-03'), '港交所北向每日统计',
    )).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('网络错误是 upstream-error', async () => {
    const port = {
      async fetchJson() { throw new Error('boom'); },
    } as unknown as EgressPort;
    await expect(fetchTab(
      port, northboundUrl('2026-12-03'), '港交所北向每日统计',
    )).rejects.toMatchObject({ code: 'upstream-error' });
  });
});
