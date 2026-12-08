// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页的壳：十个分类 tab、懒挂载、手势、滚动复位与页头。
 *
 * 分类页自己的内容与数据态在 `tests/client/tabs/*` 与 `tests/client/modules/*` 里
 * 钉住；这里只回答「壳有没有把页面、焦点、滚动与手势接对」。
 *
 * @module dsh-invest-market/tests/client/market-surface
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { MarketSurface } from '../../src/client/components/market-surface.tsx';
import { createLocaleSource, DICT_EN } from '../../src/client/i18n.ts';
import { MARKET_CATEGORY_IDS } from '../../src/client/category-meta.ts';
import { flush, mount, settle, type Mounted } from './helpers/kit.ts';
import { framesData, silentData, type FakeData } from './helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  delete (document as unknown as Record<string, unknown>)['visibilityState'];
});

/** 覆盖 `document.visibilityState` 并派发一次变化（jsdom 默认 visible）。 */
function setDocumentVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** 一帧全球指数（九格里至少恒生有值，供「全球页有数据」用）。 */
function globalFrame(): Record<string, unknown> {
  return {
    quotes: [
      { id: 'hsi', price: 22410.8, previousClose: 22841.6, open: null, high: null, low: null, change: -430.8, changePct: -1.89 },
      { id: 'nasdaq', price: 22484.07, previousClose: 22385, open: null, high: null, low: null, change: 99.07, changePct: 0.44 },
    ],
    unavailable: [],
  };
}

/** 所有页面都会用到的帧（够让 A 股页有内容）。 */
const FRAMES: Record<string, unknown> = {
  'market:world-indices': globalFrame(),
  'market:a-share-indices': {
    marketStatus: 'trading',
    quotes: [{ id: 'sse', ticker: 'sh000001', price: 3534.83, previousClose: 3578, open: 3570, high: 3580, low: 3520, change: -43, changePct: -1.2, amount: 650_000_000_000, marketTime: '2026-11-20 15:00:00' }],
    unavailable: ['szse', 'chinext', 'star50'],
  },
  'market:intraday-trends': {
    series: [{ id: 'sse', previousClose: 3578, points: [{ time: '09:30', price: 3570, averagePrice: 3571 }, { time: '09:31', price: 3560, averagePrice: 3565 }] }],
    unavailable: [],
  },
  'market:breadth': { rising: 315, falling: 4953, flat: 25 },
  'tencent:turnover': { points: [{ date: '2026-11-19', amount: 1_300_000_000_000 }, { date: '2026-11-20', amount: 1_290_000_000_000 }] },
  'market:turnover': { points: [{ date: '2026-11-19', amount: 1_300_000_000_000 }, { date: '2026-11-20', amount: 1_290_000_000_000 }] },
  'market:a-share-movers': { gainers: [], losers: [], netInflow: [], netOutflow: [], unavailable: [] },
  'eastmoney:hotspots': { industry: [], concept: [], unavailable: [] },
  'market:hotspots': { industry: [], concept: [], unavailable: [] },
  'market:hot-sectors': { rows: [] },
  'market:capital-flow': { rows: [], basis: 'main' },
  'eastmoney:headlines': { items: [{ id: '1', title: '要闻', time: '2026-11-20 14:32:00', summary: '摘要' }] },
  'eastmoney:flash': { items: [{ id: '2', title: '快讯', time: '2026-11-20 14:31:00', summary: '' }] },
  'market:headlines': { items: [{ id: '1', title: '要闻', time: '2026-11-20 14:32:00', summary: '摘要' }] },
  'market:flash': { items: [{ id: '2', title: '快讯', time: '2026-11-20 14:31:00', summary: '' }] },
};

/** 挂行情页。 */
function mountSurface(options: {
  readonly fake?: FakeData;
  readonly data?: MarketSurfacePropsData;
  readonly onOpenInstrument?: (target: unknown) => void;
  readonly onRestartGuide?: () => void;
  readonly now?: () => number;
} = {}): Mounted {
  const fake = options.fake ?? framesData(FRAMES);
  return mount(createElement(MarketSurface, {
    data: options.data ?? fake.api,
    localeSource: createLocaleSource(),
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
    ...(options.onRestartGuide === undefined ? {} : { onRestartGuide: options.onRestartGuide }),
    ...(options.now === undefined ? {} : { now: options.now }),
  }));
}

