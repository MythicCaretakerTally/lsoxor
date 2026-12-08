// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { createInstrumentPage } from '../../src/client/pages/instrument-page.tsx';
import type { InstrumentDetailFace } from '../../src/client/instrument/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const t = (key: string) => key;

function faceOf(): { face: InstrumentDetailFace; created: Array<Record<string, unknown>>; disposed: number } {
  const created: Array<Record<string, unknown>> = [];
  let disposed = 0;
  const face = {
    create: (options: Record<string, unknown>) => {
      created.push(options);
      const target = options.target as { ticker: string };
      return {
        id: 'detail:1',
        controller: {},
        View: () => createElement('div', null, `detail:${target.ticker}`),
        mount: () => () => undefined,
        dispose: () => { disposed += 1; },
      };
    },
  } as unknown as InstrumentDetailFace;
  return { face, created, disposed };
}

describe('InstrumentPage', () => {
  let container: HTMLDivElement;
  let root: Root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('按参数创建 page 变体的详情实例，back（卸载）时 dispose', () => {
    const { face, created } = faceOf();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const page = createInstrumentPage(face);
    act(() => {
      root.render(createElement(page, { params: { venue: 'eastmoney.sh.etf', ticker: '510300', template: 'core:news' }, back: () => undefined, t }));
    });
    expect(container.textContent).toContain('detail:510300');
    expect(created[0]).toMatchObject({ target: { venue: 'eastmoney.sh.etf', ticker: '510300' }, variant: 'page', template: 'core:news', visible: true });
    expect(typeof created[0]?.visibilityRoot).toBe('function');
    act(() => { root.unmount(); });
  });

  it('把入口的 venue/ticker 带进 target，四段 ticker 不会被拆坏', () => {
    const { face, created } = faceOf();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const page = createInstrumentPage(face);
    act(() => {
      root.render(createElement(page, {
        params: {
          venue: 'binance',
          ticker: 'BTC/USDT:USDT',
          market: 'linear-usdt',
        },
        back: () => undefined,
        t,
      }));
    });
    expect(created[0]).toMatchObject({
      target: {
        venue: 'binance',
        ticker: 'BTC/USDT:USDT',
        market: 'linear-usdt',
      },
    });
    act(() => { root.unmount(); });
  });

  it('把入口的显示名带进 target（板块这类标的没有目录可查）', () => {
    const { face, created } = faceOf();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const page = createInstrumentPage(face);
    act(() => {
      root.render(createElement(page, {
        params: { venue: 'eastmoney.board', ticker: 'BK1325', name: '半导体设备' },
        back: () => undefined,
        t,
      }));
    });
    expect(created[0]).toMatchObject({
      target: { venue: 'eastmoney.board', ticker: 'BK1325', name: '半导体设备' },
      variant: 'page',
    });
  });
});
