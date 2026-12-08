import { describe, expect, it } from 'vitest';
import { handleCatalogRoute, type CatalogResponseLike } from '../../../src/host/catalog/routes.ts';
import type { CatalogService } from '../../../src/host/catalog/service.ts';
import type { CatalogSearchQuery, CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';

function slotDecl(patch: Partial<CatalogSlotDecl> = {}): CatalogSlotDecl {
  return {
    id: 'sse:etf',
    venue: 'sse',
    market: 'etf',
    assetClass: 'etf',
    title: { zh: '沪市 ETF', en: 'SSE ETFs' },
    version: 1,
    needs: ['ticker', 'assetClass'],
    cadence: { kind: 'interval', softTtlMs: 60_000 },
    retention: { softTtlMs: 60_000, hardTtlMs: 120_000, keepGenerations: 3 },
    merge: { mode: 'single' },
    limits: { maxRows: 1_000, maxBytes: 1_000_000, minRows: 1, allowEmpty: false },
    ...patch,
  };
}

function response(): CatalogResponseLike & { status: number; body: unknown } {
  const out = {
    status: 0,
    statusCode: 0,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) { out.headers[name] = value; },
    end(body?: string) {
      out.status = out.statusCode;
      out.body = body === undefined ? undefined : JSON.parse(body);
    },
  };
  return out;
}

const searchCalls: CatalogSearchQuery[] = [];

function service(): CatalogService {
  return {
    available: () => true,
    start: () => {},
    close: () => {},
    search: (query) => {
      searchCalls.push(query);
      return {
        q: query.q, rows: [{ venue: 'sse', ticker: '510050', market: 'etf', assetClass: 'etf' }],
        total: 1, limit: 500, revision: 7, staleSlots: [],
      };
    },
    get: (key) => key.ticker === '510050'
      ? { row: { venue: 'sse', ticker: '510050', market: 'etf', assetClass: 'etf' }, asOf: 1, stale: false, generation: 1 }
      : undefined,
    eventRows: (venue, ticker) => (ticker === '1'
      ? [
        { venue, ticker: '1', market: 'prediction', assetClass: 'prediction', eventId: 'e1' },
        { venue, ticker: '2', market: 'prediction', assetClass: 'prediction', eventId: 'e1' },
      ]
      : undefined),
    snapshot: () => undefined,
    snapshotFor: () => undefined,
    screen: () => ({ rows: [], truncated: false }),
    catalogRowsForVenue: async () => undefined,
    slotSummaries: () => [],
    ensureFresh: async () => { throw new Error('unused'); },
    refresh: (slots) => ({ accepted: [...slots], skipped: [] }),
    report: () => ({
      revision: 7,
      slots: [],
      sources: [],
    }),
    subscribe: () => () => {},
    registerVenue: () => () => {},
    slotDecls: () => [slotDecl()],
    slots: () => [],
    revision: () => 7,
    scheduler: () => ({ running: true, pending: 0, active: 0, queued: 0, inflight: 0, lastTickMs: 0 }),
    slotForVenue: () => undefined,
    resume: () => 0,
  };
}

async function call(path: string, method = 'GET', body?: unknown): Promise<{ status: number; body: any }> {
  const res = response();
  await handleCatalogRoute({ url: `http://localhost${path}`, method, ...(body === undefined ? {} : { body }) } as never, res, path, { service: service() });
  return { status: res.status, body: res.body };
}

