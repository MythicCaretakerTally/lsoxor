/**
 * 自定义首页弹窗:目录顺序、每行启停/跨度/上移/下移、完整 order + 补丁保存、
 * 409 保留草稿、读不到快照时只读、恢复默认、取消,以及容器末尾入口的接线。
 *
 * 断言的是**发出去的补丁**与用户看到的草稿状态,不看内部状态字段:保存的 wire 契约
 * (`baseRevision` / `order` / `cards`)和「409 不清草稿」是界面唯一承诺的两件事。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import type { HomeCardView } from '../../../src/shared/cards.ts';
import type { HomeLayoutPatch, HomeLayoutSnapshot } from '../../../src/host/registry.ts';
import { CustomizeDialog } from '../../../src/client/discover/customize-dialog.tsx';
import { DiscoverContainer } from '../../../src/client/discover/container.tsx';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import { fullCardId } from '../../../src/shared/card-id.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** 一张目录卡(宿主 join 出来的视图的子集)。 */
function viewOf(id: string, name: string, position: number, span: 1 | 2, enabled = true): HomeCardView {
  return {
    id: fullCardId('dsh-invest-provider-eastmoney', id),
    local: id,
    variants: [],
    name: { zh: name, en: name },
    description: { zh: name, en: name },
    available: false,
    reason: 'no-provider',
    provider: 'probe',
    enabled,
    position,
    span,
  };
}

/** 三张目录卡 + 一条已卸载插件的残留行(残留只出现在 cards 里)。 */
function snapshotOf(overrides: {
  readonly enabled?: Readonly<Record<string, boolean>>;
  readonly spans?: Readonly<Record<string, 1 | 2>>;
  readonly revision?: number;
  readonly status?: 'ready' | 'unavailable';
} = {}): HomeLayoutSnapshot {
  const ids = [
    ['today', '今天炒什么'],
    ['hot-stocks', '热门股票'],
    ['hot-sectors', '热门板块'],
  ] as const;
  const cards: { local: string; selected: string; enabled: boolean; span: 1 | 2 }[] = ids.map(([local]) => ({
    local,
    selected: fullCardId('dsh-invest-provider-eastmoney', local),
    enabled: overrides.enabled?.[local] ?? true,
    span: overrides.spans?.[local] ?? (local === 'today' ? 2 as const : 1 as const),
  }));
  cards.push({ local: 'ghost', selected: 'ghost:card', enabled: true, span: 1 });
  const catalog = ids.map(([id, name], position) => viewOf(
    id,
    name,
    position,
    overrides.spans?.[id] ?? (id === 'today' ? 2 : 1),
    overrides.enabled?.[id] ?? true,
  ));
  return {
    revision: overrides.revision ?? 1,
    persisted: true,
    status: overrides.status ?? 'ready',
    cards,
    catalog,
  };
}

/** 一份只用于渲染容器的数据面。 */
function fakeData(): InvestDataApi {
  return {
    subscribe: vi.fn(() => () => undefined) as unknown as InvestDataApi['subscribe'],
    refresh: vi.fn(),
    peek: vi.fn(),
    scene: {
      subscribe: vi.fn(() => () => undefined) as unknown as InvestDataApi['subscribe'],
      refresh: vi.fn(),
      peek: vi.fn(),
    },
    status: () => 'live' as const,
  };
}

/** 弹窗是 portal 到 body 的,按角色在 document 上找。 */
function dialog(): HTMLElement | null {
  return document.querySelector('[role="dialog"]');
}

/** 按可访问名字找一个开关。 */
function switchNamed(name: string): HTMLInputElement | undefined {
  return [...document.querySelectorAll<HTMLInputElement>('[role="switch"]')]
    .find((one) => one.getAttribute('aria-label') === name);
}

/** 按可见文本或可访问名字找一个按钮。 */
function buttonNamed(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((one) => one.textContent === name || one.getAttribute('aria-label') === name);
}

