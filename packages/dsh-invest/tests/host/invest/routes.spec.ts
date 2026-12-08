// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { handleRouterRoute } from '../../../src/host/invest/routes.ts';
import type { InvestRouter } from '../../../src/host/invest/router.ts';

function fakeRes() {
  const res = { statusCode: 0, headers: {} as Record<string, string>, body: '' };
  return {
    res: {
      set statusCode(value: number) { res.statusCode = value; },
      get statusCode() { return res.statusCode; },
      setHeader(name: string, value: string) { res.headers[name] = value; },
      end(body?: string) { res.body = body ?? ''; },
    },
    captured: res,
  };
}

const ok = <T>(data: T, asOf = 1) => ({ ok: true as const, data, asOf });

describe('handleRouterRoute', () => {
  it('未匹配的路径返回 false，不写响应', async () => {
    const { res, captured } = fakeRes();
    const handled = await handleRouterRoute({ url: '/data/sse/bars' }, res, {} as InvestRouter);
    expect(handled).toBe(false);
    expect(captured.statusCode).toBe(0);
  });

  it('history: 解析 venue/ticker/timeframe/from/to/limit，200 + JSON', async () => {
    const { res, captured } = fakeRes();
    const router = {
      history: async (q: unknown) => {
        expect(q).toEqual({ venue: 'sse', ticker: '510050', timeframe: '1d', from: 1, to: 2, limit: 3 });
        return ok({ venue: 'sse', bars: [] });
      },
    } as unknown as InvestRouter;
    const handled = await handleRouterRoute({ url: '/router/history?venue=sse&ticker=510050&timeframe=1d&from=1&to=2&limit=3' }, res, router);
    expect(handled).toBe(true);
    expect(captured.statusCode).toBe(200);
    expect(JSON.parse(captured.body)).toEqual({ ok: true, data: { venue: 'sse', bars: [] }, asOf: 1 });
  });

  it('history: 结构化 venue/ticker/market/type 透传，不拼 instrument', async () => {
    const { res, captured } = fakeRes();
    const router = {
      history: async (q: unknown) => {
        expect(q).toEqual({
          venue: 'eastmoney.sh.stock',
          ticker: '600519',
          market: 'stock',
          type: 'equity',
          timeframe: '1m',
          from: 1,
          to: 2,
          limit: 5000,
        });
        return ok({ venue: 'eastmoney.sh.stock', bars: [] });
      },
    } as unknown as InvestRouter;
    const handled = await handleRouterRoute({
      url: '/router/history?venue=eastmoney.sh.stock&ticker=600519&market=stock&type=equity&timeframe=1m&from=1&to=2&limit=5000',
    }, res, router);
    expect(handled).toBe(true);
    expect(captured.statusCode).toBe(200);
  });

  it('history: session 透传；非法 session → 400', async () => {
    const { res } = fakeRes();
    const router = {
      history: async (q: unknown) => {
        expect(q).toMatchObject({ venue: 'fmp', ticker: 'AAPL', timeframe: '1m', session: 'extended' });
        return ok({ venue: 'fmp', bars: [] });
      },
    } as unknown as InvestRouter;
    await handleRouterRoute({ url: '/router/history?venue=fmp&ticker=AAPL&timeframe=1m&session=extended' }, res, router);

    const bad = fakeRes();
    const called = vi.fn();
    await handleRouterRoute(
      { url: '/router/history?venue=fmp&ticker=AAPL&timeframe=1m&session=overnight' },
      bad.res,
      { history: called } as unknown as InvestRouter,
    );
    expect(bad.captured.statusCode).toBe(400);
    expect(called).not.toHaveBeenCalled();
  });

  it('失败码映射状态：bad-args 400，not-covered 404，rate-limited 429，其余 502', async () => {
    for (const [code, status] of [['bad-args', 400], ['not-covered', 404], ['rate-limited', 429], ['upstream-error', 502], ['cancelled', 499]] as const) {
      const { res, captured } = fakeRes();
      const router = { history: async () => ({ ok: false, code, message: 'x' }) } as unknown as InvestRouter;
      await handleRouterRoute({ url: '/router/history?venue=sse&ticker=510050&timeframe=1d' }, res, router);
      expect(captured.statusCode).toBe(status);
      expect(JSON.parse(captured.body)).toEqual({ ok: false, code, message: 'x' });
    }
  });

  it('路由层挡下的 400/405 记到 Router 的 errors（它们没经过 counted）', async () => {
    const noteError = vi.fn();
    const router = {
      history: async () => ok({ venue: 'sse', bars: [] }),
      noteError,
    } as unknown as InvestRouter;

    // 405：方法不对
    await handleRouterRoute({ method: 'POST', url: '/router/history?venue=a&ticker=1&timeframe=1d' }, fakeRes().res, router);
    expect(noteError).toHaveBeenLastCalledWith('bad-args');
    // 400：query 串缺 venue/ticker/timeframe
    await handleRouterRoute({ url: '/router/history?timeframe=1d' }, fakeRes().res, router);
    // 400：quote 缺 venue/ticker
    await handleRouterRoute({ url: '/router/quote' }, fakeRes().res, router);
    // 400：coverage 缺 from/to
    await handleRouterRoute({ url: '/router/coverage?venue=sse&ticker=510050&timeframe=1d' }, fakeRes().res, router);
    expect(noteError).toHaveBeenCalledTimes(4);

    // 成功路径不记：错误计数只回答「失败了几次」。
    await handleRouterRoute({ url: '/router/history?venue=sse&ticker=510050&timeframe=1d' }, fakeRes().res, router);
    expect(noteError).toHaveBeenCalledTimes(4);
  });

  it('catalog: 解析 venue/market，200', async () => {
    const { res, captured } = fakeRes();
    const router = { catalog: async (q: unknown) => { expect(q).toEqual({ venue: 'sse', market: 'etf' }); return ok({ venues: ['sse'], rows: [] }); } } as unknown as InvestRouter;
    await handleRouterRoute({ url: '/router/catalog?venue=sse&market=etf' }, res, router);
    expect(captured.statusCode).toBe(200);
  });

  it('catalog: 分页 limit/offset，data 里回 total/nextOffset', async () => {
    const { res, captured } = fakeRes();
    const rows = Array.from({ length: 5 }, (_, index) => ({ ticker: `T${String(index)}` }));
    const router = { catalog: async () => ok({ venues: ['sse'], rows }) } as unknown as InvestRouter;
    await handleRouterRoute({ url: '/router/catalog?venue=sse&limit=2&offset=2' }, res, router);
    const body = JSON.parse(captured.body) as {
      data: { rows: Array<{ ticker: string }>; total: number; offset: number; limit: number; nextOffset: number | null };
    };
    expect(body.data.rows.map((row) => row.ticker)).toEqual(['T2', 'T3']);
    expect(body.data.total).toBe(5);
    expect(body.data.offset).toBe(2);
    expect(body.data.limit).toBe(2);
    expect(body.data.nextOffset).toBe(4);
  });

  it('quote: venue+ticker 必填，200 + JSON', async () => {
    const { res, captured } = fakeRes();
    const router = {
      quote: async (q: unknown) => {
        expect(q).toEqual({ venue: 'sse', ticker: 'BTCUSDT' });
        return ok({ venue: 'sse', ticker: { ticker: 'BTCUSDT', price: 1 } });
      },
    } as unknown as InvestRouter;
    await handleRouterRoute({ url: '/router/quote?venue=sse&ticker=BTCUSDT' }, res, router);
    expect(captured.statusCode).toBe(200);
    expect(JSON.parse(captured.body)).toMatchObject({ ok: true, data: { venue: 'sse' } });

    const missing = fakeRes();
    await handleRouterRoute({ url: '/router/quote' }, missing.res, router);
    expect(missing.captured.statusCode).toBe(400);
  });

  it('quote/coverage: 结构化 venue/ticker/market 优先，市场段不丢', async () => {
    const quote = fakeRes();
    await handleRouterRoute({ url: '/router/quote?venue=sse&ticker=510050&market=etf' }, quote.res, {
      quote: async (q: unknown) => {
        expect(q).toEqual({ venue: 'sse', ticker: '510050', market: 'etf' });
        return ok({ venue: 'sse', ticker: { ticker: '510050', price: 1 } });
      },
    } as unknown as InvestRouter);
    expect(quote.captured.statusCode).toBe(200);

    const coverage = fakeRes();
    await handleRouterRoute({
      url: '/router/coverage?venue=eastmoney&ticker=600519&market=stock&timeframe=1d&from=1&to=2',
    }, coverage.res, {
      coverage: async (q: unknown) => {
        expect(q).toEqual({ venue: 'eastmoney', ticker: '600519', market: 'stock', timeframe: '1d', from: 1, to: 2 });
        return ok({ complete: true, bars: 1, gaps: [] });
      },
    } as unknown as InvestRouter);
    expect(coverage.captured.statusCode).toBe(200);
  });
});
