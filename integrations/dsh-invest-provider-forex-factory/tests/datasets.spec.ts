// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  forexFactoryDatasets,
  paramsOf,
  parseCalendar,
} from '../src/host/datasets.ts';
import { CALENDAR_URL, type CalendarPayload } from '../src/shared/datasets.ts';

/**
 * 真实响应片段：2026-11-28 抓的 `ff_calendar_thisweek.json`，取两段 ——
 * 11/22 周日～11/23 早（Low / Medium 与一条 `Holiday`）和两个高影响块
 * （11/24 19:30 的 AUD CPI、11/25 08:30 的 USD 数据）。空串的预期/前值原样保留。
 */
const FIXTURE: unknown = JSON.parse(
  readFileSync(new URL('./fixtures/calendar.json', import.meta.url), 'utf8'),
);

function port(handler: (url: string) => { status?: number; body: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }>;
} {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { headers?: Readonly<Record<string, string>> }) {
        calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
        const { status = 200, body } = handler(url);
        return { status, body };
      },
    },
  };
}

const signal = new AbortController().signal;

/** 把载荷折成人读的「影响 国家 时间 标题」，断言顺序时比整块比更好读。 */
function outline(payload: CalendarPayload): string[] {
  return payload.events.map((one) => `${one.impact} ${one.country} ${one.date} ${one.title}`);
}

describe('paramsOf', () => {
  it('缺省 impact=all / country=all / limit=100', () => {
    expect(paramsOf({})).toEqual({ impact: 'all', country: 'all', limit: 100 });
  });

  it('impact 忽略大小写、country 归一成大写、limit 取两端边界', () => {
    expect(paramsOf({ impact: 'HIGH' })).toMatchObject({ impact: 'high' });
    expect(paramsOf({ impact: 'Medium' })).toMatchObject({ impact: 'medium' });
    expect(paramsOf({ country: 'usd' })).toMatchObject({ country: 'USD' });
    expect(paramsOf({ country: 'ALL' })).toMatchObject({ country: 'all' });
    expect(paramsOf({ limit: 1 })).toMatchObject({ limit: 1 });
    expect(paramsOf({ limit: 200 })).toMatchObject({ limit: 200 });
  });

  it('非法 impact / country / limit → bad-args', () => {
    const cases: Array<Readonly<Record<string, unknown>>> = [
      { impact: 'holiday' },
      { impact: 'critical' },
      { impact: '' },
      { impact: 3 },
      { country: 'US' },
      { country: 'USDD' },
      { country: 'U1D' },
      { country: '' },
      { country: 840 },
      { limit: 0 },
      { limit: 201 },
      { limit: 1.5 },
      { limit: '50' },
    ];
    for (const params of cases) {
      expect(() => paramsOf(params)).toThrow(DatasetError);
    }
  });
});

describe('parseCalendar', () => {
  it('时间原样保留带时区；空串的预期/前值不出现', () => {
    const payload = parseCalendar(FIXTURE, paramsOf({}))!;
    expect(payload.weekOf).toBe('2026-11-22');
    expect(payload.events).toHaveLength(14);
    expect(payload.events[0]).toEqual({
      title: 'Core Retail Sales q/q',
      country: 'NZD',
      date: '2026-11-22T16:45:00-05:00',
      impact: 'Low',
      forecast: '0.8%',
      previous: '0.7%',
    });
    // 上游给的是 ""，不是缺字段：折成「没有」而不是空字符串。
    const pmi = payload.events[2]!;
    expect(pmi.title).toBe('Flash Manufacturing PMI');
    expect('forecast' in pmi).toBe(false);
    expect(pmi.previous).toBe('49.7');
  });

  it('按时刻升序；输入乱序也一样', () => {
    const shuffled = [...(FIXTURE as unknown[])].reverse();
    const payload = parseCalendar(shuffled, paramsOf({}))!;
    const times = payload.events.map((one) => Date.parse(one.date));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(payload.events[0]!.date).toBe('2026-11-22T16:45:00-05:00');
    expect(payload.events.at(-1)!.date).toBe('2026-11-25T08:30:00-05:00');
  });

  it('impact=high 只留高影响（参数大小写不敏感），Holiday 只在 all 里出现', () => {
    const high = parseCalendar(FIXTURE, paramsOf({ impact: 'HIGH' }))!;
    expect(high.events).toHaveLength(5);
    expect(high.events.every((one) => one.impact === 'High')).toBe(true);
    expect(high.events[0]).toMatchObject({ title: 'CPI m/m', country: 'AUD' });

    const all = parseCalendar(FIXTURE, paramsOf({}))!;
    expect(all.events.some((one) => one.impact === 'Holiday')).toBe(true);
    const low = parseCalendar(FIXTURE, paramsOf({ impact: 'low' }))!;
    expect(low.events.some((one) => one.impact === 'Holiday')).toBe(false);
  });

  it('country 过滤大小写不敏感；可与 impact 组合', () => {
    expect(parseCalendar(FIXTURE, paramsOf({ country: 'usd' }))!.events).toHaveLength(2);
    expect(parseCalendar(FIXTURE, paramsOf({ country: 'AUD' }))!.events).toHaveLength(5);
    const combined = parseCalendar(FIXTURE, paramsOf({ country: 'usd', impact: 'high' }))!;
    expect(combined.events.map((one) => one.title)).toEqual([
      'Core PCE Price Index m/m',
      'Prelim GDP q/q',
    ]);
  });

  it('limit 在升序之后截断', () => {
    const payload = parseCalendar(FIXTURE, paramsOf({ limit: 3 }))!;
    expect(outline(payload)).toEqual([
      'Low NZD 2026-11-22T16:45:00-05:00 Core Retail Sales q/q',
      'Low NZD 2026-11-22T16:45:00-05:00 Retail Sales q/q',
      'Low AUD 2026-11-22T17:00:00-05:00 Flash Manufacturing PMI',
    ]);
  });

  it('weekOf 是过滤前的最早日期', () => {
    // 只看高影响时，覆盖起点仍是整份导出的周日，而不是第一条高影响事件的日期。
    expect(parseCalendar(FIXTURE, paramsOf({ impact: 'high' }))!.weekOf).toBe('2026-11-22');
  });

  it('空数组是合法空页，且没有 weekOf', () => {
    expect(parseCalendar([], paramsOf({}))).toEqual({ events: [] });
  });

  it('非数组 / 全是坏行 → 结构变化（undefined）；坏行与好行混在一起时只跳坏行', () => {
    expect(parseCalendar({ events: [] }, paramsOf({}))).toBeUndefined();
    expect(parseCalendar(null, paramsOf({}))).toBeUndefined();
    expect(parseCalendar([{ title: 'x' }], paramsOf({}))).toBeUndefined();
    // 没有时区（裸日期）：无法排序，按坏行处理。
    expect(parseCalendar([
      { title: 'x', country: 'USD', date: '2026-11-24', impact: 'High' },
    ], paramsOf({}))).toBeUndefined();
    // 缺 impact：折出来的事件没法按影响级别过滤。
    expect(parseCalendar([
      { title: 'x', country: 'USD', date: '2026-11-24T19:30:00-05:00' },
    ], paramsOf({}))).toBeUndefined();

    const mixed = parseCalendar([
      { title: 'bad' },
      { title: 'good', country: 'USD', date: '2026-11-24T19:30:00-05:00', impact: 'High' },
    ], paramsOf({}))!;
    expect(mixed.events.map((one) => one.title)).toEqual(['good']);
  });
});