/** 点一下并让 React 与 Promise 链落定。 */
async function click(node: Element | null | undefined): Promise<void> {
  await flush(async () => {
    (node as HTMLElement | null)?.click();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** 弹窗列表的当前顺序。 */
function rowOrder(): string[] {
  return [...document.querySelectorAll('.dsh-invest-home-customize-row')]
    .map((row) => row.getAttribute('data-card-id') ?? '');
}

describe('CustomizeDialog:保存', () => {
  it('saves a full order and patches with baseRevision', async () => {
    const onSave = vi.fn(async () => snapshotOf());
    const onClose = vi.fn();
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf(),
      onClose,
      onSave,
    }));

    expect(rowOrder()).toEqual(['today', 'hot-stocks', 'hot-sectors']);
    await click(switchNamed('热门股票'));
    await click(buttonNamed('上移 热门板块'));
    expect(rowOrder()).toEqual(['today', 'hot-sectors', 'hot-stocks']);

    await click(buttonNamed(DICT_ZH['cards.customize.save']));
    expect(onSave).toHaveBeenCalledWith({
      baseRevision: 1,
      order: ['today', 'hot-sectors', 'hot-stocks'],
      cards: { 'hot-stocks': { enabled: false } },
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('toggles a card span as a per-card patch', async () => {
    const onSave = vi.fn(async () => snapshotOf());
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf(),
      onClose: () => undefined,
      onSave,
    }));

    await click(buttonNamed('切换跨度 热门板块'));
    await click(buttonNamed(DICT_ZH['cards.customize.save']));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      baseRevision: 1,
      order: ['today', 'hot-stocks', 'hot-sectors'],
      cards: { 'hot-sectors': { span: 2 } },
    }));
  });

  it('keeps the draft and shows the stale message on 409', async () => {
    const onSave = vi.fn(async (_patch: HomeLayoutPatch) => {
      throw Object.assign(new Error('布局已被别处修改'), { code: 'stale-revision', revision: 2 });
    });
    const onClose = vi.fn();
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf(),
      onClose,
      onSave,
    }));

    await click(switchNamed('热门股票'));
    await click(buttonNamed(DICT_ZH['cards.customize.save']));

    expect(dialog()?.textContent).toContain('布局已被别处修改');
    expect(switchNamed('热门股票')?.checked).toBe(false);
    expect(rowOrder()).toEqual(['today', 'hot-stocks', 'hot-sectors']);
    expect(onClose).not.toHaveBeenCalled();
    // 草稿还在:再点一次保存仍会带着用户的修改发出去。
    await click(buttonNamed(DICT_ZH['cards.customize.save']));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[1]?.[0]).toMatchObject({
      cards: { 'hot-stocks': { enabled: false } },
    });
  });

  it('moves rows up and down and disables the boundary buttons', async () => {
    const onSave = vi.fn(async () => snapshotOf());
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf(),
      onClose: () => undefined,
      onSave,
    }));

    expect(buttonNamed('上移 今天炒什么')?.disabled).toBe(true);
    expect(buttonNamed('下移 热门板块')?.disabled).toBe(true);
    await click(buttonNamed('下移 今天炒什么'));
    expect(rowOrder()).toEqual(['hot-stocks', 'today', 'hot-sectors']);
    await click(buttonNamed('上移 今天炒什么'));
    expect(rowOrder()).toEqual(['today', 'hot-stocks', 'hot-sectors']);
  });
});

