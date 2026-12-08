// @vitest-environment jsdom
/**
 * 插件页「场景选择」段：默认收起、点开看候选、权重强调与手动指定（pin）。
 *
 * @module tests/client/scene-selection
 */

import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SceneSelection } from '../../src/client/components/scene-selection.tsx';
import { createLocaleSource, type LocaleSource } from '../../src/client/locale-source.ts';
import { DICT_EN, interpolate } from '../../src/client/i18n.ts';
import type { ScenesApi } from '../../src/client/scenes-api.ts';
import type { SceneReport } from '../../src/shared/invest/scene.ts';
import { TestLocale } from './helpers/harness.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

const copy = (key: keyof typeof DICT_EN, params?: Record<string, string | number>): string =>
  interpolate(DICT_EN[key], params);

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = '';
});

/** 语言面。 */
function localeOf(): LocaleSource {
  const source = createLocaleSource();
  source.set(new TestLocale());
  return source;
}

/** 一个场景读数。 */
function report(overrides: Partial<SceneReport> = {}): SceneReport {
  return {
    id: 'market:global',
    version: 1,
    title: { zh: '全球行情', en: 'Global quotes' },
    next: 'a:x',
    reason: 'max-utility',
    ...overrides,
    candidates: overrides.candidates ?? [
      {
        source: 'a:x',
        weight: 0.6,
        n: 10,
        okRate: 0.9,
        p50Ms: 120,
        excluded: false,
        blocked: false,
        lastError: null,
        lastSampleAt: 1,
      },
      {
        source: 'b:y',
        weight: 0.4,
        n: 0,
        okRate: null,
        p50Ms: null,
        excluded: true,
        configured: false,
        blocked: false,
        lastError: { code: 'upstream-error', at: 1 },
        lastSampleAt: null,
      },
    ],
  };
}

/** 一个客户端。 */
function apiOf(overrides: Partial<ScenesApi> = {}): ScenesApi {
  return {
    list: vi.fn(async () => ({ scenes: [report()], mode: 'auto' as const })),
    setExcluded: vi.fn(async () => {}),
    setPinned: vi.fn(async () => {}),
    ...overrides,
  };
}

/** 展开一个场景。 */
async function expand(scene = 'market:global'): Promise<void> {
  const toggle = mounted!.query(`[data-scene="${scene}"] .dsh-invest-scene-toggle`) as HTMLButtonElement;
  await flush(() => { toggle.click(); });
}

/** 场景头的「手动指定」触发按钮。 */
function trigger(scene = 'market:global'): HTMLButtonElement {
  return mounted!.query(`[data-scene="${scene}"] button[data-variant="outline"]`) as HTMLButtonElement;
}

/** 菜单项。 */
function menuItems(): HTMLButtonElement[] {
  return mounted!.queryAll('[role="menuitem"]') as HTMLButtonElement[];
}