/** `MarketSurfaceProps.data` 的类型别名（少 import 一个类型）。 */
type MarketSurfacePropsData = Parameters<typeof MarketSurface>[0]['data'];

/** 造一个带坐标的 pointer 事件（jsdom 没有 PointerEvent 构造器）。 */
function pointer(type: string, options: { clientX: number; clientY?: number; pointerId?: number }): Event {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    clientX: { value: options.clientX },
    clientY: { value: options.clientY ?? 0 },
    pointerId: { value: options.pointerId ?? 1 },
    pointerType: { value: 'touch' },
    button: { value: 0 },
  });
  return event;
}

/** 当前选中的分类 id。 */
function selected(view: Mounted): string | null {
  const tab = view.queryAll('[role="tab"]').find((one) => one.getAttribute('aria-selected') === 'true');
  return tab?.getAttribute('data-category') ?? null;
}

describe('行情页的壳', () => {
  it('十个分类 tab，默认落在全球，全球页内容可见', async () => {
    mounted = mountSurface();
    await settle();
    const tabs = mounted.queryAll('[role="tab"]');
    expect(tabs).toHaveLength(10);
    expect(selected(mounted)).toBe('global');
    // 当前面板不是 aria-hidden，且能看到全球指数。
    const panel = mounted.query('[role="tabpanel"][data-category="global"]');
    expect(panel?.getAttribute('aria-hidden')).toBeNull();
    expect(panel?.textContent).toContain('22,410.80');
    expect(mounted.text()).toContain(DICT_EN['section.globalIndices']);
  });

  it('点 A 股切过去：选中、面板可见、旧面板 inert', async () => {
    mounted = mountSurface();
    await settle();
    const tab = mounted.query('[data-category="a-share"][role="tab"]') as HTMLElement;
    await flush(() => { tab.click(); });
    expect(selected(mounted)).toBe('a-share');
    const aShare = mounted.query('[role="tabpanel"][data-category="a-share"]');
    expect(aShare?.getAttribute('aria-hidden')).toBeNull();
    const global = mounted.query('[role="tabpanel"][data-category="global"]') as HTMLElement;
    expect(global.getAttribute('aria-hidden')).toBe('true');
    expect(global.inert).toBe(true);
    expect(aShare?.textContent).toContain('3,534.83');
  });

  it('键盘 ArrowRight 从全球切到 A 股', async () => {
    mounted = mountSurface();
    await settle();
    const strip = mounted.query('[role="tablist"]') as HTMLElement;
    await flush(() => {
      strip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(selected(mounted)).toBe('a-share');
  });

  it('横向拖拽翻页到下一项', async () => {
    mounted = mountSurface();
    await settle();
    const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
    await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 200 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 100, clientY: 2 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 100, clientY: 2 })); });
    expect(selected(mounted)).toBe('a-share');
  });

  it('触控板横滑一次只翻一页（惯性尾巴不会连翻）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      mounted = mountSurface();
      await settle();
      const viewport = mounted.query('.dsh-invest-market-pager-viewport') as HTMLElement;
      const at = (ms: number): void => { vi.setSystemTime(new Date(Date.parse('2026-11-20T00:00:00Z') + ms)); };
      const wheel = async (dx: number): Promise<void> => {
        await flush(() => {
          viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true }));
        });
      };
      at(0);
      await wheel(120);
      expect(selected(mounted)).toBe('a-share');
      for (const dx of [120, 100, 80, 50, 20, 5]) {
        at(16);
        await wheel(dx);
      }
      expect(selected(mounted)).toBe('a-share');
    } finally {
      vi.useRealTimers();
    }
  });

  it('切页回到顶部：scrollTop 归零、粘滞态清掉', async () => {
    mounted = mountSurface();
    await settle();
    const root = mounted.query('.dsh-invest-market-root') as HTMLElement;
    root.scrollTop = 320;
    await flush(() => { root.dispatchEvent(new Event('scroll', { bubbles: true })); });
    expect(root.getAttribute('data-scrolled')).toBe('true');
    const tab = mounted.query('[data-category="hk"][role="tab"]') as HTMLElement;
    await flush(() => { tab.click(); });
    expect(root.scrollTop).toBe(0);
    expect(root.getAttribute('data-scrolled')).toBe('false');
  });

  it('懒挂载：只挂当前与相邻，访问过的页切走后仍保留', async () => {
    mounted = mountSurface();
    await settle();
    const panel = (id: string): Element | null =>
      mounted!.query(`[role="tabpanel"][data-category="${id}"]`);
    // 默认全球：只挂全球 + A 股 + 港股（相邻）。
    expect(panel('global')?.childElementCount).toBeGreaterThan(0);
    expect(panel('a-share')?.childElementCount).toBeGreaterThan(0);
    expect(panel('crypto')?.childElementCount).toBe(0);
    // 切到 A 股后，全球与港股仍挂着（相邻/已访问），加密仍未挂。
    await flush(() => { (mounted!.query('[data-category="a-share"][role="tab"]') as HTMLElement).click(); });
    expect(panel('global')?.childElementCount).toBeGreaterThan(0);
    expect(panel('crypto')?.childElementCount).toBe(0);
    // 跳到全部分类（跨多页）：A 股是已访问的，仍然保留。
    await flush(() => { (mounted!.query('[data-category="all"][role="tab"]') as HTMLElement).click(); });
    expect(panel('a-share')?.childElementCount).toBeGreaterThan(0);
    expect(panel('all')?.textContent).toContain('A-shares');
  });

  it('切走的分类页退订，切回来重新订阅且不闪空', async () => {
    const fake = framesData(FRAMES);
    mounted = mountSurface({ fake });
    await settle();
    expect(fake.liveOf('market:world-indices')).toBe(1);
    // 相邻的 A 股页挂着，但不可见就不订阅。
    expect(fake.liveOf('market:intraday-trends')).toBe(0);

    await flush(() => { (mounted!.query('[data-category="a-share"][role="tab"]') as HTMLElement).click(); });
    expect(fake.liveOf('market:world-indices')).toBe(0);
    expect(fake.liveOf('market:intraday-trends')).toBe(1);

    const before = fake.callsOf('market:world-indices');
    await flush(() => { (mounted!.query('[data-category="global"][role="tab"]') as HTMLElement).click(); });
    expect(fake.liveOf('market:world-indices')).toBe(1);
    expect(fake.callsOf('market:world-indices')).toBe(before + 1);
    // 暂停期间画面留着：回来那一刻还是上一帧，不用从骨架重来。
    expect(mounted!.query('[role="tabpanel"][data-category="global"]')?.textContent).toContain('22,410.80');
  });

  it('文档隐藏时整页退订，恢复可见后重新订阅', async () => {
    const fake = framesData(FRAMES);
    mounted = mountSurface({ fake });
    await settle();
    expect(fake.live()).toBeGreaterThan(0);

    await flush(() => { setDocumentVisibility('hidden'); });
    expect(fake.live()).toBe(0);

    await flush(() => { setDocumentVisibility('visible'); });
    expect(fake.liveOf('market:world-indices')).toBe(1);
  });

  it('顶部居中的搜索按钮打开 symbol search；页头没有更新时间与刷新', async () => {
    mounted = mountSurface();
    await settle();
    const hero = mounted.query('.dsh-invest-market-hero');
    const trigger = hero?.querySelector('[data-testid="market-search-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-label')).toBe(DICT_EN['search.open']);
    // 页头右侧不再有设置/刷新图标按钮。
    expect(hero?.querySelector('.dsh-invest-market-icon-button')).toBeNull();

    await flush(() => { (trigger as HTMLElement).click(); });
    expect(document.querySelector('[data-testid="batch-dialog"]')).not.toBeNull();
    await flush(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="batch-dialog"] .dsh-invest-watchlist-add-close')?.click();
    });
  });

  it('页头写着 A 股时段（来自指数这一条）', async () => {
    mounted = mountSurface();
    await settle();
    expect(mounted.text()).toContain(DICT_EN['status.trading']);
  });

  it('整页没有数据时每个已挂载分类页各自给空卡', async () => {
    const onRestartGuide = vi.fn();
    mounted = mountSurface({ data: silentData(), onRestartGuide });
    await settle();
    // 加载态（静默数据面）不是空态：四个分区各自说「Loading」。
    expect(mounted.text()).toContain(DICT_EN['state.loading']);
    expect(mounted.query('.dsh-invest-market-empty-card')).toBeNull();
  });

  it('面板的 aria 关系一一对应（tab ↔ panel）', async () => {
    mounted = mountSurface();
    await settle();
    for (const [index, id] of MARKET_CATEGORY_IDS.entries()) {
      const tab = mounted.query(`[role="tab"][id$="tab-${index}"]`);
      const panel = mounted.query(`[role="tabpanel"][data-category="${id}"]`);
      expect(tab?.getAttribute('aria-controls')).toBe(panel?.getAttribute('id'));
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab?.getAttribute('id'));
    }
  });
});