describe('CustomizeDialog:只读与恢复默认', () => {
  it('is read-only while the layout snapshot is unavailable', async () => {
    const onSave = vi.fn(async () => snapshotOf());
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: undefined,
      onClose: () => undefined,
      onSave,
    }));

    expect(dialog()?.textContent).toContain(DICT_ZH['cards.customize.syncing']);
    expect(buttonNamed(DICT_ZH['cards.customize.save'])?.disabled).toBe(true);
    expect(switchNamed('热门股票')).toBeUndefined();
    await click(buttonNamed(DICT_ZH['cards.customize.save']));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows an unavailable layout as read-only too', () => {
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf({ status: 'unavailable' }),
      onClose: () => undefined,
      onSave: vi.fn(async () => snapshotOf()),
    }));
    expect(dialog()?.textContent).toContain(DICT_ZH['cards.customize.unavailable']);
    expect(buttonNamed(DICT_ZH['cards.customize.save'])?.disabled).toBe(true);
  });

  it('restores defaults with the current baseRevision', async () => {
    const onReset = vi.fn(async () => snapshotOf({ revision: 2 }));
    const onClose = vi.fn();
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf(),
      onClose,
      onSave: vi.fn(async () => snapshotOf()),
      onReset,
    }));

    await click(buttonNamed(DICT_ZH['cards.customize.reset']));
    expect(onReset).toHaveBeenCalledWith(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft when reset fails', async () => {
    const onReset = vi.fn(async () => { throw new Error('重置失败'); });
    const onClose = vi.fn();
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf(),
      onClose,
      onSave: vi.fn(async () => snapshotOf()),
      onReset,
    }));

    await click(switchNamed('热门股票'));
    await click(buttonNamed(DICT_ZH['cards.customize.reset']));
    expect(dialog()?.textContent).toContain('重置失败');
    expect(switchNamed('热门股票')?.checked).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on cancel without saving', async () => {
    const onSave = vi.fn(async () => snapshotOf());
    const onClose = vi.fn();
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf(),
      onClose,
      onSave,
    }));

    await click(switchNamed('热门股票'));
    await click(buttonNamed(DICT_ZH['cards.customize.cancel']));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('closes on Escape through the modal layer', async () => {
    const onClose = vi.fn();
    mounted = mount(createElement(CustomizeDialog, {
      open: true,
      snapshot: snapshotOf(),
      onClose,
      onSave: vi.fn(async () => snapshotOf()),
    }));

    await flush(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('DiscoverContainer:自定义入口', () => {
  /** 容器 props(三张卡全是占位,不订阅数据)。 */
  function containerProps(overrides: {
    readonly config: HomeLayoutSnapshot;
    readonly onSaveLayout?: (patch: HomeLayoutPatch) => Promise<HomeLayoutSnapshot>;
    readonly onResetLayout?: (baseRevision?: number) => Promise<HomeLayoutSnapshot>;
    readonly onCustomize?: () => void;
  }): ReactElement {
    return createElement(DiscoverContainer, {
      active: true,
      data: fakeData(),
      config: overrides.config,
      components: new Map(),
      locale: 'zh',
      openCardDetail: () => false,
      openInstrument: () => false,
      openPage: () => false,
      ...(overrides.onSaveLayout === undefined ? {} : { onSaveLayout: overrides.onSaveLayout }),
      ...(overrides.onResetLayout === undefined ? {} : { onResetLayout: overrides.onResetLayout }),
      ...(overrides.onCustomize === undefined ? {} : { onCustomize: overrides.onCustomize }),
    });
  }

  it('opens from the trailing tile and saves through the shell callback', async () => {
    const onSaveLayout = vi.fn(async () => snapshotOf());
    const onCustomize = vi.fn();
    mounted = mount(containerProps({ config: snapshotOf(), onSaveLayout, onCustomize }));

    expect(dialog()).toBeNull();
    await click(buttonNamed(DICT_ZH['cards.customize']));
    expect(onCustomize).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toBeNull();
    expect(dialog()?.textContent).toContain(DICT_ZH['cards.customize.title']);

    await click(switchNamed('热门股票'));
    await click(buttonNamed(DICT_ZH['cards.customize.save']));
    expect(onSaveLayout).toHaveBeenCalledWith(expect.objectContaining({
      baseRevision: 1,
      order: ['today', 'hot-stocks', 'hot-sectors'],
      cards: { 'hot-stocks': { enabled: false } },
    }));
  });

  it('keeps the customize tile in the all-hidden state', async () => {
    const onSaveLayout = vi.fn(async () => snapshotOf());
    mounted = mount(containerProps({
      config: snapshotOf({
        enabled: {
          'today': false,
          'hot-stocks': false,
          'hot-sectors': false,
        },
      }),
      onSaveLayout,
    }));

    expect(mounted.text()).toContain(DICT_ZH['cards.allHidden']);
    await click(buttonNamed(DICT_ZH['cards.customize']));
    expect(dialog()).not.toBeNull();
    expect(switchNamed('热门股票')).toBeDefined();
  });

  it('opens from the card handle for keyboard users', async () => {
    mounted = mount(containerProps({ config: snapshotOf() }));
    const handle = mounted.query(
      'article[data-card-local="hot-stocks"] button.dsh-invest-home-card-handle',
    );
    await flush(() => {
      handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(dialog()).not.toBeNull();
    expect(switchNamed('热门股票')).toBeDefined();
  });

  it('passes the reset path through to the dialog', async () => {
    const onResetLayout = vi.fn(async () => snapshotOf({ revision: 2 }));
    mounted = mount(containerProps({
      config: snapshotOf(),
      onSaveLayout: vi.fn(async () => snapshotOf()),
      onResetLayout,
    }));

    await click(buttonNamed(DICT_ZH['cards.customize']));
    await click(buttonNamed(DICT_ZH['cards.customize.reset']));
    expect(onResetLayout).toHaveBeenCalledWith(1);
  });
});
