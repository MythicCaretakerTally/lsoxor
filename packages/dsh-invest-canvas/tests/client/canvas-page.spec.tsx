// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 画布页面:没有工作区 / 空画布 / 读出一张画布并把卡片画出来。
 *
 * 只 mock 网络,不 mock 页面本身 —— 这一层测的是「列表 → 打开 → 渲染」这条链。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { CanvasDocument } from '../../src/shared/canvas.ts';
import { CanvasPage, type CanvasPageProps } from '../../src/client/components/canvas-page.tsx';
import { BUILTIN_CARD_TYPES } from '../../src/client/cards/builtin.tsx';
import { CANVAS_TYPES_SLOT } from '../../src/client/constants.ts';
import { createLocaleSource } from '../../src/client/i18n.ts';
import { fakeFetch, fakeInvestData, fakeLocale, fakeSlots } from './fake.ts';
import { mount, settle } from './kit.ts';

const document: CanvasDocument = {
  version: 1,
  name: '我的画布',
  createdAt: 1,
  updatedAt: 1,
  revision: 1,
  snap: { enabled: true, size: 16 },
  view: { x: 0, y: 0, zoom: 1 },
  cards: [{
    id: 'c-1',
    type: 'note',
    x: 40,
    y: 40,
    w: 240,
    h: 160,
    z: 1,
    enabled: true,
    config: { text: '看财报' },
  }],
  edges: [],
};

function slots() {
  const fake = fakeSlots();
  for (const entry of BUILTIN_CARD_TYPES) {
    fake.seat(CANVAS_TYPES_SLOT, entry.id, entry.component, {
      order: entry.component.cardType?.order,
      priority: 0,
    });
  }
  return fake;
}

function page(options: {
  readonly workspace?: string;
  readonly canvases?: readonly unknown[];
  readonly navGeometry?: CanvasPageProps['navGeometry'];
} = {}) {
  const localeSource = createLocaleSource();
  localeSource.set(fakeLocale('zh'));
  return createElement(CanvasPage, {
    slots: slots(),
    localeSource,
    data: fakeInvestData(null),
    open: { nav: { register: () => () => undefined, show: () => true }, openInstrument: () => true },
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    ...(options.navGeometry === undefined ? {} : { navGeometry: options.navGeometry }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('画布页面', () => {
  it('没有工作区时说明为什么不能保存,而不是转圈', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => ({ body: {} })));
    const view = mount(page());
    await settle();
    expect(view.text()).toContain('没有工作区');
    view.unmount();
  });

  it('列表为空时给新建入口', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => ({ body: { ok: true, data: { canvases: [] } } })));
    const view = mount(page({ workspace: '/tmp/workspace' }));
    await settle();
    expect(view.text()).toContain('还没有画布');
    expect(view.text()).toContain('新建');
    view.unmount();
  });

  it('打开第一张画布并渲染卡片与正文', async () => {
    const fetcher = fakeFetch((url) => {
      if (url.endsWith('/list')) {
        return {
          body: {
            ok: true,
            data: {
              canvases: [{
                slug: 'my-canvas',
                summary: { slug: 'my-canvas', name: '我的画布', cards: 1, edges: 0, updatedAt: 1, revision: 1 },
              }],
            },
          },
        };
      }
      if (url.endsWith('/resolve')) return { body: { ok: true, data: { resolved: null } } };
      return { body: { ok: true, data: { document } } };
    });
    vi.stubGlobal('fetch', fetcher);
    const view = mount(page({ workspace: '/tmp/workspace' }));
    await settle();
    await settle();
    await settle();
    expect(view.text()).toContain('我的画布');
    expect(view.text()).toContain('加卡');
    const textarea = view.query('textarea');
    expect(textarea).not.toBeNull();
    expect((textarea as HTMLTextAreaElement).value).toBe('看财报');
    view.unmount();
  });

  it('画布铺满：不吃导航内边距，只把底部控制件抬到导航条上方', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => ({ body: { ok: true, data: { canvases: [] } } })));
    const view = mount(page({
      workspace: '/tmp/workspace',
      navGeometry: { dock: 'bottom', inset: { bottom: 64 } },
    }));
    await settle();
    const root = view.query('.dsh-invest-canvas-root') as HTMLElement;
    expect(root.style.padding).toBe('');
    expect(root.style.paddingBottom).toBe('');
    expect(root.style.getPropertyValue('--dsh-invest-canvas-nav-bottom')).toBe('64px');
    view.unmount();
  });

  it('竖栏不抬底部控制件：导航条在左侧,底边还是整块画布', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => ({ body: { ok: true, data: { canvases: [] } } })));
    const view = mount(page({
      workspace: '/tmp/workspace',
      navGeometry: { dock: 'rail', inset: { left: 68 } },
    }));
    await settle();
    const root = view.query('.dsh-invest-canvas-root') as HTMLElement;
    expect(root.style.paddingLeft).toBe('');
    expect(root.style.getPropertyValue('--dsh-invest-canvas-nav-bottom')).toBe('0px');
    view.unmount();
  });
});
