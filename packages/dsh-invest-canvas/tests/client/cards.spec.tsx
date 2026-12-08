/**
 * 内置卡片:数据三态、自选报价、K 线入口、笔记写回、agent 任意渲染。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { CanvasCard } from '../../src/shared/canvas.ts';
import type { CanvasCardProps } from '../../src/client/card-contract.ts';
import { fallbackTranslate } from '../../src/client/i18n.ts';
import {
  AgentCard,
  CanvasAgentContext,
  KlineCard,
  NoteCard,
  QuoteCard,
  WatchlistCard,
} from '../../src/client/cards/builtin.tsx';
import { fakeDataPort } from './fake.ts';
import { mount, settle } from './kit.ts';

function card(overrides: Partial<CanvasCard> = {}): CanvasCard {
  return {
    id: 'c-1',
    type: 'quote',
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    z: 1,
    enabled: true,
    config: {},
    ...overrides,
  };
}

function props(overrides: Partial<CanvasCardProps> = {}): CanvasCardProps {
  return {
    card: card(),
    active: true,
    data: fakeDataPort({ value: { rows: [] } }),
    t: fallbackTranslate,
    openInstrument: () => false,
    openPage: () => false,
    ...overrides,
  };
}

/** 受控输入框:走原生 setter 再派发 input,React 才认这次改动。 */
function typeInto(input: Element | undefined, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input?.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('行情卡', () => {
  it('把 dataset 的行画成名称 / 数值 / 涨跌幅', async () => {
    const view = mount(createElement(QuoteCard, props({
      card: card({ subscription: { id: 'sina:global' } }),
      resolved: { id: 'sina:global', via: 'dataset' },
      data: fakeDataPort({ value: { rows: [{ name: 'BTC', price: 100, pct: 2.5 }] } }),
    })));
    await settle();
    expect(view.text()).toContain('BTC');
    expect(view.text()).toContain('100');
    expect(view.text()).toContain('+2.50%');
    view.unmount();
  });

  it('场景解析的订阅把 via 交给页面端口', async () => {
    const port = fakeDataPort({ value: { rows: [] } });
    const view = mount(createElement(QuoteCard, props({
      card: card({ subscription: { id: 'market:global', scene: 'market:global' } }),
      resolved: { id: 'market:global', via: 'scene' },
      data: port,
    })));
    await settle();
    expect(port.calls.subscribes).toBe(1);
    expect(port.calls.vias).toEqual(['scene']);
    view.unmount();
  });

  it('订阅解析不到时说「不可用」,不是空白', async () => {
    const view = mount(createElement(QuoteCard, props({
      card: card({ subscription: { id: 'nope:missing' } }),
      unresolved: true,
    })));
    await settle();
    expect(view.text()).toContain('Subscription unavailable');
    view.unmount();
  });

  it('失败给重试入口', async () => {
    const view = mount(createElement(QuoteCard, props({
      card: card({ subscription: { id: 'sina:global' } }),
      resolved: { id: 'sina:global', via: 'dataset' },
      data: fakeDataPort({ fail: { code: 'upstream', message: '上游挂了' } }),
    })));
    await settle();
    expect(view.text()).toContain('上游挂了');
    expect(view.text()).toContain('Retry');
    view.unmount();
  });
});

describe('自选卡', () => {
  it('用报价面画行;没有报价面时说明不可用', async () => {
    const view = mount(createElement(WatchlistCard, props({
      card: card({ type: 'watchlist', config: { ids: ['a:1'] } }),
      data: fakeDataPort({ quotes: [{ key: instrumentRefKey({ venue: 'a', ticker: '1' }), ticker: '1', name: 'A', price: 1.23, pct: -1.2, chg: -0.02 }] }),
    })));
    await settle();
    expect(view.text()).toContain('A');
    expect(view.text()).toContain('1.23');
    expect(view.text()).toContain('-1.20%');
    view.unmount();
  });
});

describe('K 线卡', () => {
  it('结构化 target 往返:标题 / 报价 / 打开详情都读它', async () => {
    const target = { venue: 'BINANCE', market: 'spot', ticker: 'BTC/USDT' };
    const openInstrument = vi.fn(() => true);
    const openPage = vi.fn(() => true);
    const port = fakeDataPort({
      quotes: [{ key: instrumentRefKey({ venue: 'BINANCE', ticker: 'BTC/USDT', market: 'spot' }), ticker: 'BTC/USDT', price: 100, pct: 1.5, chg: 1, spark: [1, 2, 1.5, 3] }],
    });
    const view = mount(createElement(KlineCard, props({
      card: card({ type: 'kline', config: { target, timeframe: '1h' } }),
      data: port,
      openInstrument,
      openPage,
    })));
    await settle();
    expect(view.text()).toContain('BINANCE:spot:BTC/USDT');
    expect(port.calls.quoteTargets).toEqual([[{ venue: 'BINANCE', ticker: 'BTC/USDT', market: 'spot' }]]);
    expect(view.text()).toContain('Open chart');
    const button = view.queryAll('button').find((one) => (one.textContent ?? '').includes('Open chart'));
    expect(button).toBeDefined();
    act(() => { (button as HTMLElement | undefined)?.click(); });
    expect(openInstrument).toHaveBeenCalledWith(target);
    expect(openPage).not.toHaveBeenCalled();
    view.unmount();
  });

  it('编辑框手输一次:保存的是结构化 target,不是串', async () => {
    const setConfig = vi.fn();
    const view = mount(createElement(KlineCard, props({
      card: card({ type: 'kline', config: { timeframe: '1d' } }),
      edit: { setConfig, setSubscription: vi.fn() },
    })));
    const settings = view.query('button[aria-label="Card settings"]');
    act(() => { (settings as HTMLElement | null)?.click(); });
    const [symbol, timeframe] = view.queryAll('input');
    typeInto(symbol, 'BINANCE:spot:BTC/USDT');
    typeInto(timeframe, '1h');
    const apply = view.queryAll('button').find((one) => (one.textContent ?? '').includes('Apply'));
    expect(apply).toBeDefined();
    act(() => { (apply as HTMLElement | undefined)?.click(); });
    expect(setConfig).toHaveBeenCalledWith({
      target: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
      timeframe: '1h',
    });
    const saved = setConfig.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(saved).not.toHaveProperty('instrumentId');
    expect(typeof saved['target']).toBe('object');
    // 存回去的配置能直接再画出来(结构化往返)。
    view.rerender(createElement(KlineCard, props({
      card: card({ type: 'kline', config: saved }),
      edit: { setConfig, setSubscription: vi.fn() },
    })));
    expect(view.text()).toContain('binance:spot:BTC/USDT');
    view.unmount();
  });

  it('迷你走势线色取最后一点对昨收，首点回落但仍高于昨收按涨色', async () => {
    const target = { venue: 'BINANCE', market: 'spot', ticker: 'BTC/USDT' };
    const port = fakeDataPort({
      quotes: [{
        key: instrumentRefKey({ venue: 'BINANCE', ticker: 'BTC/USDT', market: 'spot' }),
        ticker: 'BTC/USDT',
        price: 11.5,
        prevClose: 11,
        pct: 4.55,
        chg: 0.5,
        spark: [12, 11, 11.5],
      }],
    });
    const view = mount(createElement(KlineCard, props({
      card: card({ type: 'kline', config: { target, timeframe: '1h' } }),
      data: port,
    })));
    await settle();
    expect(view.query('.dsh-invest-canvas-spark')?.getAttribute('data-trend')).toBe('up');
    view.unmount();
  });

  it('旧 instrumentId 配置不再被反解:卡片为空,点开只落一级页', async () => {
    const openInstrument = vi.fn(() => true);
    const openPage = vi.fn(() => true);
    const port = fakeDataPort({
      quotes: [{ key: instrumentRefKey({ venue: 'BINANCE', ticker: 'BTC/USDT', market: 'spot' }), ticker: 'BTC/USDT', price: 100, pct: 1.5, chg: 1 }],
    });
    const view = mount(createElement(KlineCard, props({
      card: card({ type: 'kline', config: { instrumentId: 'BINANCE:spot:BTC/USDT', timeframe: '1h' } }),
      data: port,
      openInstrument,
      openPage,
    })));
    await settle();
    expect(view.text()).toContain('Set the symbol and timeframe');
    expect(view.text()).not.toContain('BINANCE:spot:BTC/USDT');
    expect(port.calls.quotes).toBe(0);
    const button = view.queryAll('button').find((one) => (one.textContent ?? '').includes('Open chart'));
    act(() => { (button as HTMLElement | undefined)?.click(); });
    expect(openInstrument).not.toHaveBeenCalled();
    expect(openPage).toHaveBeenCalledWith('chart');
    view.unmount();
  });

  it('没填标的时给设置提示', async () => {
    const view = mount(createElement(KlineCard, props({ card: card({ type: 'kline', config: {} }) })));
    await settle();
    expect(view.text()).toContain('Set the symbol and timeframe');
    view.unmount();
  });
});

describe('笔记卡', () => {
  it('输入后防抖写回 config', async () => {
    vi.useFakeTimers();
    const setConfig = vi.fn();
    const view = mount(createElement(NoteCard, props({
      card: card({ type: 'note', config: { text: '' } }),
      edit: { setConfig, setSubscription: vi.fn() },
    })));
    const textarea = view.query('textarea');
    expect(textarea).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(textarea, '看财报');
      textarea!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => { vi.advanceTimersByTime(600); });
    expect(setConfig).toHaveBeenCalledWith({ text: '看财报' });
    view.unmount();
  });

  it('只读场景没有输入框', () => {
    const view = mount(createElement(NoteCard, props({ card: card({ type: 'note', config: { text: '已有' } }) })));
    expect(view.query('textarea')).toBeNull();
    expect(view.text()).toContain('已有');
    view.unmount();
  });
});

describe('自定义卡', () => {
  it('下游注册的渲染器拿到任意渲染', async () => {
    function Renderer(): ReactElement {
      return createElement('div', null, 'agent-render');
    }
    const view = mount(createElement(CanvasAgentContext.Provider, {
      value: new Map([['hello', Renderer]]),
    }, createElement(AgentCard, props({
      card: card({ type: 'agent', config: { renderer: 'hello', options: { n: 1 } } }),
    }))));
    expect(view.text()).toContain('agent-render');
    view.unmount();
  });

  it('缺渲染器时给出 id,不是空白', () => {
    const view = mount(createElement(AgentCard, props({
      card: card({ type: 'agent', config: { renderer: 'nope' } }),
    })));
    expect(view.text()).toContain('Missing renderer');
    expect(view.text()).toContain('nope');
    view.unmount();
  });
});
