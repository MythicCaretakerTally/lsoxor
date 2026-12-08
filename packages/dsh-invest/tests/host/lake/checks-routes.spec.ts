import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readChecks } from '../../../src/host/lake/checks.ts';
import { handleLakeRoute, type LakeRouteDeps } from '../../../src/host/lake/routes.ts';
import type { HttpRequestLike, HttpResponseLike } from '../../../src/host/lake/http.ts';

function fakeRes(): HttpResponseLike & { status: number; body: string } {
  const res = {
    statusCode: 0,
    body: '',
    setHeader() {},
    end(body?: string) { res.body = body ?? ''; },
    get status(): number { return res.statusCode; },
  };
  return res as never;
}

function req(method: string, url: string, body?: unknown): HttpRequestLike {
  const listeners: Record<string, ((chunk?: unknown) => void)[]> = { data: [], end: [], error: [] };
  const value = {
    method,
    url,
    on(event: 'data' | 'end' | 'error', fn: (chunk?: unknown) => void) { (listeners[event] ??= []).push(fn); },
  };
  const text = body === undefined ? undefined : JSON.stringify(body);
  queueMicrotask(() => {
    if (text !== undefined) for (const fn of listeners.data ?? []) fn(text);
    for (const fn of listeners.end ?? []) fn();
  });
  return value as never;
}

const market = { venue: 'binance', marketType: 'usdm' };
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

/** 只给这四条路由用得到的依赖；其余用不到，形状由测试本身保证。 */
function deps(over: Partial<LakeRouteDeps> = {}): LakeRouteDeps {
  return {
    root,
    readOnly: () => false,
    writerPid: () => 4321,
    now: () => T0,
    warn: () => {},
    market: () => undefined,
    ...over,
  } as unknown as LakeRouteDeps;
}

async function call(
  method: string,
  url: string,
  options: { body?: unknown; over?: Partial<LakeRouteDeps> } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  root = root === '' ? await mkdtemp(join(tmpdir(), 'lake-checks-routes-')) : root;
  const res = fakeRes();
  const handled = await handleLakeRoute(req(method, url, options.body), res, url.split('?')[0]!, deps(options.over));
  expect(handled).toBe(true);
  return { status: res.status, json: res.body === '' ? {} : JSON.parse(res.body) as Record<string, unknown> };
}

const check = {
  venue: 'binance',
  marketType: 'usdm',
  symbol: 'BTCUSDT',
  kind: 'trade',
  timeframe: '5m',
  from: T0,
  to: T0 + 300_000,
  reasonType: 'exchange-outage',
  reason: '交易所维护',
  verified: true,
};

