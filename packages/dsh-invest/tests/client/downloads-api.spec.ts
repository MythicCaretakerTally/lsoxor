// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it } from 'vitest';
import {
  createDownloadsApi,
  DownloadsRequestError,
  type CreateDownloadInput,
  type IntentView,
  type MarketView,
  type MissingCheckView,
  type SeriesView,
} from '../../src/client/downloads-api.ts';
import { setSessionId } from '../../src/client/session.ts';
import type { FetchInitLike, FetchLike, FetchResponseLike } from '../../src/client/shell.ts';

interface Call { url: string; init?: FetchInitLike }

const ENVELOPE = { readOnly: false, writerPid: null, revision: 3, generatedAt: 1 };

const INTENT: IntentView = {
  id: 'in_1',
  venue: 'binance',
  marketType: 'usdm',
  target: { kind: 'range', from: 1_000, to: 2_000 },
  selector: { kind: 'all', symbols: ['BTCUSDT'], frozen: true, resolvedAt: 1_000 },
  kinds: ['trade'],
  tfs: ['5m'],
  createdAt: 1_000,
  startedAt: 1_000,
  state: 'queued',
  degraded: 0,
  seriesTotal: 1,
  seriesDone: 0,
  coveragePct: 0,
};

const SERIES: SeriesView = {
  seriesId: 'binance:usdm:BTCUSDT:trade:5m',
  venue: 'binance',
  marketType: 'usdm',
  symbol: 'BTCUSDT',
  kind: 'trade',
  tf: '5m',
  parts: 1,
  tailRows: 10,
  bytes: 1_024,
  segments: [{ from: 0, to: 1_000, status: 'covered' }],
  wantedBy: [{ intentId: 'in_1', from: 0, to: null, target: 'latest' }],
};

const MARKET: MarketView = {
  venue: 'binance',
  marketType: 'usdm',
  label: 'Binance · USDM',
  symbols: 533,
  kinds: ['trade'],
  timeframes: ['5m', '1h'],
  calendar: { timezone: 'UTC', sessions: [{ open: '00:00', close: '24:00' }], holidays: [] },
  enabled: true,
  health: {
    state: 'live',
    backoffUntil: null,
    lastError: null,
    lastClosedBar: 1_700_000_000_000,
    lagMs: 5_000,
    pendingJobs: 2,
    rate: { barsPerMinute: null, requestsPerMinute: null, weightPerMinute: 240 },
  },
};

const STORAGE = {
  bytes: { parts: 10, tail: 2, cache: 1, meta: 3, total: 16 },
  markets: [{
    venue: 'binance',
    marketType: 'usdm',
    series: 1,
    bytes: { parts: 10, tail: 2, total: 12 },
    unknownParts: 0,
    unindexedSeries: 0,
  }],
  compaction: { candidates: [], count: 0, tailBytes: 0 },
  cache: { bytes: 1, series: 1 },
  series: { total: 1, indexed: 1, unindexed: 0, unknown: 0 },
  freeBytes: 100,
};

/** 一次 fetch 的替身：记录调用，回固定的 JSON。 */
function fakeFetch(status: number, body: unknown): { fetchImpl: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as FetchResponseLike;
  };
  return { fetchImpl, calls };
}

function apiWith(status: number, body: unknown) {
  const { fetchImpl, calls } = fakeFetch(status, body);
  return { api: createDownloadsApi(fetchImpl), calls };
}

const REQUEST: CreateDownloadInput = {
  action: 'static',
  venue: 'binance',
  marketType: 'usdm',
  selector: { kind: 'all' },
  kinds: ['trade'],
  tfs: ['5m'],
  from: 1_000,
  to: 2_000,
};

