// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选顶部的分组页签条。
 *
 * 只画滚动容器与页签；「管理 / 新建」两个入口留在表面里。这里集中处理页签的
 * 键盘走位、鼠标右键、`ContextMenu` / `Shift+F10` 与触屏长按，菜单本身由表面开。
 *
 * 页签用**手动激活**：方向键只移焦点，Enter / Space 才切组。切组会触发文档查询
 * 与动态分组的进入刷新（prompt 模式会调模型），方向键自动激活会误触。
 *
 * @module dsh-invest-watchlist/client/components/group-tabs
 */

import {
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import type { WatchlistGroup } from 'dsh-invest/client/service';
import type { Translate } from '../i18n.ts';
import { GROUP_ALL, GROUP_POSITIONS, groupTreeRows } from '../query.ts';

/** 长按多久打开菜单。 */
const LONG_PRESS_MS = 550;
/** 手指移动超过它就不再是长按。 */
const LONG_PRESS_CANCEL_PX = 8;

/** 菜单落点。 */
export interface GroupTabMenuPoint {
  readonly x: number;
  readonly y: number;
}

/** 入参。 */
export interface GroupTabStripProps {
  readonly t: Translate;
  readonly groups: readonly WatchlistGroup[];
  readonly activeGroup: string;
  /** 有持仓数据源时画「持仓」页签。 */
  readonly positions: boolean;
  /** 菜单打开时被指向的页签 id。 */
  readonly menuTargetId?: string;
  /** 文档未就绪时不拦截原生右键，也不开菜单。 */
  readonly menuEnabled: boolean;
  readonly onSelect: (id: string) => void;
  readonly onOpenMenu: (id: string, point: GroupTabMenuPoint, keyboard: boolean) => void;
}

/** 一个页签的显示数据。 */
interface TabSpec {
  readonly id: string;
  readonly label: string;
  readonly dynamic: boolean;
  readonly testId: string;
}

/** 页签规格：全部 / 持仓 / 分组树。 */
function tabsOf(groups: readonly WatchlistGroup[], positions: boolean, t: Translate): TabSpec[] {
  const tabs: TabSpec[] = [];
  if (groups.length !== 1) tabs.push({ id: GROUP_ALL, label: t('group.all'), dynamic: false, testId: 'group-tab-all' });
  if (positions) {
    tabs.push({ id: GROUP_POSITIONS, label: t('group.positions'), dynamic: false, testId: 'group-tab-positions' });
  }
  for (const { group, depth } of groupTreeRows(groups)) {
    tabs.push({
      id: group.id,
      label: `${depth === 0 ? '' : '└ '}${group.dynamic === undefined ? '' : '⚡ '}${group.name}`,
      dynamic: group.dynamic !== undefined,
      testId: `group-tab-${group.id}`,
    });
  }
  return tabs;
}

/** 让节点滚进可视区；jsdom / 老内核没有它时静默跳过。 */
function reveal(node: HTMLElement | undefined): void {
  if (node === undefined) return;
  try {
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } catch {
    /* 没有 scrollIntoView 的环境只丢滚动 */
  }
}

/** 单个页签：按下、长按、右键、键盘入口。 */
function GroupTab(props: {
  readonly tab: TabSpec;
  readonly selected: boolean;
  readonly menuOpen: boolean;
  readonly menuEnabled: boolean;
  readonly onSelect: (id: string) => void;
  readonly onOpenMenu: (id: string, point: GroupTabMenuPoint, keyboard: boolean) => void;
  readonly register: (id: string, node: HTMLButtonElement | null) => void;
}): ReactElement {
  const { tab, selected, menuOpen, menuEnabled, onSelect, onOpenMenu, register } = props;
  const self = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef<{ readonly x: number; readonly y: number } | undefined>(undefined);
  const longPressed = useRef(false);
  const touchPointer = useRef(false);
  /** 这次按下已经由长按打开过菜单；随后的原生 contextmenu 不重复开。 */
  const openedByPress = useRef(false);

  const cancel = useCallback((): void => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  useEffect(() => () => { cancel(); }, [cancel]);

  /** 长按、键盘都用页签自己的左下角：菜单不压在手指/焦点上。 */
  const anchoredPoint = (): GroupTabMenuPoint | undefined => {
    const node = self.current;
    if (node === null) return undefined;
    const rect = node.getBoundingClientRect();
    return { x: rect.left, y: rect.bottom };
  };

  const start = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    touchPointer.current = event.pointerType !== 'mouse';
    if (event.pointerType === 'mouse' || !menuEnabled || menuOpen) return;
    origin.current = { x: event.clientX, y: event.clientY };
    longPressed.current = false;
    openedByPress.current = false;
    cancel();
    timer.current = setTimeout(() => {
      timer.current = undefined;
      longPressed.current = true;
      openedByPress.current = true;
      const point = anchoredPoint();
      if (point !== undefined) onOpenMenu(tab.id, point, true);
    }, LONG_PRESS_MS);
  };

  const move = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.pointerType === 'mouse') touchPointer.current = false;
    const from = origin.current;
    if (from === undefined) return;
    if (Math.abs(event.clientX - from.x) > LONG_PRESS_CANCEL_PX
      || Math.abs(event.clientY - from.y) > LONG_PRESS_CANCEL_PX) {
      cancel();
    }
  };

  const end = (): void => {
    origin.current = undefined;
    cancel();
  };

  const keyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (!menuEnabled || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
    event.preventDefault();
    event.stopPropagation();
    const point = anchoredPoint();
    if (point !== undefined) onOpenMenu(tab.id, point, true);
  };

  return (
    <button
      ref={(node) => {
        self.current = node;
        register(tab.id, node);
      }}
      type="button"
      role="tab"
      tabIndex={selected ? 0 : -1}
      aria-selected={selected}
      aria-keyshortcuts={menuEnabled ? 'Shift+F10' : undefined}
      className={`dsh-invest-watchlist-group-tab${selected ? ' is-active' : ''}${tab.dynamic ? ' is-dynamic' : ''}`}
      data-testid={tab.testId}
      data-group-id={tab.id}
      data-tab-menu-target={menuOpen ? 'true' : undefined}
      title={tab.label}
      onClick={() => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        onSelect(tab.id);
      }}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={end}
      onContextMenu={(event) => {
        if (!menuEnabled) return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
        if (menuOpen) return;
        if (openedByPress.current) {
          openedByPress.current = false;
          return;
        }
        const fromTouch = touchPointer.current;
        const rect = event.currentTarget.getBoundingClientRect();
        const point = fromTouch
          ? { x: rect.left, y: rect.bottom }
          : { x: event.clientX, y: event.clientY };
        onOpenMenu(tab.id, point, fromTouch);
      }}
      onKeyDown={keyDown}
    >
      <span className="dsh-invest-watchlist-group-tab-label">{tab.label}</span>
    </button>
  );
}