describe('lake 缺口核对与日历路由（Task 14）', () => {
  it('POST 写一行、GET 按过滤条件读回（epoch 毫秒进、epoch 毫秒出）', async () => {
    const wrote = await call('POST', '/lake/missing-checks', { body: check });
    expect(wrote.status).toBe(200);
    expect(wrote.json).toMatchObject({ readOnly: false, writerPid: 4321, revision: 0, check });

    const all = await call('GET', '/lake/missing-checks?venue=binance&marketType=usdm');
    expect(all.status).toBe(200);
    expect(all.json).toMatchObject({ readOnly: false, checks: [check] });
    expect(await readChecks(root, market)).toHaveLength(1);

    const hit = await call(
      'GET',
      '/lake/missing-checks?venue=binance&marketType=usdm&symbol=BTCUSDT&kind=trade&verified=true',
    );
    expect(hit.json['checks']).toHaveLength(1);

    const miss = await call(
      'GET',
      '/lake/missing-checks?venue=binance&marketType=usdm&symbol=BTCUSDT&verified=false',
    );
    expect(miss.json['checks']).toEqual([]);
  });

  it('POST 同键再写是替换（桌面端重复点「已核对」不叠行）', async () => {
    await call('POST', '/lake/missing-checks', { body: check });
    const again = await call('POST', '/lake/missing-checks', { body: { ...check, reason: '改了' } });
    expect(again.status).toBe(200);
    expect(await readChecks(root, market)).toEqual([{ ...check, reason: '改了', seriesPath: 'binance/usdm/BTCUSDT/trade/5m' }]);
  });

  it('POST 的校验是 400（缺字段 / 非法 kind / 反向区间 / 非布尔 verified）', async () => {
    for (const body of [
      { ...check, venue: undefined },
      { ...check, kind: 'tick' },
      { ...check, timeframe: '1q' },
      { ...check, to: T0 - 1 },
      { ...check, verified: 'true' },
      { ...check, from: Number.NaN },
    ]) {
      const res = await call('POST', '/lake/missing-checks', { body });
      expect(res.status).toBe(400);
      expect(typeof res.json['code']).toBe('string');
    }
  });

  it('GET 缺 venue/marketType 或过滤值非法是 400', async () => {
    expect((await call('GET', '/lake/missing-checks')).status).toBe(400);
    expect((await call('GET', '/lake/missing-checks?venue=binance')).status).toBe(400);
    expect(
      (await call('GET', '/lake/missing-checks?venue=binance&marketType=usdm&verified=yes')).status,
    ).toBe(400);
    expect(
      (await call('GET', '/lake/missing-checks?venue=binance&marketType=usdm&kind=tick')).status,
    ).toBe(400);
  });

  it('只读实例上两条写路由都是 409 lake-read-only', async () => {
    const over: Partial<LakeRouteDeps> = { readOnly: () => true, writerPid: () => undefined };
    const post = await call('POST', '/lake/missing-checks', { body: check, over });
    expect(post.status).toBe(409);
    expect(post.json['code']).toBe('lake-read-only');

    const put = await call('PUT', '/lake/calendar', {
      body: { rows: [{ ...market, date: '2026-01-02', isOpen: true }] },
      over,
    });
    expect(put.status).toBe(409);
    expect(put.json['code']).toBe('lake-read-only');
    expect(await readChecks(root, market)).toEqual([]);
  });

  it('日历 GET/PUT 往返：sessions/holidays 由 CSV 派生，rows 可直接回灌', async () => {
    const rows = [
      { ...market, date: '2026-01-02', isOpen: true, openTime: '09:30', closeTime: '15:00', timezone: 'Asia/Shanghai' },
      { ...market, date: '2026-01-05', isOpen: false, note: '元旦调休' },
    ];
    const empty = await call('GET', '/lake/calendar?venue=binance&marketType=usdm');
    expect(empty.status).toBe(200);
    expect(empty.json['calendar']).toEqual({
      timezone: 'UTC',
      sessions: [{ open: '00:00', close: '24:00' }],
      holidays: [],
    });

    const put = await call('PUT', '/lake/calendar', { body: { rows } });
    expect(put.status).toBe(200);

    const get = await call('GET', '/lake/calendar?venue=binance&marketType=usdm');
    expect(get.json['calendar']).toEqual({
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '15:00' }],
      holidays: ['2026-01-05'],
    });
    expect(get.json['rows']).toEqual(rows);

    // 整表替换：再写一份只剩一天，旧的两行都不在了。
    await call('PUT', '/lake/calendar', { body: { rows: [rows[1]!] } });
    const after = await call('GET', '/lake/calendar?venue=binance&marketType=usdm');
    expect(after.json['rows']).toEqual([rows[1]]);
  });

  it('日历 PUT 的校验是 400（坏日期 / 单边时段 / 缺 venue）', async () => {
    for (const body of [
      { rows: [{ ...market, date: '2026/01/02', isOpen: true }] },
      { rows: [{ ...market, date: '2026-01-02', isOpen: true, openTime: '09:30' }] },
      { rows: [{ date: '2026-01-02', isOpen: true }] },
      { rows: [] },
      {},
    ]) {
      const res = await call('PUT', '/lake/calendar', { body });
      expect(res.status).toBe(400);
    }
    expect((await call('GET', '/lake/calendar')).status).toBe(400);
  });

  it('POST 拒绝含换行与超出可表示范围的时间（400，不是 500）', async () => {
    const newline = await call('POST', '/lake/missing-checks', { body: { ...check, reason: '第一行\n第二行' } });
    expect(newline.status).toBe(400);
    expect(newline.json['code']).toBe('bad-check');

    const huge = await call('POST', '/lake/missing-checks', { body: { ...check, from: 9e15, to: 9e15 } });
    expect(huge.status).toBe(400);
    expect(huge.json['code']).toBe('bad-check');
    expect(await readChecks(root, market)).toEqual([]);
  });

  it('PUT rows:[] 用 body 里的 venue/marketType 清空日历', async () => {
    await call('PUT', '/lake/calendar', {
      body: { rows: [{ ...market, date: '2026-01-02', isOpen: true, openTime: '09:30', closeTime: '15:00' }] },
    });
    expect((await call('GET', '/lake/calendar?venue=binance&marketType=usdm')).json['calendar'])
      .toMatchObject({ sessions: [{ open: '09:30', close: '15:00' }] });

    const cleared = await call('PUT', '/lake/calendar', { body: { rows: [], ...market } });
    expect(cleared.status).toBe(200);
    const after = await call('GET', '/lake/calendar?venue=binance&marketType=usdm');
    expect(after.json['rows']).toEqual([]);
    expect(after.json['calendar']).toEqual({
      timezone: 'UTC',
      sessions: [{ open: '00:00', close: '24:00' }],
      holidays: [],
    });

    // 空 rows 没有行可回推市场：不给凭据就是 400。
    const anonymous = await call('PUT', '/lake/calendar', { body: { rows: [] } });
    expect(anonymous.status).toBe(400);
    expect(anonymous.json['code']).toBe('bad-calendar');
  });

  it('PUT 拒绝逐日不同时段与时区不一致（400 bad-calendar）', async () => {
    const divergent = await call('PUT', '/lake/calendar', {
      body: {
        rows: [
          { ...market, date: '2026-01-02', isOpen: true, openTime: '09:30', closeTime: '15:00' },
          { ...market, date: '2026-01-05', isOpen: true, openTime: '09:30', closeTime: '12:00' },
        ],
      },
    });
    expect(divergent.status).toBe(400);
    expect(divergent.json['code']).toBe('bad-calendar');

    const zones = await call('PUT', '/lake/calendar', {
      body: {
        rows: [
          { ...market, date: '2026-01-02', isOpen: true, timezone: 'UTC' },
          { ...market, date: '2026-01-03', isOpen: true, timezone: 'Asia/Shanghai' },
        ],
      },
    });
    expect(zones.status).toBe(400);
    expect(zones.json['code']).toBe('bad-calendar');
  });
});
