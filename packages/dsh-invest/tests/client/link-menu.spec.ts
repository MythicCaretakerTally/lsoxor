// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 链接右键菜单：目标族注册、三个动作、复制反馈与「做不到就禁用」。
 * @module tests/client/link-menu
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LINK_MENU_ICONS,
  LINK_MENU_TARGET,
  installLinkContextMenu,
  linkMenuActions,
  linkMenuTargetOf,
  openLinkMenu,
  type ContextMenusLike,
  type LinkMenuAction,
} from '../../src/client/link-menu.ts';
import { installExternalLinkTargets } from '../../src/client/external-link.ts';
import { TestCtx } from './helpers/harness.ts';

/** 文案：直接回 key（断言的是行为，不是措辞）。 */
const t = (key: string): string => key;

let mounted: TestCtx | undefined;

afterEach(() => {
  mounted?.disposeAll();
  mounted = undefined;
  installExternalLinkTargets(undefined);
  vi.restoreAllMocks();
});

/** 造一个装好菜单服务的 context（每个用例独立，卸载时撤销注册）。 */
function useMenus(): { ctx: TestCtx; menus: ReturnType<typeof fakeMenus> } {
  const ctx = new TestCtx();
  const menus = fakeMenus();
  ctx.provide('contextMenus', menus);
  mounted = ctx;
  return { ctx, menus };
}

/** 宿主 `contextMenus` 的替身。 */
function fakeMenus(): ContextMenusLike & {
  contributions: Array<{ id: string; target: string; order: number; resolve(target: unknown): readonly LinkMenuAction[] }>;
  opened: Array<{ target: unknown; point: { x: number; y: number } }>;
  notices: Array<{ text: string; success: boolean | undefined }>;
} {
  const contributions: Array<{
    id: string; target: string; order: number; resolve(target: unknown): readonly LinkMenuAction[];
  }> = [];
  const opened: Array<{ target: unknown; point: { x: number; y: number } }> = [];
  const notices: Array<{ text: string; success: boolean | undefined }> = [];
  return {
    contributions,
    opened,
    notices,
    register(contribution) {
      contributions.push(contribution);
      return () => {
        const index = contributions.indexOf(contribution);
        if (index >= 0) contributions.splice(index, 1);
      };
    },
    open(target, point) {
      opened.push({ target, point });
    },
    notify(text, success) {
      notices.push({ text, success });
    },
  };
}

/** 装上两条落点；`available` 控制「应用内打开」是否可用。 */
function targets(available: boolean): { inApp: ReturnType<typeof vi.fn>; external: ReturnType<typeof vi.fn> } {
  const inApp = vi.fn(() => true);
  const external = vi.fn();
  installExternalLinkTargets({ inApp, external, available: () => available });
  return { inApp, external };
}

describe('linkMenuTargetOf', () => {
  it('只认带非空 url 的目标，title 可选', () => {
    expect(linkMenuTargetOf({ url: 'https://example.com/a', title: '标题' }))
      .toEqual({ url: 'https://example.com/a', title: '标题' });
    expect(linkMenuTargetOf({ url: 'https://example.com/a' })).toEqual({ url: 'https://example.com/a' });
    expect(linkMenuTargetOf({ url: 'https://example.com/a', title: '  ' })).toEqual({ url: 'https://example.com/a' });
    expect(linkMenuTargetOf({ url: '' })).toBeUndefined();
    expect(linkMenuTargetOf({ title: 'x' })).toBeUndefined();
    expect(linkMenuTargetOf(null)).toBeUndefined();
    expect(linkMenuTargetOf('url')).toBeUndefined();
  });
});

