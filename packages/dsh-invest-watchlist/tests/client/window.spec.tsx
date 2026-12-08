// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `watchlist:table` 窗口:描述符与正文接线。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { apply } from '../../src/client/index.tsx';
import { makeWatchlistWindow } from '../../src/client/window.tsx';
import { WATCHLIST_WINDOW_ID } from '../../src/client/constants.ts';
import { createLocaleSource } from '../../src/client/i18n.ts';
import { createWatchlistSettings } from '../../src/client/settings.ts';
import { flush, mount } from './helpers/kit.ts';
import { makeHost } from './helpers/host.ts';

vi.mock('../../src/client/components/grid-table.tsx', async () => {
  const { createElement: h } = await import('react');
  return { GridTable: () => h('div', { 'data-testid': 'grid-stub' }) };
});

/*
 * 主表在按需 chunk 里。这里把 chunk 边界换成同步导出；chunk 的产物形状由
 * scripts/verify.mjs 守，页面行为仍由本文件断言。
 */
vi.mock('../../src/client/chunk.ts', async () => {
  const { WatchlistSurface } = await import('../../src/client/components/watchlist-surface.tsx');
  return { loadClientChunk: async () => ({ WatchlistSurface }), CHUNK_REV: 'test' };
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (input.includes('/quotes')) return { ok: true, status: 200, json: async () => ({ quotes: [] }) };
    return {
      ok: true,
      status: 200,
      json: async () => ({
        document: { schemaVersion: 3, revision: 0, createdAt: 1, updatedAt: 1, groups: [], items: [] },
        revision: 0,
        source: 'file',
      }),
    };
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('窗口类型', () => {
  it('注册 id 正确、单例、不跟随标的、有默认几何', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const descriptor = host.windows[0] as Record<string, unknown>;
    expect(descriptor['id']).toBe(WATCHLIST_WINDOW_ID);
    expect(descriptor['singleton']).toBe(true);
    expect(descriptor['instrumentAware']).toBe(false);
    expect(descriptor['geometry']).toEqual({ w: 900, h: 560 });
    expect(typeof descriptor['component']).toBe('function');
  });

  it('窗口正文按 win.visible 渲染 surface', async () => {
    const localeSource = createLocaleSource();
    const settings = createWatchlistSettings();
    settings.attach({
      getSnapshot: () => ({ status: 'ready', value: {}, writable: true }),
      subscribe: () => () => undefined,
      async set() { return undefined; },
    });
    const Component = makeWatchlistWindow({ localeSource, settings });
    const view = mount(createElement(Component, {
      ctx: makeHost().ctx as never,
      invest: makeHost().invest as never,
      win: { visible: true },
      scope: { kind: 'global', workspaceId: null, sessionId: null },
      setTitle: () => undefined,
    } as never));
    await flush(async () => { await Promise.resolve(); });
    expect(view.query('[data-testid="watchlist-surface"]')).not.toBeNull();
    view.unmount();

    const hidden = mount(createElement(Component, {
      ctx: makeHost().ctx as never,
      invest: makeHost().invest as never,
      win: { visible: false },
      scope: { kind: 'session', workspaceId: null, sessionId: 's' },
      setTitle: () => undefined,
    } as never));
    await flush(async () => { await Promise.resolve(); });
    expect(hidden.query('[data-testid="watchlist-surface"]')).not.toBeNull();
    hidden.unmount();
  });
});
