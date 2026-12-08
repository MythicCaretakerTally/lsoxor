// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `quote.read`:后台批量读行情。没有客户端页面时它也必须出现在清单里并执行。
 */

import { describe, expect, it, vi } from 'vitest';
import { createBroker } from '../../../src/host/actions/broker.ts';
import { createActionRegistry } from '../../../src/host/actions/registry.ts';
import { registerQuoteActions } from '../../../src/host/quotes/actions.ts';
import type { QuoteService } from '../../../src/host/quotes/service.ts';
import { instrumentRefKey } from '../../../src/shared/invest/identity.ts';
import type { WatchlistQuote } from '../../../src/shared/watchlist.ts';

interface Target {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

function quoteOf(target: Target, overrides: Partial<WatchlistQuote> = {}): WatchlistQuote {
  return {
    key: instrumentRefKey(target),
    venue: target.venue,
    ticker: target.ticker,
    ...(target.market === undefined ? {} : { market: target.market }),
    price: 10,
    prevClose: 9,
    pct: 11.11,
    chg: 1,
    providerId: `${target.venue}:quote`,
    asOf: 1_000,
    fetchedAt: 2_000,
    stale: false,
    ...overrides,
  };
}

function setup(
  readRows: QuoteService['readRows'],
  deps: Parameters<typeof registerQuoteActions>[2] = {},
) {
  const registry = createActionRegistry();
  const dispose = registerQuoteActions(registry, { readRows }, deps);
  // 没有 client:页面半缺席,宿主动作照样要在清单与派发里。
  const broker = createBroker({ hostActions: registry, clientActions: () => [] });
  const dispatch = (args: unknown) => broker.dispatch('quote.read', args, { cwd: '/tmp/w' });
  return { broker, dispose, dispatch, registry };
}

describe('quote.read', () => {
  it('没有客户端页面时也在清单里,并按请求顺序返回行情', async () => {
    const targets: Target[] = [
      { venue: 'tencent', ticker: '600519' },
      { venue: 'binance', ticker: 'BTCUSDT', market: 'spot' },
    ];
    const readRows = vi.fn<QuoteService['readRows']>(async () => ({
      ok: true,
      // 故意反序:动作按请求顺序重排,不把 provider 的次序当契约。
      quotes: [quoteOf(targets[1]!), quoteOf(targets[0]!, { price: 1500, pct: 1.23 })],
    }));
    const { broker, dispatch } = setup(readRows);

    expect(broker.manifest().actions.map((action) => action.name)).toContain('quote.read');

    const result = await dispatch({ targets });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result).toMatchObject({
      quotes: [
        { venue: 'tencent', ticker: '600519', price: 1500, pct: 1.23 },
        { venue: 'binance', ticker: 'BTCUSDT', market: 'spot', price: 10 },
      ],
      missing: [],
    });
  });

  it('按结构化字段把请求带下去,不反解 id', async () => {
    const readRows = vi.fn<QuoteService['readRows']>(async () => ({ ok: true, quotes: [] }));
    const { dispatch } = setup(readRows, {
      workspaceOf: async () => '/ws',
    });

    await dispatch({
      targets: [{ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' }],
      fields: ['amount', 'turnover'],
      refreshSec: 30,
    });

    expect(readRows).toHaveBeenCalledWith(
      [{ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' }],
      { workspace: '/ws', fields: ['amount', 'turnover'], refreshSec: 30 },
    );
  });

  it('同一标的只请求一次,缺席的单独列出来', async () => {
    const readRows = vi.fn<QuoteService['readRows']>(async () => ({
      ok: true,
      quotes: [quoteOf({ venue: 'tencent', ticker: '600519' })],
    }));
    const { dispatch } = setup(readRows);

    const result = await dispatch({
      targets: [
        { venue: 'tencent', ticker: '600519' },
        { venue: 'tencent', ticker: '600519' },
        { venue: 'tencent', ticker: '000001' },
      ],
    });

    expect(readRows).toHaveBeenCalledTimes(1);
    expect(readRows.mock.calls[0]![0]).toEqual([
      { venue: 'tencent', ticker: '600519' },
      { venue: 'tencent', ticker: '000001' },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result).toMatchObject({
      quotes: [{ venue: 'tencent', ticker: '600519' }],
      missing: [{ venue: 'tencent', ticker: '000001' }],
    });
    expect((result.result as { hint?: string }).hint).toContain('catalog.slots');
  });

  it('所有源都取不到时是 data-unavailable,不是一句空的成功', async () => {
    const { dispatch } = setup(async () => ({
      ok: false,
      code: 'quote-failed',
      message: '所有报价源都没有返回这批标的',
    }));

    const result = await dispatch({ targets: [{ venue: 'tencent', ticker: '600519' }] });
    expect(result).toMatchObject({ ok: false, code: 'data-unavailable', retryable: true });
  });

  it('分类拒错:空 targets、未知 venue、非法字段都落 bad-args', async () => {
    const { dispatch } = setup(async () => ({ ok: true, quotes: [] }), {
      venues: () => ['tencent', 'binance'],
    });

    expect(await dispatch({ targets: [] })).toMatchObject({ ok: false, code: 'bad-args' });
    expect(await dispatch({ targets: [{ venue: 'nope', ticker: '600519' }] }))
      .toMatchObject({ ok: false, code: 'bad-args' });
    expect(await dispatch({
      targets: [{ venue: 'tencent', ticker: '600519' }],
      fields: ['Not A Field'],
    })).toMatchObject({ ok: false, code: 'bad-args' });
    expect(await dispatch({ targets: [{ venue: 'tencent' }] }))
      .toMatchObject({ ok: false, code: 'bad-args' });
  });

  it('结果不带 spark / fieldAsOf 这类整段序列', async () => {
    const { dispatch } = setup(async () => ({
      ok: true,
      quotes: [quoteOf({ venue: 'binance', ticker: 'BTCUSDT' }, {
        spark: [1, 2, 3],
        fieldAsOf: { price: 1_000 },
      })],
    }));

    const result = await dispatch({ targets: [{ venue: 'binance', ticker: 'BTCUSDT' }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [row] = (result.result as { quotes: Record<string, unknown>[] }).quotes;
    expect(row).not.toHaveProperty('spark');
    expect(row).not.toHaveProperty('fieldAsOf');
  });
});