/** 分组页签条。 */
export function GroupTabStrip(props: GroupTabStripProps): ReactElement {
  const { t, groups, activeGroup, positions, menuTargetId, menuEnabled, onSelect, onOpenMenu } = props;
  const tabs = tabsOf(groups, positions, t);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const register = useCallback((id: string, node: HTMLButtonElement | null): void => {
    if (node === null) buttons.current.delete(id);
    else buttons.current.set(id, node);
  }, []);

  useEffect(() => {
    reveal(buttons.current.get(activeGroup));
  }, [activeGroup]);

  /**
   * 方向键只在页签间移动焦点；激活交给 Enter / Space（原生按钮点击）。
   */
  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (tabs.length === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const current = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"]');
    if (current === null) return;
    const id = current.getAttribute('data-group-id') ?? '';
    const at = tabs.findIndex((tab) => tab.id === id);
    if (at < 0) return;
    let next = -1;
    if (event.key === 'ArrowRight') next = (at + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (at - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    const target = tabs[next];
    if (target === undefined) return;
    event.preventDefault();
    const node = buttons.current.get(target.id);
    node?.focus({ preventScroll: true });
    reveal(node);
  };

  return (
    <div
      className="dsh-invest-watchlist-group-tabs-scroll"
      role="tablist"
      aria-label={t('surface.groups')}
      onKeyDown={moveFocus}
    >
      {tabs.map((tab) => (
        <GroupTab
          key={tab.id}
          tab={tab}
          selected={activeGroup === tab.id}
          menuOpen={menuTargetId === tab.id}
          menuEnabled={menuEnabled}
          onSelect={onSelect}
          onOpenMenu={onOpenMenu}
          register={register}
        />
      ))}
    </div>
  );
}
