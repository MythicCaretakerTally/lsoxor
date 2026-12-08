// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表 Agent 动作的契约：ids、分页、总数、标题与 list overlay。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { indicatorChartActions } from '../../src/client/actions.ts';
import { clearIndicatorCache } from '../../src/client/picker/cache.ts';
import type { ChartApi, IndicatorHandleView, NativeIndicatorMeta } from 'dsh-invest/client/service';

const metas: NativeIndicatorMeta[] = [
  { type: 'rsi', title: 'RSI', supported: true, present: false, multiInstance: true, inputs: [] },
  { type: 'macd', title: 'MACD', supported: true, present: false, multiInstance: false, inputs: [] },
];

const handle: IndicatorHandleView = {
  id: 'h-rsi', title: 'RSI', nativeType: 'rsi', visible: true, inputs: {},
};

function apiOf(over: Partial<ChartApi['indicators']> = {}): ChartApi {
  return {
    symbol: 'BINANCE:BTCUSDT',
    locale: 'zh',
    surface: 'chart',
    indicators: {
      supported: true,
      native: async () => metas,
      handles: () => [handle],
      add: vi.fn(async () => 'h-new'),
      remove: vi.fn(),
      ...over,
    },
  } as unknown as ChartApi;
}

function action(name: string) {
  const found = indicatorChartActions().find((one) => one.name === name);
  if (found === undefined) throw new Error(`missing ${name}`);
  return found;
}

function stubFetch(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://local');
    if (url.pathname.endsWith('/search')) {
      const ids = url.searchParams.getAll('ids');
      const item = {
        id: 'uuid-ema', sourceId: 's1', sourceSlug: 'official', sourceName: '官方',
        externalKey: 'ema', ownership: 'official', scope: 'global', title: 'EMA', nameZh: '指数均线',
        family: 'trend', overlay: true, description: 'EMA', descriptionZh: 'EMA', descriptionEn: 'EMA',
        version: '1.0.0', sourceHash: 'a'.repeat(64), updatedAt: '2026-01-01', favorite: false,
        plots: [{ id: 'ema', title: { zh: 'EMA', en: 'EMA' } }],
      };
      return new Response(JSON.stringify({
        ok: true, revision: 'r1', corpusRevision: 'r1', workspaceKey: '', total: 143,
        offset: Number(url.searchParams.get('offset') ?? 0), limit: 20, hasMore: true, nextOffset: 50,
        nativeFavoriteIds: [], nativeFavoriteAt: {}, sourceTotals: { official: 143 },
        items: ids.length === 0 || ids.includes('uuid-ema') ? [item] : [],
      }));
    }
    if (url.pathname.endsWith('/source')) {
      return new Response(JSON.stringify({
        ok: true, id: 'uuid-ema', language: 'pine', sourceHash: 'b'.repeat(64),
        source: '//@version=6\nplot(close)', plots: [], title: 'EMA', nameZh: '指数均线',
        sourceId: 's1', sourceSlug: 'official', version: '1.0.0', trusted: true,
      }));
    }
    return new Response(JSON.stringify({ ok: false }), { status: 500 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => { clearIndicatorCache(); });
afterEach(() => { vi.unstubAllGlobals(); clearIndicatorCache(); });

describe('图表 Agent 动作', () => {
  it('search 走服务端分页，total 分开原生与库', async () => {
    const fetchMock = stubFetch();
    const result = await action('chart.indicator_search').run({ offset: 50, limit: 20 }, apiOf()) as {
      items: { id: string }[]; total: number; totalNative: number; totalLibrary: number; hasMore: boolean;
    };
    expect(fetchMock).toHaveBeenCalled();
    const called = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://local');
    expect(called.searchParams.get('offset')).toBe('50');
    expect(called.searchParams.get('limit')).toBe('20');
    expect(result.totalNative).toBe(2);
    expect(result.totalLibrary).toBe(143);
    expect(result.total).toBe(145);
    expect(result.hasMore).toBe(true);
    expect(result.items.some((item) => item.id === 'uuid-ema')).toBe(true);
  });

  it('ids 混合原生与库条目时按给定顺序返回', async () => {
    stubFetch();
    const result = await action('chart.indicator_search').run({
      ids: ['uuid-ema', 'native:rsi'],
    }, apiOf()) as { items: { id: string }[] };
    expect(result.items.map((item) => item.id)).toEqual(['uuid-ema', 'native:rsi']);
  });

  it('add 返回真实标题，list 带 overlay', async () => {
    stubFetch();
    const api = apiOf();
    const added = await action('chart.indicator_add').run({ id: 'uuid-ema' }, api) as { title: string };
    expect(added.title).toBe('指数均线');
    expect(api.indicators.add).toHaveBeenCalledWith(expect.objectContaining({ kind: 'script', title: '指数均线' }));
    const listed = await action('chart.indicator_list').run({}, api) as { items: { overlay: boolean }[] };
    expect(listed.items[0]?.overlay).toBe(false);
  });

  it('open 的非法 tab 回 bad-args', async () => {
    await expect(action('chart.indicator_open').run({ tab: 'nope' }, apiOf())).rejects.toMatchObject({ code: 'bad-args' });
  });
});