describe('downloads api', () => {
  afterEach(() => { setSessionId(undefined); });

  it('POST /downloads/static 带 session header，202 返回 intentId', async () => {
    setSessionId('session-a');
    const { api, calls } = apiWith(202, { ...ENVELOPE, intent: INTENT });
    await expect(api.createStatic(REQUEST)).resolves.toMatchObject({ intentId: 'in_1', readOnly: false, revision: 3 });
    expect(calls[0]?.url).toBe('/dsh-invest/lake/downloads/static?view=brief');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.headers?.['x-dsh-invest-session']).toBe('session-a');
    // `action` 只是客户端的路径选择，不进 body；static 必须把 to 带上。
    expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({ venue: 'binance', marketType: 'usdm', from: 1_000, to: 2_000 });
    expect(JSON.parse(String(calls[0]?.init?.body))).not.toHaveProperty('action');
  });

  it('202 回执只有 id 时仍返回 intentId（不能把成功折成形状失败）', async () => {
    const { api } = apiWith(202, { ...ENVELOPE, intent: { id: 'in_2', state: 'queued' } });
    await expect(api.createStatic(REQUEST)).resolves.toEqual({ readOnly: false, revision: 3, intentId: 'in_2' });
  });

  it('latest 与 subscribe 走各自路径，且都不给 to', async () => {
    const { api, calls } = apiWith(202, { ...ENVELOPE, intent: INTENT });
    const latest = { ...REQUEST, action: 'latest' as const };
    const follow = { ...REQUEST, action: 'follow' as const };
    await api.createLatest(latest);
    await api.subscribe(follow);
    expect(calls.map((call) => call.url)).toEqual([
      '/dsh-invest/lake/downloads/latest?view=brief',
      '/dsh-invest/lake/subscriptions?view=brief',
    ]);
    for (const call of calls) {
      expect(JSON.parse(String(call.init?.body))).not.toHaveProperty('to');
      expect(JSON.parse(String(call.init?.body))).not.toHaveProperty('action');
    }
  });

  it('409 read-only 折成可读错误，并且能按 code/status 辨认', async () => {
    const { api } = apiWith(409, { code: 'lake-read-only', message: '只读实例' });
    await expect(api.createLatest({ ...REQUEST, action: 'latest' })).rejects.toThrow('只读实例');
    const error = await api.createLatest({ ...REQUEST, action: 'latest' }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(DownloadsRequestError);
    expect((error as DownloadsRequestError).code).toBe('lake-read-only');
    expect((error as DownloadsRequestError).status).toBe(409);
    expect((error as DownloadsRequestError).readOnly).toBe(true);
  });

  it('非 2xx 没有 message 时回报 HTTP 状态', async () => {
    const { api } = apiWith(500, {});
    await expect(api.listIntents()).rejects.toThrow('HTTP 500');
  });

  it('listIntents 读信封并证 Intent 形状', async () => {
    const { api, calls } = apiWith(200, { ...ENVELOPE, readOnly: true, intents: [INTENT] });
    await expect(api.listIntents()).resolves.toMatchObject({ readOnly: true, revision: 3, intents: [{ id: 'in_1' }] });
    expect(calls[0]?.url).toBe('/dsh-invest/lake/intents');
    await expect(apiWith(200, { ...ENVELOPE, intents: [{ id: 'in_1' }] }).api.listIntents()).rejects.toThrow('形状不符');
    await expect(apiWith(200, { intents: [] }).api.listIntents()).rejects.toThrow('形状不符');
  });

  it('getIntent 只取这一条，不拉整张表', async () => {
    const { api, calls } = apiWith(200, { ...ENVELOPE, intent: INTENT });
    await expect(api.getIntent('in 1')).resolves.toMatchObject({ id: 'in_1', state: 'queued' });
    expect(calls[0]?.url).toBe('/dsh-invest/lake/intents/in%201');
    await expect(apiWith(200, { ...ENVELOPE, intent: null }).api.getIntent('in_1')).rejects.toThrow('形状不符');
  });

  it('getIntentProgress 只取粗进度，不拉完整视图', async () => {
    const progress = {
      id: 'in_1', state: 'running', seriesTotal: 4, seriesDone: 1,
      coveragePct: 25, attemptsPerMinute: 6,
    };
    const { api, calls } = apiWith(200, { ...ENVELOPE, progress });
    await expect(api.getIntentProgress('in 1')).resolves.toMatchObject({ id: 'in_1', state: 'running', seriesDone: 1 });
    expect(calls[0]?.url).toBe('/dsh-invest/lake/intents/in%201/progress');
    await expect(apiWith(200, { ...ENVELOPE, progress: { id: 'in_1', state: 'running' } }).api.getIntentProgress('in_1'))
      .rejects.toThrow('形状不符');
    await expect(apiWith(200, { ...ENVELOPE, progress: { ...progress, state: 'weird' } }).api.getIntentProgress('in_1'))
      .rejects.toThrow('形状不符');
  });

  it('getLakeRoot 从 /status 取绝对路径', async () => {
    const { api, calls } = apiWith(200, { readOnly: false, root: '/Users/x/.dsh/invest/lake', venues: [] });
    await expect(api.getLakeRoot()).resolves.toBe('/Users/x/.dsh/invest/lake');
    expect(calls[0]?.url).toBe('/dsh-invest/lake/status');
    await expect(apiWith(200, { readOnly: false, root: '' }).api.getLakeRoot()).rejects.toThrow('形状不符');
  });

  it('listSeries 带分页参数并证序列形状，返回 nextCursor', async () => {
    const { api, calls } = apiWith(200, { ...ENVELOPE, series: [SERIES], nextCursor: 'BTCUSDT' });
    await expect(api.listSeries({ intentId: 'in 1', kind: 'trade', tf: '5m', limit: 50, cursor: 'ETHUSDT' }))
      .resolves.toMatchObject({ series: [{ seriesId: SERIES.seriesId }], nextCursor: 'BTCUSDT' });
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/lake/series');
    expect(url.searchParams.get('intentId')).toBe('in 1');
    expect(url.searchParams.get('kind')).toBe('trade');
    expect(url.searchParams.get('tf')).toBe('5m');
    expect(url.searchParams.get('limit')).toBe('50');
    expect(url.searchParams.get('cursor')).toBe('ETHUSDT');
    // 没给的筛选条件不能变成空串（host 会把空串当「给了坏值」）。
    expect(url.searchParams.has('venue')).toBe(false);
    await expect(apiWith(200, { ...ENVELOPE, series: [{ seriesId: 'x' }], nextCursor: null }).api.listSeries())
      .rejects.toThrow('形状不符');
    // intentId 模式的窗口由 Intent 决定；同时给 from/to 是问两个问题，本地就拒绝。
    await expect(api.listSeries({ intentId: 'in_1', from: 1, to: 2 }))
      .rejects.toThrow('intentId 与 from/to 互斥');
    expect(calls).toHaveLength(1);
  });

  it('listSymbols 编码市场路径并带 q/order/limit/cursor', async () => {
    const { api, calls } = apiWith(200, { ...ENVELOPE, symbols: ['BTCUSDT'], nextCursor: 'BTCUSDT', total: 533, order: 'volume' });
    await expect(api.listSymbols({
      venue: 'binance usdm', marketType: 'usdm', q: 'btc', order: 'volume', limit: 20, cursor: '0',
    })).resolves.toMatchObject({ symbols: ['BTCUSDT'], total: 533, order: 'volume' });
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/lake/markets/binance%20usdm/usdm/symbols');
    expect(url.searchParams.get('q')).toBe('btc');
    expect(url.searchParams.get('order')).toBe('volume');
    expect(url.searchParams.get('limit')).toBe('20');
    expect(url.searchParams.get('cursor')).toBe('0');
  });

  it('listMarkets 保留 health/rate 事实', async () => {
    const { api, calls } = apiWith(200, { ...ENVELOPE, markets: [MARKET] });
    const result = await api.listMarkets();
    expect(calls[0]?.url).toBe('/dsh-invest/lake/markets');
    expect(result.markets[0]?.health.rate.weightPerMinute).toBe(240);
    expect(result.markets[0]?.health.pendingJobs).toBe(2);
    await expect(apiWith(200, { ...ENVELOPE, markets: [{ venue: 'binance' }] }).api.listMarkets())
      .rejects.toThrow('形状不符');
  });

  it('getCoverage 按五段身份取单条序列', async () => {
    const { api, calls } = apiWith(200, { ...ENVELOPE, series: SERIES });
    await expect(api.getCoverage({ venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' })).resolves.toMatchObject({ series: { symbol: 'BTCUSDT' } });
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/lake/coverage');
    expect(url.searchParams.get('seriesId')).toBeNull();
    expect(url.searchParams.get('venue')).toBe('binance');
    expect(url.searchParams.get('marketType')).toBe('usdm');
    expect(url.searchParams.get('symbol')).toBe('BTCUSDT');
    expect(url.searchParams.get('kind')).toBe('trade');
    expect(url.searchParams.get('tf')).toBe('5m');
    expect(calls[0]?.init?.method).toBeUndefined();
  });

  it('getStorage 返回存储分解', async () => {
    const { api, calls } = apiWith(200, { ...ENVELOPE, ...STORAGE });
    await expect(api.getStorage()).resolves.toMatchObject({ storage: { bytes: { total: 16 }, freeBytes: 100 } });
    expect(calls[0]?.url).toBe('/dsh-invest/lake/storage');
    await expect(apiWith(200, { ...ENVELOPE, bytes: null }).api.getStorage()).rejects.toThrow('形状不符');
  });

  it('listSuppressions 返回暂停事实', async () => {
    const suppression = { scope: { kind: 'intent', intentId: 'in_1' }, pausedAt: 123 };
    const { api, calls } = apiWith(200, { ...ENVELOPE, suppressions: [suppression] });
    await expect(api.listSuppressions()).resolves.toEqual([suppression]);
    expect(calls[0]?.url).toBe('/dsh-invest/lake/suppressions');
    await expect(apiWith(200, { ...ENVELOPE, suppressions: 'no' }).api.listSuppressions()).rejects.toThrow('形状不符');
  });

  it('pause/resume/retry/extend 保留信封，delete 返回 removed', async () => {
    const { api, calls } = apiWith(200, { ...ENVELOPE, intent: INTENT, removed: true });
    const write = { readOnly: false, revision: 3, intent: { id: 'in_1' } };
    await expect(api.pauseIntent('in 1')).resolves.toMatchObject(write);
    await expect(api.resumeIntent('in_1')).resolves.toMatchObject(write);
    await expect(api.retryIntent('in_1')).resolves.toMatchObject(write);
    await expect(api.extendIntent('in_1', { kinds: ['trade'], tfs: ['1h'] })).resolves.toMatchObject(write);
    await expect(api.deleteIntent('in_1')).resolves.toMatchObject({ removed: true });
    expect(calls.map((call) => call.url)).toEqual([
      '/dsh-invest/lake/intents/in%201/pause',
      '/dsh-invest/lake/intents/in_1/resume',
      '/dsh-invest/lake/intents/in_1/retry',
      '/dsh-invest/lake/intents/in_1/extend',
      '/dsh-invest/lake/intents/in_1',
    ]);
    expect(calls.map((call) => call.init?.method)).toEqual(['POST', 'POST', 'POST', 'POST', 'DELETE']);
    expect(JSON.parse(String(calls[3]?.init?.body))).toEqual({ kinds: ['trade'], tfs: ['1h'] });
  });

  it('missing-checks 与 calendar 的读写形状（host P3 的规格路由）', async () => {
    const check: MissingCheckView = {
      venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', timeframe: '5m',
      from: 1_000, to: 2_000, verified: true, seriesPath: 'binance/usdm/BTCUSDT/trade/5m',
    };
    const calendar = { timezone: 'UTC', sessions: [{ open: '00:00', close: '24:00' }], holidays: ['2026-01-01'] };
    const checks = apiWith(200, { ...ENVELOPE, checks: [check] });
    await expect(checks.api.getChecks({ venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', verified: true }))
      .resolves.toMatchObject({ checks: [{ symbol: 'BTCUSDT' }] });
    const checkUrl = new URL(checks.calls[0]?.url ?? '', 'http://localhost');
    expect(checkUrl.pathname).toBe('/dsh-invest/lake/missing-checks');
    expect(checkUrl.searchParams.get('venue')).toBe('binance');
    expect(checkUrl.searchParams.get('verified')).toBe('true');

    const upsert = apiWith(200, { ...ENVELOPE, check });
    await upsert.api.upsertCheck(check);
    expect(upsert.calls[0]?.url).toBe('/dsh-invest/lake/missing-checks');
    expect(upsert.calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(upsert.calls[0]?.init?.body))).toEqual(check);

    const get = apiWith(200, { ...ENVELOPE, calendar });
    await expect(get.api.getCalendar({ venue: 'binance', marketType: 'usdm' })).resolves.toMatchObject({ calendar });
    expect(get.calls[0]?.url).toBe('/dsh-invest/lake/calendar?venue=binance&marketType=usdm');

    const rows = [{
      venue: 'binance', marketType: 'usdm', date: '2026-01-01', isOpen: false,
      openTime: '00:00', closeTime: '24:00', timezone: 'UTC', note: '元旦',
    }];
    const put = apiWith(200, { ...ENVELOPE });
    await expect(put.api.putCalendar(rows)).resolves.toBeUndefined();
    expect(put.calls[0]?.url).toBe('/dsh-invest/lake/calendar');
    expect(put.calls[0]?.init?.method).toBe('PUT');
    expect(JSON.parse(String(put.calls[0]?.init?.body))).toEqual({ rows });
    // P3 的 calendar 回执是可选刷新结果；但信封不能少（只读/版本是页面的禁用条件）。
    await expect(apiWith(200, { rows }).api.putCalendar(rows)).rejects.toThrow('形状不符');
  });

  it('坏 JSON 与非对象响应都折成可读错误', async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => { throw new SyntaxError('bad json'); },
    }) as FetchResponseLike;
    await expect(createDownloadsApi(fetchImpl).listIntents()).rejects.toThrow('不是 JSON 对象');
    const arrayFetch: FetchLike = async () => ({ ok: true, status: 200, json: async () => [] }) as FetchResponseLike;
    await expect(createDownloadsApi(arrayFetch).listIntents()).rejects.toThrow('不是 JSON 对象');
  });
});