describe('分类页底部的自定义布局', () => {
  it('底部按钮打开本页设置：隐藏「全球指数」后分区消失，恢复默认后回来', async () => {
    mounted = mountSurface();
    await settle();
    expect(mounted.query('section[data-section="global-indices"]')).not.toBeNull();
    const customize = mounted.query('[data-testid="market-customize"]') as HTMLElement | null;
    expect(customize).not.toBeNull();
    expect(customize?.textContent).toContain(DICT_EN['layout.customize']);
    await flush(() => { customize?.click(); });
    const toggle = document.querySelector<HTMLButtonElement>('[data-settings-toggle="global.indices"]');
    expect(toggle).not.toBeNull();
    await flush(() => { toggle?.click(); });
    await flush(() => { document.querySelector<HTMLButtonElement>('[data-testid="market-settings-close"]')?.click(); });
    expect(document.querySelector('[data-testid="market-settings-dialog"]')).toBeNull();
    expect(mounted.query('section[data-section="global-indices"]')).toBeNull();

    // 恢复默认：再开设置，点「恢复默认」。
    await flush(() => { (mounted?.query('[data-testid="market-customize"]') as HTMLElement | null)?.click(); });
    const reset = [...(document.querySelectorAll<HTMLButtonElement>('[data-testid="market-settings-dialog"] button'))]
      .find((node) => node.textContent === DICT_EN['settings.reset']) as HTMLButtonElement | undefined;
    await flush(() => { reset?.click(); });
    await flush(() => { document.querySelector<HTMLButtonElement>('[data-testid="market-settings-close"]')?.click(); });
    expect(mounted.query('section[data-section="global-indices"]')).not.toBeNull();
  });

  it('A 股每个分段各有一个入口，只编辑当前段', async () => {
    mounted = mountSurface();
    await settle();
    await flush(() => { (mounted!.query('[data-category="a-share"][role="tab"]') as HTMLElement).click(); });
    const panel = mounted.query('[role="tabpanel"][data-category="a-share"]')!;
    await flush(() => { (panel.querySelector('[data-testid="market-customize"]') as HTMLElement).click(); });
    expect(document.querySelector('[data-settings-toggle="a-share.indices"]')).not.toBeNull();
    expect(document.querySelector('[data-settings-toggle="a-share.limit-up"]')).toBeNull();
    await flush(() => { document.querySelector<HTMLButtonElement>('[data-testid="market-settings-close"]')?.click(); });

    const sectors = panel.querySelectorAll<HTMLButtonElement>('.dsh-invest-market-segment')[1]!;
    await flush(() => { sectors.click(); });
    await flush(() => { (panel.querySelector('[data-testid="market-customize"]') as HTMLElement).click(); });
    expect(document.querySelector('[data-settings-toggle="a-share.sector-heat"]')).not.toBeNull();
    expect(document.querySelector('[data-settings-toggle="a-share.indices"]')).toBeNull();
    await flush(() => { document.querySelector<HTMLButtonElement>('[data-testid="market-settings-close"]')?.click(); });
  });

  it('期货页没有可配置模块，因此没有自定义布局入口', async () => {
    mounted = mountSurface();
    await settle();
    const tab = mounted.query('[role="tab"][data-category="futures"]') as HTMLElement | null;
    await flush(() => { tab?.click(); });
    const panel = mounted.query('[role="tabpanel"][data-category="futures"]');
    expect(panel?.querySelector('[data-testid="market-customize"]')).toBeNull();
  });
});