describe('read', () => {
  const fixed = Date.UTC(2026, 10, 28, 4, 27);

  function dataset(
    handler: (url: string) => { status?: number; body: unknown },
    now: () => number = () => fixed,
  ) {
    const { port: egress, calls } = port(handler);
    const provider = forexFactoryDatasets({ now })[0]!;
    return { provider, egress, calls };
  }

  it('200 → 载荷；请求带 UA，URL 就是本周导出', async () => {
    const { provider, egress, calls } = dataset(() => ({ body: FIXTURE }));
    const payload = await provider.read({ params: { impact: 'high' }, port: egress, signal }) as CalendarPayload;
    expect(payload.events).toHaveLength(5);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(CALENDAR_URL);
    expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-forex-factory');
  });

  it('参数错 → bad-args，且不打上游', async () => {
    const { provider, egress, calls } = dataset(() => ({ body: FIXTURE }));
    await expect(provider.read({ params: { impact: 'holiday' }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toHaveLength(0);
  });

  it('429 → rate-limited；5xx / 坏形状 → upstream-error', async () => {
    for (const [status, body, code] of [
      [429, null, 'rate-limited'],
      [500, null, 'upstream-error'],
      [503, undefined, 'upstream-error'],
      [200, { message: 'no' }, 'upstream-error'],
      [200, [{ foo: 1 }], 'upstream-error'],
    ] as const) {
      const { provider, egress } = dataset(() => ({ status, body }));
      await expect(provider.read({ params: {}, port: egress, signal }))
        .rejects.toMatchObject({ code });
    }
  });

  it('出站抛错 → upstream-error', async () => {
    const provider = forexFactoryDatasets({
      now: () => fixed,
      fetch: async () => { throw new Error('ECONNRESET'); },
    })[0]!;
    await expect(provider.read({ params: {}, port: port(() => ({ body: FIXTURE })).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('同一实例在缓存期内换参数也只打一次上游', async () => {
    const { provider, egress, calls } = dataset(() => ({ body: FIXTURE }));
    await provider.read({ params: { impact: 'high' }, port: egress, signal });
    await provider.read({ params: { impact: 'low', country: 'EUR' }, port: egress, signal });
    await provider.read({ params: { limit: 5 }, port: egress, signal });
    expect(calls).toHaveLength(1);
  });

  it('缓存过期（15 分钟）后重新打上游', async () => {
    let clock = fixed;
    const { provider, egress, calls } = dataset(() => ({ body: FIXTURE }), () => clock);
    await provider.read({ params: {}, port: egress, signal });
    clock += 15 * 60 * 1000 - 1;
    await provider.read({ params: {}, port: egress, signal });
    expect(calls).toHaveLength(1);
    clock += 1;
    await provider.read({ params: {}, port: egress, signal });
    expect(calls).toHaveLength(2);
  });

  it('失败不进包内缓存：429 之后可以立刻重试', async () => {
    let attempts = 0;
    const { provider, egress, calls } = dataset(() => {
      attempts += 1;
      return attempts === 1 ? { status: 429, body: null } : { body: FIXTURE };
    });
    await expect(provider.read({ params: {}, port: egress, signal }))
      .rejects.toMatchObject({ code: 'rate-limited' });
    const payload = await provider.read({ params: {}, port: egress, signal }) as CalendarPayload;
    expect(payload.events).toHaveLength(14);
    expect(calls).toHaveLength(2);
  });
});
