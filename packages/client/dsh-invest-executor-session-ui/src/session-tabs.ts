// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话页签的合并视图：内建五页 + 下游插件注入的页。
 *
 * 下游的注册面在 `dsh-invest-executor-ui`（provider 的 client 半已经用同一张
 * 全局注册表注入 ticket/卡片；那份表跨 bundle 共享，本包只订阅）。
 *
 * 两处取舍：
 *  · **内建页签不进注册表**。它们是固定的内建页签，且正文由 SessionShell 按 id
 *    画；让 session-ui 在模块级注册会引入一次性副作用与撤销问题，而收益只是
 *    「表里只有一种条目」。插件页签 `component` 必填，内建页签没有它，正文归属
 *    一眼可分。
 *  · **活动页签要能回退**。插件在页面打开后才注册是正常时序，撤销也正常；活动
 *    id 一旦不在表里就回「对话」，否则正文会落进最后那个内建分支。
 *
 * @module dsh-invest-executor-session-ui/session-tabs
 */

import {
  executorSessionTabs,
  subscribeExecutorSessionTabs,
  type ExecutorSessionTabContribution,
  type ExecutorSessionTabProps,
} from 'dsh-invest-executor-ui';
import { useMemo, useSyncExternalStore, type ComponentType } from 'react';
import type { BuiltinSessionView, SessionView } from './state.ts';

/** 渲染用的页签条目；内建与插件同形，插件多一个正文组件。 */
export interface SessionTabEntry {
  readonly id: SessionView;
  /**
   * 内建页签是字典 key；插件页签是 provider 给的最终文案。
   * `ViewTabs` 用「有没有正文组件」区分两者，不猜 key 前缀。
   */
  readonly label: string;
  /** 插件页签的正文；内建页签没有（正文由 SessionShell 按 id 画）。 */
  readonly component?: ComponentType<ExecutorSessionTabProps>;
}

/** 插件页签的缺省排序：排在内建五页之后。 */
export const PLUGIN_TAB_ORDER = 100;

/*
 * label 存的是字典 key，不是文案：内建页签没有正文组件，`ViewTabs` 用这一点把
 * 它们和 provider 自己给文案的插件页签分开（见那里的 labelOf）。
 */
const CORE_TAB_DEFINITIONS = [
  ['chat', 'executor.tab.chat'],
  ['trajectory', 'executor.tab.trajectory'],
  ['trade', 'executor.tab.trade'],
  ['history', 'executor.tab.history'],
  ['fills', 'executor.tab.fills'],
] as const satisfies readonly (readonly [BuiltinSessionView, string])[];

/** 所有插件页签共用的 tabpanel id。 */
export const SESSION_VIEW_PANEL_ID = 'dsh-invest-executor-session-view-panel';

/**
 * 页签按钮的 DOM id；只允许稳定 id 字符。
 * @param id - 页签 id。
 * @returns DOM id。
 */
export function sessionTabDomId(id: string): string {
  return `dsh-invest-executor-session-tab-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

/** 内建五页，顺序就是 tablist 的顺序。 */
export const CORE_SESSION_TABS: readonly SessionTabEntry[] = CORE_TAB_DEFINITIONS.map(([id, label]) => ({ id, label }));

/**
 * 把插件页签合进内建表。
 * @param pluginTabs - 注册表快照（已按 order/注册序排好）。
 * @returns 按 `order` 升序、平手时内建在前的新表。
 */
export function buildSessionTabs(pluginTabs: readonly ExecutorSessionTabContribution[]): readonly SessionTabEntry[] {
  const entries = [
    ...CORE_SESSION_TABS.map((tab, index) => ({ tab, order: index * 10, seq: index })),
    ...pluginTabs.map((tab, index) => ({
      tab: { id: tab.id, label: tab.label, component: tab.component },
      order: tab.order ?? PLUGIN_TAB_ORDER,
      seq: CORE_SESSION_TABS.length + index,
    })),
  ];
  // 显式带 seq：不依赖具体引擎的 Array#sort 稳定性。
  entries.sort((one, other) => one.order - other.order || one.seq - other.seq);
  return entries.map((entry) => entry.tab);
}

/**
 * 解析当前该画哪一页：活动页签还在就用它，否则回「对话」。
 * @param tabs - 当前页签表。
 * @param active - reducer 里的活动页签 id。
 * @returns 一定存在于 `tabs` 里的 id。
 */
export function resolveActiveSessionView(tabs: readonly SessionTabEntry[], active: SessionView): SessionView {
  if (tabs.some((tab) => tab.id === active)) return active;
  if (tabs.some((tab) => tab.id === 'chat')) return 'chat';
  return tabs[0]?.id ?? 'chat';
}

/**
 * 订阅插件页签注册表。
 * @returns 插件页签注册/撤销后重新合并的页签表。
 */
export function useSessionTabs(): readonly SessionTabEntry[] {
  const pluginTabs = useSyncExternalStore(subscribeExecutorSessionTabs, executorSessionTabs, executorSessionTabs);
  return useMemo(() => buildSessionTabs(pluginTabs), [pluginTabs]);
}
