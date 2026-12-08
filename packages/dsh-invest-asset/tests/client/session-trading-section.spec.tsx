/**
 * 会话面板的「交易」区：下拉、只读实盘、绑定执行会话、指标、持仓与失败重试。
 * @module tests/client/session-trading-section
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ExecutorSessionSummaryView, ExecutorSessionView, PositionView } from 'dsh-invest-executor-api';
import { LIVE_EXECUTOR_SESSION_ID } from '../../src/client/constants.ts';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { InvestHistoryApi, InvestPortfoliosApi, InvestQuotesApi, InvestQuotesHandlers } from 'dsh-invest/client/service';
import type { WatchlistQuote } from 'dsh-invest/client/service';
import { createLocaleSource, fallbackTranslate } from '../../src/client/i18n.ts';
import { PositionHoverContent, SessionTradingSection } from '../../src/client/components/session-trading-section.tsx';
import { equityChartWindowOf } from '../../src/client/components/session-equity-hover.tsx';
import { markedPositionOf, positionPnlAt } from '../../src/client/components/session-trading-marks.ts';
import type { SessionsSelectorLike } from 'dsh-invest/client/service';
import { flush, mount } from './helpers/kit.ts';

function row(
  executorSessionId: string,
  sessionIds: readonly string[] | undefined,
  options: { createdAt?: number; title?: string; mode?: ExecutorSessionSummaryView['mode']; status?: ExecutorSessionSummaryView['status'] } = {},
): ExecutorSessionSummaryView {
  return {
    executorSessionId,
    createdAt: options.createdAt ?? 10,
    lastSeq: 1,
    ...(sessionIds === undefined ? {} : { sessionIds }),
    ...(options.title === undefined ? {} : { title: options.title }),
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.status === undefined ? {} : { status: options.status }),
  };
}

function positionOf(ticker = 'BTC/USDT', overrides: Partial<PositionView> = {}): PositionView {
  return {
    executorId: 'paper:binance:spot',
    accountId: 'paper:account',
    instrument: { venue: 'binance', ticker, market: 'spot' },
    mode: 'paper',
    qty: '0.5',
    avg: '40000',
    mark: '45000',
    unrealizedPnl: '2500',
    notional: '22500',
    ...overrides,
  };
}

function viewOf(options: {
  title?: string;
  equity?: string;
  pnl?: string;
  exposure?: string;
  positions?: number;
  positionList?: readonly PositionView[];
  approvals?: number;
  openOrders?: number;
  asOfSeq?: number;
  accounts?: ExecutorSessionView['accounts'];
} = {}): ExecutorSessionView {
  return {
    executorSessionId: 'es_1',
    asOfSeq: options.asOfSeq ?? 0,
    status: 'running',
    title: options.title ?? 'Session',
    accounts: options.accounts ?? [],
    executors: [],
    actions: [],
    inbox: [],
    orders: [],
    fills: [],
    portfolio: {
      currency: 'USDT',
      equity: options.equity ?? '1234.5',
      unrealizedPnl: options.pnl ?? '10',
      exposure: options.exposure ?? '22500',
      openOrders: options.openOrders ?? 0,
      pendingApprovals: options.approvals ?? 0,
      byAccount: [],
    },
    positions: options.positionList ?? Array.from({ length: options.positions ?? 0 }, (_, index) => positionOf(`BTC/USDT:${index}`)),
  } as unknown as ExecutorSessionView;
}

const useSessions: SessionsSelectorLike = (selector) =>
  selector({ byId: { 'agent-1': { cwd: '/tmp/ws' } } });

function reader(bound: ExecutorSessionView, live?: ExecutorSessionView) {
  return async (id: string): Promise<ExecutorSessionView> => {
    if (id === LIVE_EXECUTOR_SESSION_ID) {
      if (live === undefined) throw new Error('no live');
      return live;
    }
    return bound;
  };
}

function quoteOf(ticker: string, price: number, pct: number): WatchlistQuote {
  const key = instrumentRefKey({ venue: 'binance', ticker, market: 'spot' });
  return {
    key,
    venue: 'binance',
    market: 'spot',
    ticker,
    name: ticker === 'BTC/USDT' ? 'Bitcoin' : ticker,
    price,
    prevClose: price / (1 + pct / 100),
    pct,
    chg: price - price / (1 + pct / 100),
    open: price - 0.5,
    high: price + 1,
    low: price - 1,
    spark: [price - 0.5, price - 0.2, price],
    sparkTimes: [1_000, 61_000, 121_000],
    sparkAxis: { windows: [[1_000, 181_000]] },
    providerId: 'test',
    asOf: 1,
    fetchedAt: 1,
    stale: false,
  };
}

function quotesOf(quotes: readonly WatchlistQuote[]): InvestQuotesApi {
  return {
    subscribeRows(_need, handlers) {
      handlers.onQuotes(quotes);
      return () => undefined;
    },
  };
}

function liveQuotesOf(initial: readonly WatchlistQuote[]): {
  readonly api: InvestQuotesApi;
  publish(quotes: readonly WatchlistQuote[]): void;
} {
  let handlers: InvestQuotesHandlers | undefined;
  const api: InvestQuotesApi = {
    subscribeRows(_need, next) {
      handlers = next;
      next.onQuotes(initial);
      return () => { handlers = undefined; };
    },
  };
  return {
    api,
    publish(quotes) { handlers?.onQuotes(quotes); },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SessionTradingSection', () => {
  test('没有实盘会话且工作区没有执行会话：交易区不渲染', async () => {
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        useSessions={useSessions}
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf())}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.query('[data-testid="session-trading-panel"]')).toBeNull();
    expect(mounted.query('[data-testid="session-trading-open"]')).toBeNull();
    mounted.unmount();
  });

  test('实盘会话没有持仓且工作区没有执行会话：交易区不渲染', async () => {
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), viewOf())}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.query('[data-testid="session-trading-panel"]')).toBeNull();
    mounted.unmount();
  });

  test('工作区执行会话都为空且没有实盘：交易区不渲染', async () => {
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        useSessions={useSessions}
        localeSource={createLocaleSource()}
        listSessions={async () => [
          row('es_a', ['agent-1'], { title: '空会话一', mode: 'paper', status: 'running' }),
          row('es_b', ['agent-2'], { title: '空会话二', mode: 'paper', status: 'stopped' }),
        ]}
        readSessionView={reader(viewOf())}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.query('[data-testid="session-trading-panel"]')).toBeNull();
    mounted.unmount();
  });

  test('工作区里有未绑定的执行会话持仓：交易区仍显示', async () => {
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        useSessions={useSessions}
        localeSource={createLocaleSource()}
        listSessions={async () => [
          row('es_other', ['agent-other'], { title: '别的会话', mode: 'paper', status: 'running' }),
        ]}
        readSessionView={async (id) => {
          if (id === LIVE_EXECUTOR_SESSION_ID) throw new Error('no live');
          return id === 'es_other' ? viewOf({ positions: 1 }) : viewOf();
        }}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.query('[data-testid="session-trading-panel"]')).not.toBeNull();
    expect(mounted.text()).toContain('No live session');
    mounted.unmount();
  });

  test('没有绑定会话但存在实盘：默认只读展示实盘指标与持仓', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [
            { at: 1_000, equity: 4987.5 },
            { at: 2_000, equity: 5000 },
          ],
          hasOlder: false,
          marks: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const live = viewOf({
      title: 'Live',
      equity: '5000',
      pnl: '12.5',
      exposure: '9000',
      positionList: [positionOf('BTC/USDT')],
      openOrders: 2,
      approvals: 1,
    });
    const localeSource = createLocaleSource();
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-live"
        localeSource={localeSource}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), live)}
        quotes={quotesOf([quoteOf('BTC/USDT', 45_000, 2.27)])}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.text()).toContain('Read-only');
    expect(mounted.query('[data-testid="session-trading-live"]')).not.toBeNull();
    expect(mounted.query('[data-testid="session-trading-live-tag"]')?.textContent).toBe('Read-only · Running');
    expect(mounted.query('[data-testid="session-trading-live"] [data-row-part="detail"]')).toBeNull();
    expect(mounted.query('[data-testid="session-trading-row"]')).toBeNull();
    const summary = mounted.query('[data-testid="session-trading-metrics"]');
    expect(summary?.textContent).toContain('Equity');
    expect(summary?.textContent).toContain('+0.25%');
    expect(summary?.textContent).toContain('+12.50 USDT');
    expect(mounted.query('[data-testid="session-trading-picker"]')?.textContent).toContain('Live');
    const position = mounted.query('[data-testid="session-trading-position"]');
    expect(position?.textContent).toContain('Bitcoin');
    expect(position?.textContent).toContain('+12.50%');
    expect(position?.textContent).toContain('+2.27%');
    expect(position?.textContent).toContain('45,000.00');
    expect(position?.querySelector('[data-testid="session-trading-position-spark"]')).not.toBeNull();
    mounted.unmount();
  });

  test('持仓报价缺 spark 时从核心历史库补水合', async () => {
    const now = Date.now();
    const instrument = { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' };
    const position = positionOf('BTC/USDT:USDT', {
      instrument,
      qty: '0.5',
      avg: '40000',
      mark: '45000',
      unrealizedPnl: '2500',
      notional: '22500',
    });
    const full = quoteOf('BTC/USDT:USDT', 45_000, 2.27);
    const { spark: _spark, sparkTimes: _times, sparkAxis: _axis, ...bare } = full;
    const quote = { ...bare, key: instrumentRefKey(instrument), market: instrument.market };
    const readLine = vi.fn(async () => [
      { time: now - 3_600_000, value: 44_000, average: 44_100, volume: 1 },
      { time: now - 1_800_000, value: 45_000, average: 44_500, volume: 2 },
    ]);
    const history: InvestHistoryApi = {
      readLine,
      writeLine: vi.fn(async () => undefined),
    };
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-history-spark"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), viewOf({ positionList: [position] }))}
        quotes={quotesOf([quote])}
        history={history}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(readLine).toHaveBeenCalledWith({
      venue: 'binance',
      ticker: 'BTC/USDT:USDT',
      timeframe: '1m',
      session: 'spark',
    });
    const row = mounted.query('[data-testid="session-trading-position"]');
    expect(row?.querySelector('[data-testid="session-trading-position-spark"]')).not.toBeNull();
    expect(row?.textContent).toContain('+12.50%');
    mounted.unmount();
  });

  test('持仓详情在行情缺席时展示会话的标记轨迹与未实现盈亏', async () => {
    const now = Date.now();
    const instrument = { venue: 'binance', ticker: 'ANT/USDT:USDT', market: 'linear-usdt' };
    const position = positionOf('ANT/USDT:USDT', {
      instrument,
      qty: '0.35',
      avg: '115.41',
      mark: '125.61',
      unrealizedPnl: '3.57',
      notional: '43.96',
    });
    const mounted = mount(
      <PositionHoverContent
        t={fallbackTranslate}
        position={position}
        quote={undefined}
        marks={[
          { at: now - 120_000, mark: 120, avg: 115.41, qty: 0.35, volume: 0.2 },
          { at: now - 60_000, mark: 125.61, avg: 115.41, qty: 0.35, volume: 0.15 },
        ]}
        name="ANT/USDT:USDT"
        target={{ venue: 'binance', ticker: 'ANT/USDT:USDT', market: 'linear-usdt', family: 'perp' }}
        currency="USDT"
        colorScheme="cn"
        locale="en"
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(mounted.query('[data-testid="quote-hover-chart"]')?.getAttribute('data-status')).toBe('ready');
    expect(mounted.query('.dsh-invest-quote-chart-canvas')?.getAttribute('data-chart-bars')).toBe('2');
    expect(mounted.text()).not.toContain('走势读取失败');
    expect(mounted.text()).toContain('ANT/USDT:USDT');
    expect(mounted.text()).toContain('125.61');
    expect(mounted.text()).toContain('+8.84%');
    expect(mounted.text()).toContain('High');
    expect(mounted.text()).toContain('Low');
    expect(mounted.text()).toContain('Open');
    expect(mounted.text()).toContain('+3.57');
    expect(mounted.query('[data-testid="position-return-chart"]')).not.toBeNull();
    expect(mounted.query('[data-testid="quote-hover-chart"]')).not.toBeNull();
    mounted.unmount();
  });

  test('持仓详情在行情缺最高最低开盘时用 24 小时价格序列补齐', async () => {
    const quote = {
      ...quoteOf('BTC/USDT:USDT', 45_000, 0.46),
      spark: [44_999.5, 44_999.8, 45_000],
      sparkVolume: [1, 1, 1],
    };
    const position = positionOf('BTC/USDT:USDT', {
      instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' },
      qty: '0.022',
      avg: '47108.5',
      mark: '45_000',
      unrealizedPnl: '-46.39',
    });
    const mounted = mount(
      <PositionHoverContent
        t={fallbackTranslate}
        position={position}
        quote={quote}
        marks={undefined}
        name="BTC/USDT:USDT"
        target={{ venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt', family: 'perp' }}
        currency="USDT"
        colorScheme="cn"
        locale="en"
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(mounted.text()).toContain('High');
    expect(mounted.text()).toContain('Low');
    expect(mounted.text()).toContain('Open');
    expect(mounted.text()).toContain('45,000.00');
    expect(mounted.text()).toContain('44,999.50');
    mounted.unmount();
  });

  test('持仓详情的盈亏曲线与报价 24 小时价格共用时间范围', async () => {
    const start = Date.UTC(2026, 11, 21, 0, 0);
    const quote = {
      ...quoteOf('BTC/USDT:USDT', 45_000, 0.46),
      spark: [44_800, 44_900, 45_000],
      sparkTimes: [start, start + 12 * 3_600_000, start + 24 * 3_600_000],
      sparkAxis: { windows: [[start, start + 24 * 3_600_000] as const] },
    };
    const position = positionOf('BTC/USDT:USDT', {
      instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' },
      qty: '0.022',
      avg: '47108.5',
      mark: '45_000',
      unrealizedPnl: '-46.39',
    });
    const mounted = mount(
      <PositionHoverContent
        t={fallbackTranslate}
        position={position}
        quote={quote}
        marks={[{ at: start + 3_600_000, mark: 44_700, avg: 47108.5, qty: 0.022, volume: 1 }]}
        name="BTC/USDT:USDT"
        target={{ venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt', family: 'perp' }}
        currency="USDT"
        colorScheme="cn"
        locale="en"
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const startLabel = new Intl.DateTimeFormat('en-US', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).format(start);
    expect(mounted.query('[data-testid="position-return-chart"]')?.textContent).toContain(startLabel);
    mounted.unmount();
  });

  test('币本位反向合约按面值公式重估盈亏', () => {
    const position = positionOf('BTC/USD:USD', {
      instrument: { venue: 'binance', ticker: 'BTC/USD:USD', market: 'inverse-btc' },
      qty: '100',
      avg: '50000',
      mark: '50000',
      notional: '10000',
      unrealizedPnl: '0',
    });
    expect(positionPnlAt(position, 55_000)).toBeCloseTo(0.0181818, 6);
    const marked = markedPositionOf(position, quoteOf('BTC/USD:USD', 55_000, 10));
    expect(Number(marked.unrealizedPnl)).toBeCloseTo(0.0181818, 6);
    expect(marked.notional).toBe('10000');
  });

  test('权益行右上角显示账户权益的 24 小时涨幅', async () => {
    const now = 1_800_000_000_000;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [
            { at: now - 86_400_000, equity: 100 },
            { at: now, equity: 110 },
          ],
          hasOlder: false,
          marks: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-equity-24h"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), viewOf({ equity: '110', positions: 1 }))}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const summary = mounted.query('[data-testid="session-trading-metrics"]');
    expect(summary?.textContent).toContain('+10.00%');
    expect(summary?.textContent).toContain('110.00');
    const spark = summary?.querySelector('[data-testid="session-trading-equity-spark"]') as HTMLElement;
    expect(decodeURIComponent(spark.style.backgroundImage.replace(/^url\("data:image\/svg\+xml;charset=utf-8,/, '').replace(/\"\)$/, ''))).toContain('<line ');
    mounted.unmount();
  });

  test('最后一页不足 24 小时时继续读更早的权益历史', async () => {
    const now = Date.now();
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/equity')) {
        urls.push(url);
        const before = new URL(url, 'http://e2e.local').searchParams.get('before');
        const points = before === null || before === undefined
          ? [
            { at: now - 12 * 3_600_000, equity: 120 },
            { at: now, equity: 110 },
          ]
          : [
            { at: now - 24 * 3_600_000, equity: 100 },
            { at: now - 12 * 3_600_000, equity: 120 },
          ];
        return new Response(JSON.stringify({ points, hasOlder: before === null || before === undefined, marks: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }));
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-equity-older"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), viewOf({ equity: '110', positions: 1 }))}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const summary = mounted.query('[data-testid="session-trading-metrics"]');
    expect(summary?.querySelector('.dsh-invest-asset-session-trading-position-pct')?.textContent).toBe('+10.00%');
    expect(urls.some((url) => url.includes('before='))).toBe(true);
    mounted.unmount();
  });

  test('权益历史从 0 起步时，总收益率与总盈亏从第一笔正权益起算', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [
            { at: 1_000, equity: 0 },
            { at: 2_000, equity: 50 },
            { at: 3_000, equity: 60 },
          ],
          hasOlder: false,
          marks: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-equity-zero-start"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), viewOf({ equity: '60', positions: 1 }))}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const summary = mounted.query('[data-testid="session-trading-metrics"]');
    expect(summary?.textContent).toContain('+20.00%');
    expect(summary?.textContent).toContain('+10.00 USDT');
    mounted.unmount();
  });

  test('实盘账户的盈亏与收益率取资产页组合的已实现与未实现', async () => {
    const now = Date.now();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [
            { at: now - 86_400_000, equity: 100 },
            { at: now, equity: 80 },
          ],
          hasOlder: false,
          marks: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const liveView = viewOf({
      equity: '80',
      pnl: '20',
      positions: 1,
      accounts: [{
        accountId: 'acct-live',
        mode: 'live',
        equity: '80',
        cash: '50',
        currency: 'USDT',
      }] as unknown as ExecutorSessionView['accounts'],
    });
    const slices = [{
      id: 'acct:acct-live',
      scope: { kind: 'account', accountId: 'acct-live' },
      label: 'Live',
      asOf: 1,
      cash: 50,
      equity: 80,
      positions: [],
      exposure: { net: 0, gross: 0 },
      realizedPnl: 10,
      unrealizedPnl: 20,
      executor: {
        executorId: 'live:ex', pluginId: 'binance', kind: 'perp', venue: 'binance', mode: 'live', currency: 'USDT',
      },
    }];
    const portfolios = {
      subscribe(_options: unknown, handlers: { onPortfolios: (frame: { portfolios: unknown[]; failures: unknown[] }, meta: { asOf: number }) => void }) {
        handlers.onPortfolios({ portfolios: slices, failures: [] }, { asOf: 1 });
        return { stop() {}, refresh() {} };
      },
    } as unknown as InvestPortfoliosApi;
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-live-account"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), liveView)}
        portfolios={portfolios}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const summary = mounted.query('[data-testid="session-trading-metrics"]');
    expect(summary?.textContent).toContain('+60.00%');
    expect(summary?.textContent).toContain('+30.00 USDT');
    expect(summary?.textContent).toContain('80.00');
    expect(summary?.querySelector('.dsh-invest-asset-session-trading-position-pct')?.textContent).toBe('-20.00%');
    mounted.unmount();
  });

  test('资产页组合读不到时，实盘总收益率与总盈亏用会话账本兜底', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [
            { at: 1_000, equity: 1000 },
            { at: 2_000, equity: 1100 },
          ],
          hasOlder: false,
          marks: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const liveView = viewOf({
      equity: '80',
      pnl: '20',
      positions: 1,
      accounts: [{
        accountId: 'acct-live',
        mode: 'live',
        equity: '80',
        cash: '50',
        realizedPnl: '10',
        currency: 'USDT',
      }] as unknown as ExecutorSessionView['accounts'],
    });
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-live-fallback"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), liveView)}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const summary = mounted.query('[data-testid="session-trading-metrics"]');
    expect(summary?.textContent).toContain('+60.00%');
    expect(summary?.textContent).toContain('+30.00 USDT');
    mounted.unmount();
  });

  test('paper 账户的总盈亏按初始资金与当前权益算，不取权益历史', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [
            { at: 1_000, equity: 1000 },
            { at: 2_000, equity: 1100 },
          ],
          hasOlder: false,
          marks: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const bound = viewOf({
      equity: '1200',
      pnl: '200',
      positions: 1,
      accounts: [
        { accountId: 'paper-1', mode: 'paper', initialCash: 1000, equity: '1200' },
      ] as unknown as ExecutorSessionView['accounts'],
    });
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        localeSource={createLocaleSource()}
        listSessions={async () => [row('es_paper_perf', ['agent-1'], { title: '模拟盘', mode: 'paper', status: 'running' })]}
        readSessionView={reader(bound, viewOf())}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const summary = mounted.query('[data-testid="session-trading-metrics"]');
    expect(summary?.textContent).toContain('+20.00%');
    expect(summary?.textContent).toContain('+200.00 USDT');
    mounted.unmount();
  });

  test('权益曲线按时间画最近 24 小时，而不是固定点数', () => {
    const step = 5 * 60_000;
    const end = 2_000_000_000_000;
    const points = Array.from({ length: 300 }, (_, index) => ({
      at: end - (299 - index) * step,
      equity: index < 11 ? 999 : 10 + (index - 11) / 10,
    }));
    const chart = equityChartWindowOf(points);
    expect(chart.points).toHaveLength(289);
    expect(chart.from).toBe(end - 24 * 3_600_000);
    expect(chart.to).toBe(end);
    expect(chart.points[0]?.at).toBe(end - 24 * 3_600_000);
    expect(chart.points[0]?.equity).toBe(10);
    expect(chart.right).toHaveLength(289);
    expect(chart.equity24h).toBeDefined();
    expect(chart.points.every((point) => point.at >= end - 24 * 3_600_000)).toBe(true);
    expect(chart.points.every((point) => point.equity < 40)).toBe(true);
  });

  test('最近 24 小时没有可用的 24 小时基准时不编造涨跌幅', () => {
    const now = Date.now();
    const points = [
      { at: now - 111 * 3_600_000, equity: 52.4567722 },
      { at: now - 20.9 * 3_600_000, equity: 22.52531228 },
      { at: now, equity: 16.62943442 },
    ];
    const chart = equityChartWindowOf(points);
    expect(chart.from).toBe(now - 24 * 3_600_000);
    expect(chart.to).toBe(now);
    expect(chart.points.map((point) => point.at)).toEqual([now - 20.9 * 3_600_000, now]);
    expect(chart.equity24h).toBeUndefined();
  });

  test('行情报价缺席时，持仓收益率与迷你走势取会话快照', async () => {
    const instrument = { venue: 'binance', ticker: 'ANT/USDT:USDT', market: 'linear-usdt' };
    const now = Date.now();
    const position = positionOf('ANT/USDT:USDT', {
      instrument,
      qty: '0.35',
      avg: '115.41',
      mark: '125.61',
      unrealizedPnl: '3.57',
      notional: '43.96',
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [],
          hasOlder: false,
          marks: [{
            accountId: 'paper:account',
            instrument,
            points: [{ at: now - 60_000, mark: 120 }, { at: now - 30_000, mark: 125.61 }],
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-marks"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), viewOf({ positionList: [position] }))}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const row = mounted.query('[data-testid="session-trading-position"]');
    expect(row?.textContent).toContain('ANT/USDT:USDT');
    expect(row?.textContent).toContain('+8.84%');
    expect(row?.textContent).toContain('+3.57 USDT');
    expect(row?.textContent).not.toContain('Quantity');
    expect(row?.textContent).not.toContain('Entry');
    const spark = row?.querySelector('[data-testid="session-trading-position-spark"]') as HTMLElement;
    expect(decodeURIComponent(spark.style.backgroundImage.replace(/^url\("data:image\/svg\+xml;charset=utf-8,/, '').replace(/\"\)$/, ''))).toContain('<line ');
    mounted.unmount();
  });

  test('持仓推送新价后，持仓盈亏、权益与总收益率随即重算，不重读会话视图', async () => {
    const now = Date.now();
    let quoteSignal: AbortSignal | undefined;
    const initial = quoteOf('BTC/USDT', 110, 0);
    const live = liveQuotesOf([initial]);
    const position = positionOf('BTC/USDT', {
      qty: '1', avg: '100', mark: '110', unrealizedPnl: '10', notional: '110',
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/watchlist/quotes')) {
        quoteSignal = init?.signal ?? undefined;
        return new Response(JSON.stringify({ quotes: [initial] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [
            { at: now - 86_400_000, equity: 1000 },
            { at: now, equity: 1000 },
          ],
          marks: [],
          hasOlder: false,
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }));
    const readSessionView = vi.fn(reader(viewOf(), viewOf({ equity: '1000', pnl: '10', positionList: [position] })));
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-live-marks"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={readSessionView}
        quotes={live.api}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const positionRow = () => mounted.query('[data-testid="session-trading-position"]');
    const summary = () => mounted.query('[data-testid="session-trading-metrics"]');
    const equity24h = () => summary()?.querySelector('.dsh-invest-asset-session-trading-position-pct')?.textContent;
    expect(positionRow()?.textContent).toContain('+10.00%');
    expect(positionRow()?.textContent).toContain('+10.00 USDT');
    expect(summary()?.textContent).toContain('0.00%');
    expect(summary()?.textContent).toContain('0.00 USDT');
    expect(equity24h()).toBe('0.00%');
    expect(summary()?.textContent).toContain('1,000.00');
    const readsBefore = readSessionView.mock.calls.length;
    await flush(() => { live.publish([quoteOf('BTC/USDT', 120, 9.09)]); });
    expect(positionRow()?.textContent).toContain('+20.00%');
    expect(positionRow()?.textContent).toContain('+20.00 USDT');
    expect(summary()?.textContent).toContain('+1.00%');
    expect(summary()?.textContent).toContain('+10.00 USDT');
    expect(equity24h()).toBe('+1.00%');
    expect(summary()?.textContent).toContain('1,010.00');
    expect(readSessionView.mock.calls.length).toBe(readsBefore);
    mounted.unmount();
    expect(quoteSignal?.aborted).toBe(true);
  });

  test('持仓推送帧只带价格时，spark 由 /watchlist/quotes 慢字段快照补齐', async () => {
    const full = quoteOf('BTC/USDT', 45_000, 2.27);
    const { spark: _spark, ...fast } = full;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/watchlist/quotes')) {
        return new Response(JSON.stringify({ quotes: [full] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }));
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-slow"
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), viewOf({ positionList: [positionOf()] }))}
        quotes={quotesOf([fast])}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const row = mounted.query('[data-testid="session-trading-position"]');
    expect(row?.textContent).toContain('45,000.00');
    const spark = row?.querySelector('[data-testid="session-trading-position-spark"]') as HTMLElement;
    expect(decodeURIComponent(spark.style.backgroundImage.replace(/^url\("data:image\/svg\+xml;charset=utf-8,/, '').replace(/\"\)$/, ''))).toContain('<line ');
    mounted.unmount();
  });

  test('绑定的执行会话进下拉：实盘置顶，按最近创建列出，切换更新正文', async () => {
    const openSession = vi.fn();
    const localeSource = createLocaleSource();
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-menu"
        localeSource={localeSource}
        listSessions={async () => [
          row('es_old', ['agent-menu'], { createdAt: 10, title: '旧会话', mode: 'paper', status: 'stopped' }),
          row('es_new', ['agent-menu'], { createdAt: 20, title: '新会话', mode: 'paper', status: 'running' }),
          row('es_other', ['agent-2'], { createdAt: 30, title: '别人的会话' }),
        ]}
        readSessionView={reader(viewOf({ positions: 1 }), viewOf())}
        openSession={openSession}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    let rows = mounted.queryAll('[data-testid="session-trading-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.getAttribute('data-executor-session-id')).toBe('es_new');
    expect(rows[0]?.textContent).toContain('新会话');
    expect(rows[0]?.textContent).toContain('Paper');
    expect(rows[0]?.textContent).toContain('Running');
    expect(mounted.query('[data-testid="session-trading-picker"]')?.textContent).toContain('新会话');
    await flush(() => { (mounted.query('[data-testid="session-trading-picker"]') as HTMLButtonElement).click(); });
    const labels = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent ?? '');
    expect(labels.slice(0, 3)).toEqual(['Live', '新会话', '旧会话']);
    const old = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes('旧会话')) as HTMLButtonElement;
    await flush(() => { old.click(); });
    rows = mounted.queryAll('[data-testid="session-trading-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.getAttribute('data-executor-session-id')).toBe('es_old');
    expect(mounted.query('[data-testid="session-trading-picker"]')?.textContent).toContain('旧会话');
    (rows[0]?.querySelector('[data-testid="session-trading-open"]') as HTMLButtonElement).click();
    expect(openSession).toHaveBeenCalledWith('es_old', '旧会话');
    mounted.unmount();
  });

  test('组合指标给权益、总盈亏与总收益率，并列出持仓', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/equity')) {
        return new Response(JSON.stringify({
          points: [
            { at: 1_000, equity: 1200 },
            { at: 2_000, equity: 1234.5 },
          ],
          hasOlder: false,
          marks: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        localeSource={createLocaleSource()}
        listSessions={async () => [row('es_1', ['agent-1'], { title: '模拟盘', mode: 'paper', status: 'running' })]}
        readSessionView={reader(viewOf({
          equity: '1234.5',
          pnl: '10',
          exposure: '22500',
          positions: 2,
          approvals: 1,
          openOrders: 3,
        }))}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const summary = mounted.query('[data-testid="session-trading-metrics"]');
    expect(summary?.textContent).toContain('Equity');
    expect(summary?.textContent).toContain('1,234.50');
    expect(summary?.textContent).toContain('+2.88%');
    expect(summary?.textContent).toContain('+34.50 USDT');
    expect(mounted.queryAll('[data-testid="session-trading-position"]')).toHaveLength(2);
    expect(mounted.text()).toContain('Positions2');
    mounted.unmount();
  });

  test('列表读取失败时显示重试，重试后出现行', async () => {
    let attempts = 0;
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        localeSource={createLocaleSource()}
        listSessions={async () => {
          attempts += 1;
          if (attempts === 1) throw new Error('boom');
          return [row('es_1', ['agent-1'], { title: '恢复', mode: 'paper', status: 'running' })];
        }}
        readSessionView={reader(viewOf({ positions: 1 }))}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.text()).toContain('Could not load executor sessions');
    const retry = mounted.query('.dsh-invest-asset-session-trading-retry') as HTMLButtonElement;
    await flush(() => { retry.click(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(attempts).toBe(2);
    expect(mounted.text()).toContain('恢复');
    mounted.unmount();
  });

  test('主视图读取失败时保留绑定行，并可重试', async () => {
    let attempts = 0;
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        localeSource={createLocaleSource()}
        listSessions={async () => [row('es_1', ['agent-1'], { title: '会话', mode: 'paper', status: 'running' })]}
        readSessionView={async (id) => {
          if (id === LIVE_EXECUTOR_SESSION_ID) throw new Error('no live');
          attempts += 1;
          if (attempts <= 2) throw new Error('boom');
          return viewOf();
        }}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.text()).toContain('Could not load trading data');
    expect(mounted.query('[data-testid="session-trading-row"]')).not.toBeNull();
    const retry = mounted.query('.dsh-invest-asset-session-trading-retry') as HTMLButtonElement;
    await flush(() => { retry.click(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(attempts).toBe(3);
    expect(mounted.query('[data-testid="session-trading-metrics"]')).not.toBeNull();
    mounted.unmount();
  });

  test('视图增量订阅带当前会话工作区', async () => {
    const subscribe = vi.fn(() => () => {});
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        useSessions={useSessions}
        localeSource={createLocaleSource()}
        listSessions={async () => []}
        readSessionView={reader(viewOf(), viewOf({ asOfSeq: 1 }))}
        subscribeSessionView={subscribe}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(subscribe).toHaveBeenCalledWith(
      LIVE_EXECUTOR_SESSION_ID,
      2,
      expect.any(Object),
      '/tmp/ws',
    );
    mounted.unmount();
  });

  test('增量流断开时保留快照，不把背景降级当成读取失败', async () => {
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-stale"
        localeSource={createLocaleSource()}
        listSessions={async () => [row('es_1', ['agent-stale'], { title: '会话', mode: 'paper', status: 'running' })]}
        readSessionView={reader(viewOf({ asOfSeq: 1, positions: 1 }))}
        subscribeSessionView={(_id, _fromSeq, handlers) => {
          handlers.onError?.(new Error('down'));
          return () => {};
        }}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.query('[data-testid="session-trading-metrics"]')).not.toBeNull();
    expect(mounted.text()).not.toContain('Could not load trading data');
    mounted.unmount();
  });

  test('混合币种会话按账户和币种分别显示权益，不把人民币与 USDT 相加', async () => {
    const now = Date.now();
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/equity')) {
        urls.push(url);
        return new Response(JSON.stringify({
          points: [
            { at: now - 24 * 3_600_000, equity: 100, cash: 10 },
            { at: now, equity: 110, cash: 10 },
          ],
          hasOlder: false,
          marks: [],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const accounts = [
      { accountId: 'acct-cny', executorId: 'e-cny', mode: 'live', label: 'a-stock', currency: 'CNY', equity: '1000', cash: '100', realizedPnl: '0' },
      { accountId: 'acct-usdt', executorId: 'e-usdt', mode: 'live', label: 'crypto', currency: 'USDT', equity: '100', cash: '10', realizedPnl: '0' },
    ] as unknown as ExecutorSessionView['accounts'];
    const base = viewOf({
      accounts,
      positionList: [positionOf('600519', {
        accountId: 'acct-cny',
        instrument: { venue: 'test', ticker: '600519', market: 'spot' },
      })],
    });
    const mixed = {
      ...base,
      portfolio: { ...base.portfolio, currency: 'mixed', equity: '' },
    } as ExecutorSessionView;
    const mounted = mount(
      <SessionTradingSection
        sessionId="agent-1"
        useSessions={useSessions}
        localeSource={createLocaleSource()}
        listSessions={async () => [row('es_1', ['agent-1'], { title: '会话', mode: 'paper', status: 'running' })]}
        readSessionView={reader(mixed, mixed)}
      />,
    );
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    const text = mounted.text();
    expect(text).toContain('Equity · CNY');
    expect(text).toContain('Equity · USDT');
    expect(urls.some((url) => url.includes('account=acct-cny'))).toBe(true);
    expect(urls.some((url) => url.includes('account=acct-usdt'))).toBe(true);
    expect(mounted.queryAll('[data-testid="session-trading-metrics"]')).toHaveLength(2);
    mounted.unmount();
  });

  test('会话未就绪时不渲染', () => {
    const mounted = mount(
      <SessionTradingSection
        localeSource={createLocaleSource()}
        listSessions={async () => []}
      />,
    );
    expect(mounted.query('[data-testid="session-trading-panel"]')).toBeNull();
    mounted.unmount();
  });
});