describe('linkMenuActions', () => {
  const target = { url: 'https://example.com/a', title: '一条新闻' };

  it('应用内不可用时那一项是禁用的，且没有可执行体', () => {
    const { inApp } = targets(false);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const actions = linkMenuActions(target, { t }, vi.fn());
    expect(actions.map((action) => action.id)).toEqual(['in-app', 'browser', 'copy']);
    // 每个菜单项都带图标 key（宿主按它去 contextMenu.icon 席位取渲染器）。
    expect(actions.map((action) => action.icon?.key)).toEqual([
      LINK_MENU_ICONS.inApp, LINK_MENU_ICONS.browser, LINK_MENU_ICONS.copy,
    ]);
    const [inAppAction, browserAction] = actions;
    expect(inAppAction?.label).toBe('linkMenu.inApp');
    expect(inAppAction?.disabled).toBe(true);
    expect(inAppAction?.run).toBeUndefined();
    browserAction?.run?.();
    expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer');
    expect(inApp).not.toHaveBeenCalled();
  });

  it('可用时「在应用内打开」交给显式入口（不走偏好，也不自动退回）', () => {
    const { inApp } = targets(true);
    const [inAppAction] = linkMenuActions(target, { t }, vi.fn());
    expect(inAppAction?.disabled).toBe(false);
    inAppAction?.run?.();
    expect(inApp).toHaveBeenCalledWith('https://example.com/a', '一条新闻');
  });

  it('复制成功给一条成功反馈；失败让 run 拒绝，由宿主显示 failureLabel', async () => {
    const notify = vi.fn();
    const copy = vi.fn(async () => {});
    const actions = linkMenuActions(target, { t, copy }, notify);
    const copyAction = actions.find((action) => action.id === 'copy');
    expect(copyAction?.failureLabel).toBe('linkMenu.copyFailed');
    await copyAction?.run?.();
    expect(copy).toHaveBeenCalledWith('https://example.com/a');
    expect(notify).toHaveBeenCalledWith('linkMenu.copied', true);

    const failing = linkMenuActions(target, {
      t,
      copy: async () => { throw new Error('denied'); },
    }, vi.fn()).find((action) => action.id === 'copy');
    await expect(failing?.run?.()).rejects.toThrow('denied');
  });
});

describe('installLinkContextMenu', () => {
  it('注册自己的目标族；右键位置原样交给宿主弹层', () => {
    const { ctx, menus } = useMenus();
    installLinkContextMenu(ctx, { t });

    expect(menus.contributions).toHaveLength(1);
    expect(menus.contributions[0]).toMatchObject({ id: 'dsh-invest.link', target: LINK_MENU_TARGET, order: 100 });

    targets(true);
    expect(openLinkMenu({
      url: 'https://example.com/a',
      title: '一条新闻',
      point: { x: 12, y: 34 },
    })).toBe(true);
    expect(menus.opened).toEqual([{
      target: { kind: LINK_MENU_TARGET, value: { url: 'https://example.com/a', title: '一条新闻' } },
      point: { x: 12, y: 34 },
    }]);
  });

  it('把三个图标注册到宿主的 contextMenu.icon 席位；卸载时一起撤', () => {
    const { ctx } = useMenus();
    installLinkContextMenu(ctx, { t });
    for (const key of Object.values(LINK_MENU_ICONS)) {
      expect(ctx.slots.componentOfKey('contextMenu.icon', key), key).toBeTypeOf('function');
    }
    ctx.disposeAll();
    expect(ctx.slots.countOf('contextMenu.icon')).toBe(0);
  });

  it('resolve 只对认得出形状的目标给菜单项', () => {
    const { ctx, menus } = useMenus();
    installLinkContextMenu(ctx, { t });
    targets(false);

    const resolve = menus.contributions[0]!.resolve;
    expect(resolve({ url: 'https://example.com/a' }).map((action) => action.id))
      .toEqual(['in-app', 'browser', 'copy']);
    expect(resolve({ url: '' })).toEqual([]);
    expect(resolve(undefined)).toEqual([]);
  });

  it('服务形状不符时只告警，不抛', () => {
    const ctx = new TestCtx();
    mounted = ctx;
    ctx.provide('contextMenus', { register: 1 });
    const warn = vi.fn();
    expect(() => installLinkContextMenu(ctx, { t, warn })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(openLinkMenu({ url: 'https://example.com/a', title: undefined, point: { x: 0, y: 0 } })).toBe(false);
  });

  it('卸载后菜单服务撤销，右键退回浏览器原生菜单', () => {
    const { ctx, menus } = useMenus();
    installLinkContextMenu(ctx, { t });
    expect(menus.contributions).toHaveLength(1);
    ctx.disposeAll();
    expect(menus.contributions).toHaveLength(0);
    expect(openLinkMenu({ url: 'https://example.com/a', title: undefined, point: { x: 0, y: 0 } })).toBe(false);
  });
});