describe('catalog routes', () => {
  it('search 返回 revision 与 nextCursor 字段', async () => {
    const { status, body } = await call('/catalog/search?q=BTC');
    expect(status).toBe(200);
    expect(body.revision).toBe(7);
    expect(body.rows[0].ticker).toBe('510050');
  });

  it('search 把 market 交给服务；坏 market 400', async () => {
    searchCalls.length = 0;
    expect((await call('/catalog/search?venues=binance&market=linear-usdt')).status).toBe(200);
    expect(searchCalls.at(-1)?.market).toBe('linear-usdt');
    expect((await call('/catalog/search?venues=binance&market=BAD!')).status).toBe(400);
  });

  it('event 命中同组 outcome；未知标的 404；坏参数 400', async () => {
    const hit = await call('/catalog/event?venue=sse&ticker=1');
    expect(hit.status).toBe(200);
    expect((hit.body.rows as Array<{ ticker: string }>).map((row) => row.ticker)).toEqual(['1', '2']);
    expect((await call('/catalog/event?venue=sse&ticker=nope')).status).toBe(404);
    expect((await call('/catalog/event?venue=BAD!&ticker=1')).status).toBe(400);
  });

  it('instrument 命中/404', async () => {
    expect((await call('/catalog/instrument?venue=sse&ticker=510050')).status).toBe(200);
    expect((await call('/catalog/instrument?venue=sse&ticker=NOPE')).status).toBe(404);
  });

  it('status 兼容旧 index/warming', async () => {
    const { body } = await call('/catalog/status');
    expect(body.index.available).toBe(true);
    expect(body.warming.running).toBe(false);
    expect(body.scheduler.running).toBe(true);
  });

  it('refresh 202，warm 只回报状态、不排队', async () => {
    const refreshed = await call('/catalog/refresh', 'POST', {
      targets: [{ venue: 'sse', marketType: 'etf', assetClass: 'etf' }],
    });
    expect(refreshed.status).toBe(202);
    expect(refreshed.body.accepted).toEqual([
      { slot: 'sse:etf', venue: 'sse', marketType: 'etf', assetClass: 'etf' },
    ]);

    const calls: string[] = [];
    const fake = { ...service(), refresh: (slots: readonly string[]) => {
      calls.push(...slots);
      return { accepted: [...slots], skipped: [] };
    } };
    const res = response();
    await handleCatalogRoute({ url: 'http://localhost/catalog/warm?venues=sse:etf', method: 'POST' } as never,
      res, '/catalog/warm', { service: fake });
    expect(res.status).toBe(202);
    expect(calls).toEqual([]);
    expect((res.body as { warming: { running: boolean } }).warming.running).toBe(false);
  });

  it('refresh 接收 market 别名，assetClass 不匹配时跳过而不是乱刷', async () => {
    const calls: string[] = [];
    const fake = { ...service(), refresh: (slots: readonly string[]) => {
      calls.push(...slots);
      return { accepted: [...slots], skipped: [] };
    } };
    const res = response();
    await handleCatalogRoute(
      { url: 'http://localhost/catalog/refresh', method: 'POST', body: {
        targets: [
          { venue: 'sse', market: 'etf', assetClass: 'equity' },
          { venue: 'sse', market: 'etf', assetClass: 'etf' },
        ],
        force: true,
      } } as never,
      res,
      '/catalog/refresh',
      { service: fake },
    );
    expect(res.status).toBe(202);
    expect(calls).toEqual(['sse:etf']);
    expect((res.body as { skipped: Array<{ reason: string }> }).skipped.map((one) => one.reason))
      .toEqual(['unknown-slot']);
  });

  it('refresh 也接受查询参数形式的单目标', async () => {
    const refreshed = await call('/catalog/refresh?venue=sse&marketType=etf&assetClass=etf&force=1', 'POST');
    expect(refreshed.status).toBe(202);
    expect(refreshed.body.accepted).toEqual([
      { slot: 'sse:etf', venue: 'sse', marketType: 'etf', assetClass: 'etf' },
    ]);
    expect((await call('/catalog/refresh?venue=sse&assetClass=nope', 'POST')).status).toBe(400);
  });

  it('refresh 从请求流读 JSON body，旧的 slots 串不再接受', async () => {
    const text = JSON.stringify({ targets: [{ venue: 'sse', marketType: 'etf' }] });
    const res = response();
    await handleCatalogRoute(
      {
        url: 'http://localhost/catalog/refresh',
        method: 'POST',
        on(event: 'data' | 'end' | 'error', listener: (chunk?: unknown) => void) {
          if (event === 'data') listener(Buffer.from(text));
          if (event === 'end') listener();
        },
      },
      res,
      '/catalog/refresh',
      { service: service() },
    );
    expect(res.status).toBe(202);
    expect((res.body as { accepted: Array<{ slot: string }> }).accepted.map((one) => one.slot))
      .toEqual(['sse:etf']);

    const legacy = await call('/catalog/refresh?slots=sse:etf', 'POST');
    expect(legacy.status).toBe(400);
  });

  it('alternatives 按结构化身份查目录，候选带上自己的市场段', async () => {
    const seen: unknown[] = [];
    const svc: CatalogService = {
      ...service(),
      get: (key) => {
        seen.push(key);
        return {
          row: { venue: 'tencent', ticker: '000021', market: 'stock', assetClass: 'equity', type: 'equity', name: '深科技' },
          asOf: 1, stale: false, generation: 1,
        };
      },
      search: () => ({
        q: '', rows: [{
          venue: 'yahoo.cn', ticker: '000021.SZ', market: 'stock', assetClass: 'equity', type: 'equity', name: '深科技',
        }],
        total: 1, limit: 500, revision: 1, staleSlots: [],
      }),
    };
    const res = response();
    await handleCatalogRoute(
      { url: 'http://localhost/catalog/alternatives?venue=tencent&ticker=000021&market=stock&timeframe=1d', method: 'GET' } as never,
      res,
      '/catalog/alternatives',
      { service: svc },
    );
    expect(seen).toEqual([{ venue: 'tencent', ticker: '000021', market: 'stock' }]);
    expect((res.body as { candidates: unknown[] }).candidates).toEqual([{
      venue: 'yahoo.cn',
      ticker: '000021.SZ',
      market: 'stock',
      type: 'equity',
    }]);
  });

  it('非法参数 400', async () => {
    expect((await call('/catalog/search?venues=BAD!')).status).toBe(400);
  });
});

describe('catalog refresh workspace', () => {
  it('把请求工作区传给 service.refresh', async () => {
    let seen: { workspace?: string; force?: boolean } | undefined;
    const fake = service();
    const base = { ...fake, refresh: (slots: readonly string[], opts?: { workspace?: string; force?: boolean }) => {
      seen = opts;
      return { accepted: [...slots], skipped: [] };
    } };
    const res = response();
    await handleCatalogRoute(
      { url: 'http://localhost/catalog/refresh', method: 'POST', body: {
        targets: [{ venue: 'sse', marketType: 'etf' }],
      } } as never,
      res,
      '/catalog/refresh',
      { service: base, workspace: '/workspace/a' },
    );
    expect(res.status).toBe(202);
    expect(seen?.workspace).toBe('/workspace/a');
    expect(seen?.force).toBe(false);
  });
});