describe('SceneSelection', () => {
  it('默认全收起：场景头给标题、下次与源计数，候选不渲染', async () => {
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api: apiOf() }));
    await flush(() => {});
    expect(mounted.text()).toContain('Global quotes');
    expect(mounted.text()).toContain(copy('pluginPage.sceneNext', { source: 'a:x' }));
    expect(mounted.text()).toContain(copy('pluginPage.sceneReason.maxUtility'));
    expect(mounted.text()).toContain(copy('pluginPage.sceneCandidateCount', { count: 2 }));
    expect(mounted.text()).toContain(copy('pluginPage.scenesDescription'));
    expect(mounted.queryAll('[data-candidate]')).toHaveLength(0);
  });

  it('点开后渲染单行候选、读数与权重，最大权重被强调', async () => {
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api: apiOf() }));
    await flush(() => {});
    await expand();
    expect(mounted.queryAll('[data-candidate]')).toHaveLength(2);
    expect(mounted.text()).toContain(copy('pluginPage.sceneSamples', { n: 10, ok: 90 }));
    expect(mounted.text()).toContain('p50 120ms');
    expect(mounted.text()).toContain(copy('pluginPage.sceneUnconfigured'));
    expect(mounted.text()).toContain(copy('pluginPage.sceneExcluded'));
    expect(mounted.text()).toContain(copy('pluginPage.sceneLastError', { code: 'upstream-error' }));
    const weight = (source: string): HTMLElement =>
      mounted!.query(`[data-candidate="${source}"] .dsh-invest-scene-weight`) as HTMLElement;
    expect(weight('a:x').textContent).toBe('60%');
    expect(weight('a:x').getAttribute('data-max')).toBe('true');
    expect(weight('b:y').getAttribute('data-max')).toBe('false');
  });

  it('单候选场景不强调权重（永远是 100%）', async () => {
    const single = report({
      next: 'a:x',
      candidates: [{
        source: 'a:x',
        weight: 1,
        n: 4,
        okRate: 1,
        p50Ms: 90,
        excluded: false,
        blocked: false,
        lastError: null,
        lastSampleAt: 1,
      }],
    });
    mounted = mount(createElement(SceneSelection, {
      localeSource: localeOf(),
      api: apiOf({ list: vi.fn(async () => ({ scenes: [single], mode: 'auto' as const })) }),
    }));
    await flush(() => {});
    await expand();
    const weight = mounted.query('[data-candidate="a:x"] .dsh-invest-scene-weight') as HTMLElement;
    expect(weight.getAttribute('data-max')).toBe('false');
  });

  it('关闭「参与选择」调用 setExcluded(true)，并把本地状态改掉', async () => {
    const setExcluded = vi.fn(async () => {});
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api: apiOf({ setExcluded }) }));
    await flush(() => {});
    await expand();
    const first = mounted.queryAll('[role="switch"]')[0] as HTMLButtonElement;
    await flush(() => { first.click(); });
    expect(setExcluded).toHaveBeenCalledWith('market:global', 'a:x', true);
    const after = mounted.queryAll('[role="switch"]')[0] as HTMLButtonElement;
    expect(after.getAttribute('aria-checked')).toBe('false');
  });

  it('排除写入失败时给出可读错误，不把整段判成读失败', async () => {
    const api = apiOf({ setExcluded: vi.fn(async () => { throw new Error('write boom'); }) });
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api }));
    await flush(() => {});
    await expand();
    await flush(() => { (mounted!.queryAll('[role="switch"]')[0] as HTMLButtonElement).click(); });
    expect(mounted.query('[data-testid="plugin-scenes-write-error"]')?.textContent)
      .toContain(copy('pluginPage.sceneToggleFailed', { message: 'write boom' }));
    expect(mounted.text()).toContain('Global quotes');
  });

  it('手动指定菜单列出「自动选择」与候选，未配置与已排除项禁用', async () => {
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api: apiOf() }));
    await flush(() => {});
    await flush(() => { trigger().click(); });
    const items = menuItems();
    expect(items.map((item) => item.textContent)).toEqual([
      copy('pluginPage.sceneAuto'),
      'a:x',
      `b:y · ${copy('pluginPage.sceneUnconfigured')}`,
    ]);
    expect(items[0]!.getAttribute('data-selected')).toBe('true');
    expect(items[1]!.disabled).toBe(false);
    expect(items[2]!.disabled).toBe(true);
  });

  it('选中一个候选调用 setPinned，并进入手动指定状态', async () => {
    let current = report();
    const setPinned = vi.fn(async (_scene: string, source: string | null) => {
      current = report({ pinned: source });
    });
    const list = vi.fn(async () => ({ scenes: [current], mode: 'auto' as const }));
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api: apiOf({ setPinned, list }) }));
    await flush(() => {});
    await flush(() => { trigger().click(); });
    await flush(() => { menuItems()[1]!.click(); });
    expect(setPinned).toHaveBeenCalledWith('market:global', 'a:x');
    expect(mounted.text()).toContain(copy('pluginPage.scenePinned'));
    await expand();
    expect(mounted.text()).toContain(copy('pluginPage.scenePinActive'));
    for (const element of mounted.queryAll('[role="switch"]')) {
      expect((element as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('pin 生效时菜单选中 pin，选「自动选择」清除它', async () => {
    const setPinned = vi.fn(async () => {});
    const pinned = report({ pinned: 'a:x' });
    mounted = mount(createElement(SceneSelection, {
      localeSource: localeOf(),
      api: apiOf({ setPinned, list: vi.fn(async () => ({ scenes: [pinned], mode: 'auto' as const })) }),
    }));
    await flush(() => {});
    expect(trigger().textContent).toContain('a:x');
    await flush(() => { trigger().click(); });
    expect(menuItems()[1]!.getAttribute('data-selected')).toBe('true');
    await flush(() => { menuItems()[0]!.click(); });
    expect(setPinned).toHaveBeenCalledWith('market:global', null);
  });

  it('手动指定写入失败时回滚并给可读错误', async () => {
    const setPinned = vi.fn(async () => { throw new Error('pin boom'); });
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api: apiOf({ setPinned }) }));
    await flush(() => {});
    await flush(() => { trigger().click(); });
    await flush(() => { menuItems()[1]!.click(); });
    expect(mounted.query('[data-testid="plugin-scenes-write-error"]')?.textContent)
      .toContain(copy('pluginPage.scenePinFailed', { message: 'pin boom' }));
    expect(trigger().textContent).not.toContain('a:x');
  });

  it('pin 的源已不在候选里时说明它不可用', async () => {
    const pinned = report({ pinned: 'z:z' });
    mounted = mount(createElement(SceneSelection, {
      localeSource: localeOf(),
      api: apiOf({ list: vi.fn(async () => ({ scenes: [pinned], mode: 'auto' as const })) }),
    }));
    await flush(() => {});
    await expand();
    expect(mounted.text()).toContain(copy('pluginPage.scenePinnedMissing', { source: 'z:z' }));
  });

  it('declared 模式禁用开关与手动指定并说明', async () => {
    const api = apiOf({ list: vi.fn(async () => ({ scenes: [report()], mode: 'declared' as const })) });
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api }));
    await flush(() => {});
    expect(mounted.text()).toContain(copy('pluginPage.scenesDeclared'));
    expect(trigger().disabled).toBe(true);
    await expand();
    for (const element of mounted.queryAll('[role="switch"]')) {
      expect((element as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('pin 生效时「冷却中」改成「熔断中（暂停尝试）」', async () => {
    const blocked = report({
      pinned: 'a:x',
      reason: 'pinned-blocked',
      candidates: [{
        source: 'a:x',
        weight: 1,
        n: 2,
        okRate: 0,
        p50Ms: null,
        excluded: false,
        blocked: true,
        breakerUntil: 10,
        lastError: { code: 'upstream-error', at: 1 },
        lastSampleAt: 1,
      }],
    });
    mounted = mount(createElement(SceneSelection, {
      localeSource: localeOf(),
      api: apiOf({ list: vi.fn(async () => ({ scenes: [blocked], mode: 'auto' as const })) }),
    }));
    await flush(() => {});
    expect(mounted.text()).toContain(copy('pluginPage.sceneReason.pinnedBlocked'));
    await expand();
    expect(mounted.text()).toContain(copy('pluginPage.sceneBreakerPinned'));
  });

  it('空场景给说明', async () => {
    const api = apiOf({ list: vi.fn(async () => ({ scenes: [], mode: 'auto' as const })) });
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api }));
    await flush(() => {});
    expect(mounted.text()).toContain(copy('pluginPage.scenesEmpty'));
  });

  it('读取失败给说明与重试', async () => {
    let fail = true;
    const list = vi.fn(async () => {
      if (fail) throw new Error('read boom');
      return { scenes: [report()], mode: 'auto' as const };
    });
    mounted = mount(createElement(SceneSelection, { localeSource: localeOf(), api: apiOf({ list }) }));
    await flush(() => {});
    expect(mounted.text()).toContain(copy('pluginPage.scenesFailed', { message: 'read boom' }));
    fail = false;
    const retry = mounted.query('button') as HTMLButtonElement;
    await flush(() => { retry.click(); });
    expect(list).toHaveBeenCalledTimes(2);
    expect(mounted.text()).toContain('Global quotes');
  });
});
