// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { applyPanel } from '../../../../src/client/chart/contributions/adapters/panels.ts';
import type { PanelApi } from '../../../../src/shared/chart-contributions/types.ts';

function makeSeam() {
  const seen: Array<Record<string, unknown>> = [];
  const off = vi.fn();
  return {
    seen,
    seam: {
      registerSidePanel(d: unknown) {
        seen.push(d as Record<string, unknown>);
        return off;
      },
    },
    off,
  };
}

const api = {} as PanelApi;

describe('面板适配器', () => {
  it('把元数据透传，id 换成 DOM 形状', () => {
    const { seam, seen } = makeSeam();
    applyPanel({
      id: 'ccxt:venue', title: 'Venue', icon: 'dsh-invest-ccxt--venue',
      order: 5, width: 320, resizable: true, overlay: true, maximizable: true,
      mount: () => {},
    }, { seam, apiFor: () => api, dockStripFor: () => () => () => {}, warn: () => {} });
    expect(seen[0]).toMatchObject({
      id: 'ccxt--venue',
      title: 'Venue',
      icon: 'dsh-invest-ccxt--venue',
      order: 5,
      width: 320,
      resizable: true,
      overlay: true,
      maximizable: true,
    });
  });

  it('mount 拿到一个 host div 与面板 api；销毁时调 dispose 并移除 host', () => {
    const { seam, seen } = makeSeam();
    const dispose = vi.fn();
    const body = document.createElement('div');
    const header = { slot: document.createElement('div'), setMaximized: vi.fn() };
    const dockStrip = vi.fn(() => () => {});
    let received: HTMLElement | undefined;
    applyPanel({
      id: 'p:x', title: 'X', icon: 'i',
      mount(container) { received = container; return dispose; },
    }, { seam, apiFor: (_ctx, extra) => ({ ...api, headerSlot: extra.slot } as PanelApi), dockStripFor: () => dockStrip, warn: () => {} });
    const handle = (seen[0]!['mount'] as (ctx: unknown, body: HTMLElement, header: unknown) => { destroy(): void })(
      {}, body, header,
    );
    expect(received?.className).toContain('dsh-invest-ext-contribution-host');
    expect(received?.parentElement).toBe(body);
    handle.destroy();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(received?.isConnected).toBe(false);
  });

  it('fill: 松开 Vela 面板 body 的内边距与滚动，销毁时还原', () => {
    const { seam, seen } = makeSeam();
    const body = document.createElement('div');
    body.style.padding = '8px';
    body.style.overflow = 'auto';
    applyPanel({
      id: 'p:x', title: 'X', icon: 'i', fill: true, mount: () => {},
    }, { seam, apiFor: () => api, dockStripFor: () => () => () => {}, warn: () => {} });
    const handle = (seen[0]!['mount'] as (c: unknown, b: HTMLElement, h: unknown) => { destroy(): void })(
      {}, body, { slot: document.createElement('div'), setMaximized: vi.fn() },
    );
    expect(body.style.padding).toBe('0px');
    expect(body.style.overflow).toBe('hidden');
    handle.destroy();
    expect(body.style.padding).toBe('8px');
    expect(body.style.overflow).toBe('auto');
  });

  it('mount 抛错不外泄，且 body 里不留半张 DOM', () => {
    const { seam, seen } = makeSeam();
    const warn = vi.fn();
    const body = document.createElement('div');
    applyPanel({
      id: 'p:x', title: 'X', icon: 'i',
      mount: () => { throw new Error('boom'); },
    }, { seam, apiFor: () => api, dockStripFor: () => () => () => {}, warn });
    expect(() => (seen[0]!['mount'] as (c: unknown, b: HTMLElement, h: unknown) => unknown)(
      {}, body, { slot: document.createElement('div'), setMaximized: vi.fn() },
    )).not.toThrow();
    expect(body.children).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('onOpen 抛错只警告', () => {
    const { seam, seen } = makeSeam();
    const warn = vi.fn();
    applyPanel({
      id: 'p:x', title: 'X', icon: 'i',
      mount: () => {},
      onOpen: () => { throw new Error('boom'); },
    }, { seam, apiFor: () => api, dockStripFor: () => () => () => {}, warn });
    const handle = (seen[0]!['mount'] as (c: unknown, b: HTMLElement, h: unknown) => { onOpen(): void })(
      {}, document.createElement('div'), { slot: document.createElement('div'), setMaximized: vi.fn() },
    );
    expect(() => handle.onOpen()).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
