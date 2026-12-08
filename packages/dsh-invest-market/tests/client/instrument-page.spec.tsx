// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { createMarketInstrumentPage } from '../../src/client/pages/market-instrument-page.tsx';
import type { InstrumentDetailFace } from 'dsh-invest/client/service';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function faceOf(): { face: InstrumentDetailFace; created: Array<Record<string, unknown>> } {
  const created: Array<Record<string, unknown>> = [];
  const face = {
    create: (options: Record<string, unknown>) => {
      created.push(options);
      return {
        id: 'detail:1',
        controller: {},
        View: () => createElement('div', null, 'detail'),
        mount: () => () => undefined,
        dispose: () => undefined,
      };
    },
  } as unknown as InstrumentDetailFace;
  return { face, created };
}

describe('MarketInstrumentPage', () => {
  let container: HTMLDivElement;
  let root: Root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('页面变体默认可见，并把隐藏/切走交给 visibilityRoot 观察', () => {
    const { face, created } = faceOf();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const page = createMarketInstrumentPage(face);
    act(() => {
      root.render(createElement(page, {
        params: { ticker: 'BTCUSDT', price: 60000, changePct: 1.5 },
        back: () => undefined,
        t: (key: string) => key,
      }));
    });
    expect(created[0]).toMatchObject({
      target: { ticker: 'BTCUSDT' },
      variant: 'page',
      visible: true,
      quoteHint: { price: 60000, changePct: 1.5 },
    });
    expect(typeof created[0]?.visibilityRoot).toBe('function');
    act(() => { root.unmount(); });
  });

  it('把 venue/ticker/market 一起交给详情，页面不要求下游再拆 id', () => {
    const { face, created } = faceOf();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const page = createMarketInstrumentPage(face);
    act(() => {
      root.render(createElement(page, {
        params: { venue: 'BINANCE', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' },
        back: () => undefined,
        t: (key: string) => key,
      }));
    });
    expect(created[0]).toMatchObject({
      target: {
        venue: 'BINANCE', ticker: 'BTC/USDT:USDT', market: 'linear-usdt',
      },
    });
    act(() => { root.unmount(); });
  });
});
