/**
 * 插件页(Plugins 设置页)上的三块投资贡献。
 *
 * 这一页是用户装完 workbench 最先看到的地方,而 workbench 自己**没有运行期
 * 代码**;所以「打开投资」「数据源总览」「每个 provider 的配置行页」都由核心以
 * 席位贡献的方式挂上去 —— 不为这一页新增一个包,也不让 workbench 变成有
 * client 半的组合包。
 *
 * 三条判据(与 `docs/architecture/24-workbench-plugin-page.md` 一致):
 *  1. **只在该去的时候画**:按钮要求 subject 是含内核行的 bundle、已启用,并且
 *     此刻真的能打开(有 `layout` 能力)—— 不画按下去没反应的按钮;
 *  2. **无卡片**:总览是一行摘要 + 七个分组行;行页是平铺段,没有边框盒子;
 *  3. **每个源都有行页**:20 个 provider 都注册 `plugins.row.config`;有配置的源
 *     给字段,没有的源给覆盖 / 状态 / 文档 —— 「点标题有东西看」是统一的。
 *
 * @module dsh-invest/client/plugin-page
 */

import { createElement, Fragment, useCallback, useDeferredValue, useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { Button, Modal, StateDot, Switch } from '@deepseek-ai/dsh-client-ui-primitives';
import { RefreshCw, Search, Settings, TrendingUp } from 'lucide-react';
import { NAMESPACE, PANEL_ID, WORKBENCH_BUNDLE } from './constants.ts';
import { describeError } from '../shared/errors.ts';
import type { ProviderConfigApi, ProviderConfigList } from './provider-config-api.ts';
import type { ProviderStatusApi } from './provider-status-api.ts';
import type { ScenesApi } from './scenes-api.ts';
import type { ProviderStatusEntry, ProviderStatusList } from '../shared/provider-status.ts';
import type { ProviderConfigView } from '../shared/provider-config.ts';
import {
  ALL_PROVIDER_PACKAGES,
  PROVIDER_CATALOG,
  PROVIDER_GROUPS,
  WORKBENCH_COMPONENTS,
  catalogEntryOf,
  type ProviderChip,
} from './provider-catalog.ts';
import { BADGE_ID, ProviderBadges, ProviderDetailSection, SECTION_ID } from './plugin-detail.tsx';
import { makeSettingsCard } from './components/settings-card.tsx';
import { ProviderConfigEditor } from './components/provider-settings.tsx';
import { SceneSelection } from './components/scene-selection.tsx';
import { currentInvestService } from './invest/current.ts';
import type { InvestSettingsStore } from './settings.ts';
import type { LocaleSource } from './locale-source.ts';
import type { InvestUpdateFace } from './update/types.ts';
import { entrySeated, slotsOf } from './services.ts';
import { createRowToggleSeat, type RowToggleSeat } from './row-toggle.ts';
import { getShell } from './shell.ts';
import { getSessionId } from './session.ts';
import { readLastPath } from './path-storage.ts';
import type { ClientCtx } from './types.ts';
import { useInvestKit } from './viewkit.ts';

/** 头部动作的席位 id。 */
const ACTIONS_ID = 'dsh-invest/open-invest';

/** 没有开关席位时的空订阅/恒不可用（保持 hook 调用顺序稳定）。 */
const NO_TOGGLE_SUBSCRIBE = (): (() => void) => () => {};
const NO_TOGGLE_AVAILABLE = (): boolean => false;

/** 开箱装的组合包;它是 workbench 页的 keyed 席位 key。定义在 `constants.ts`（值循环）。 */
export { WORKBENCH_BUNDLE };

/** 打开投资页的能力面。 */
export interface OpenInvestSeat {
  subscribe(listener: () => void): () => void;
  /** 此刻能不能打开;不能时按钮不画。 */
  getSnapshot(): boolean;
  open(): void;
}

/** 组件需要的环境能力(测试注入用,生产由 `installPluginPage` 组装)。 */
export interface PluginPageBindings {
  readonly localeSource: LocaleSource;
  readonly settings: InvestSettingsStore;
  readonly open: OpenInvestSeat;
  /** 缺省取壳上的客户端。 */
  readonly providerConfigs?: ProviderConfigApi;
  /** 缺省取壳上的状态客户端。 */
  readonly providerStatus?: ProviderStatusApi;
  /** 场景诊断客户端；缺省组件自己按同源 fetch 建一个。 */
  readonly scenes?: ScenesApi;
  /** 板式开关；Remote 不可用时 `getSnapshot()` 为 false。 */
  readonly rowToggles?: RowToggleSeat;
  readonly warn?: (message: string) => void;
}

/** 宿主 detail 槽传进来的 subject(只读我们需要的字段)。 */
interface SubjectLike {
  readonly kind?: string;
  readonly pkg?: {
    readonly name?: string;
    readonly enabled?: boolean;
    readonly rows?: readonly { readonly rowId?: string; readonly moduleName?: string }[];
  };
}

/** 从 subject 里取 bundle;不是 bundle 页就没有可画的。 */
function bundleOf(subject: unknown): SubjectLike['pkg'] | undefined {
  if (typeof subject !== 'object' || subject === null) return undefined;
  const candidate = subject as SubjectLike;
  return candidate.kind === 'bundle' ? candidate.pkg : undefined;
}

/** 这一包的行里有没有内核 —— 用行判定,不硬编码 workbench 包名。 */
function carriesCore(pkg: NonNullable<SubjectLike['pkg']>): boolean {
  return pkg.rows?.some((row) => row.rowId === NAMESPACE || row.moduleName === NAMESPACE) === true;
}

/**
 * 宿主 `layout` 面里我们会用到的那一部分。
 *
 * 只认 `selectPanel`:插件页占着主列,离开它、回到对话是打开投资的第一步。
 */
interface LayoutFace {
  selectPanel(panelId: string | null): void;
}

/** 形状再证:证不过就当没有这个能力。 */
function layoutFaceOf(value: unknown): LayoutFace | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const face = value as { selectPanel?: unknown };
  return typeof face.selectPanel === 'function'
    ? face as unknown as LayoutFace
    : undefined;
}

/**
 * 造一个「打开投资」的能力。
 *
 * 落位顺序(见 24 §3.1):
 *  1. 左栏全局面板已固定 → `layout.selectPanel(PANEL_ID)`(不依赖在屏会话);
 *  2. 否则先 `layout.selectPanel(null)` 回到对话,再 `shell.navigate(上次那页)`;
 *  3. 没有 `layout` 就不提供这个能力 —— 按钮不画。
 * @param ctx - 客户端 context(`layout` 走动态注入)。
 * @param settings - 偏好(读 `pinToSidebar`)。
 * @param warn - 诊断出口。
 * @returns 能力面。
 */
export function createOpenInvest(
  ctx: ClientCtx,
  settings: InvestSettingsStore,
  warn: (message: string) => void,
): OpenInvestSeat {
  let layout: LayoutFace | undefined;
  const listeners = new Set<() => void>();
  const publish = (): void => {
    for (const listener of [...listeners]) listener();
  };
  if (typeof ctx.inject === 'function') {
    ctx.inject(['layout'], (injected) => {
      layout = layoutFaceOf(injected.get('layout'));
      publish();
      return () => {
        layout = undefined;
        publish();
      };
    });
  }
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => layout !== undefined && getShell() !== undefined,
    open() {
      const face = layout;
      const shell = getShell();
      if (face === undefined || shell === undefined) return;
      if (settings.getSnapshot().pinToSidebar) {
        try {
          face.selectPanel(PANEL_ID);
          return;
        } catch (error) {
          // 面板这一刻没注册(偏好刚关、席位被占):退回 tab,而不是什么都不做。
          warn(`打开左栏投资面板失败,改走 tab:${describeError(error)}`);
        }
      }
      try {
        face.selectPanel(null);
      } catch (error) {
        warn(`离开插件页失败,无法打开投资:${describeError(error)}`);
        return;
      }
      /*
       * 读**当前 agent session** 的路径，不是一份全局路径：工作区 A 的会话 a
       * 记住的页面（典型：策略页里某条执行会话）不能恢复进工作区 B 的会话 b，
       * 那边的执行会话文件根本不存在。宿主的在屏会话优先（插件页没有 tab 正文，
       * 模块级持有者可能是上次打开投资 tab 时留下的）。
       */
      const sessionId = shell.lastScreenSession() ?? getSessionId();
      const last = readLastPath(sessionId);
      shell.navigate(last !== undefined && shell.paths().includes(last) ? last : 'chart');
    },
  };
}

/** 一次读取的落地状态;没有「永恒的转圈」,也没有假装读到的零。 */
type Read<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly value: T }
  | { readonly status: 'unavailable' }
  | { readonly status: 'failed'; readonly message: string };

/** 读一次 provider 配置列表;`enabled` 为 false 时不发请求。 */
function useProviderList(bindings: PluginPageBindings, enabled = true): { read: Read<ProviderConfigList>; reload: () => void } {
  const api = bindings.providerConfigs ?? getShell()?.providerConfigs;
  const [read, setRead] = useState<Read<ProviderConfigList>>(
    enabled && api !== undefined ? { status: 'loading' } : { status: 'unavailable' },
  );
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => { setRevision((count) => count + 1); }, []);
  useEffect(() => {
    if (!enabled || api === undefined) {
      setRead({ status: 'unavailable' });
      return undefined;
    }
    let live = true;
    setRead({ status: 'loading' });
    api.list().then(
      (value) => { if (live) setRead({ status: 'ready', value }); },
      (error: unknown) => { if (live) setRead({ status: 'failed', message: describeError(error) }); },
    );
    return () => { live = false; };
  }, [api, enabled, revision]);
  return { read, reload };
}

/** 读一次 provider 状态表(总览的摘要与分组用它)。 */
function useStatusList(bindings: PluginPageBindings): { read: Read<ProviderStatusList>; reload: () => void } {
  const api = bindings.providerStatus ?? getShell()?.providerStatus;
  const [read, setRead] = useState<Read<ProviderStatusList>>(api === undefined ? { status: 'unavailable' } : { status: 'loading' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (api === undefined) {
      setRead({ status: 'unavailable' });
      return undefined;
    }
    let live = true;
    setRead({ status: 'loading' });
    api.list().then(
      (value) => { if (live) setRead({ status: 'ready', value }); },
      (error: unknown) => { if (live) setRead({ status: 'failed', message: describeError(error) }); },
    );
    return () => { live = false; };
  }, [api, revision]);
  return { read, reload: () => { setRevision((count) => count + 1); } };
}

/** 一条可重试的失败说明。 */
function ReadFailure(props: { message: string; label: string; t: (key: string, params?: Record<string, string | number>) => string; onRetry: () => void }): ReactElement {
  return createElement('div', { className: 'dsh-invest-provider-config-note', role: 'status' },
    createElement('p', { className: 'dsh-invest-dialog-error' }, props.t(props.label, { message: props.message })),
    createElement(Button, { variant: 'ghost', size: 'sm', icon: createElement(RefreshCw, { size: 13, 'aria-hidden': true }), onClick: props.onRetry }, props.t('pluginPage.retry')));
}

/**
 * 头部动作:打开投资。
 *
 * 宿主把它渲染在更新/卸载/开关之前;不是自己这包、没启用、或此刻打不开时返回
 * null —— 页面不会出现一个按下去没反应的按钮。
 * @param props.subject - 宿主给的页面 subject。
 * @param props.bindings - 环境能力。
 * @returns 按钮或 null。
 */
export function OpenInvestAction({ subject, bindings }: { readonly subject?: unknown; readonly bindings: PluginPageBindings }): ReactElement | null {
  const kit = useInvestKit(bindings.localeSource, NAMESPACE);
  const canOpen = useSyncExternalStore(bindings.open.subscribe, bindings.open.getSnapshot, bindings.open.getSnapshot);
  const pkg = bundleOf(subject);
  if (pkg === undefined || pkg.enabled !== true || !carriesCore(pkg) || !canOpen) return null;
  return createElement(Button, {
    variant: 'outline',
    size: 'sm',
    icon: createElement(TrendingUp, { size: 13, 'aria-hidden': true }),
    onClick: () => { bindings.open.open(); },
  }, kit.t('pluginPage.openInvest'));
}

/**
 * workbench 页的配置区:一行摘要 + 七个分组行。
 *
 * 无卡片、无逐源列表:宿主的组件列表是开关的唯一位置;这里只回答「装了什么、
 * 缺什么、去哪配」。分组与顺序来自 `provider-catalog`。
 * @param props.view - 宿主只请求 `page`。
 * @param props.bindings - 环境能力。
 * @returns 总览;不是 `page` 视图时返回 null。
 */
export function PluginSummary({ view, bindings }: { readonly view?: string; readonly bindings: PluginPageBindings }): ReactElement | null {
  const kit = useInvestKit(bindings.localeSource, NAMESPACE);
  const statuses = useStatusList(bindings);
  const canOpen = useSyncExternalStore(bindings.open.subscribe, bindings.open.getSnapshot, bindings.open.getSnapshot);
  const toggles = bindings.rowToggles;
  const canToggle = useSyncExternalStore(
    toggles?.subscribe ?? NO_TOGGLE_SUBSCRIBE,
    toggles?.getSnapshot ?? NO_TOGGLE_AVAILABLE,
    toggles?.getSnapshot ?? NO_TOGGLE_AVAILABLE,
  );
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [restart, setRestart] = useState<Record<string, boolean>>({});
  const [dialog, setDialog] = useState<string | undefined>(undefined);
  const [query, setQuery] = useState('');
  /*
   * 搜索框是受控输入,而过滤要扫完 8 个分组 × 全部源。把过滤放到延迟值上:
   * 按键本身保持即时,列表慢一帧再收窄 —— 10 行输入不再各卡一次全文匹配。
   * 空搜索时(默认)延迟值与输入同值,行为不变。
   */
  const deferredQuery = useDeferredValue(query);
  const scenesApi = bindings.scenes ?? getShell()?.scenes;
  if (view !== undefined && view !== 'page') return null;

  const status = statuses.read;
  const ready = status.status === 'ready' ? status.value : undefined;
  const known = ready !== undefined;
  const byPackage = new Map((ready?.providers ?? []).map((entry) => [entry.package, entry] as const));
  const providers = PROVIDER_CATALOG;
  /*
   * 「在跑」= 出现在 /provider-status 里，**或者**是只做首页的包（Viben：有首页 tab，
   * 不注册 invest 数据面）。后者永远不在状态表里，按状态表算会让它显得「已关闭」。
   */
  const activeOf = (entry: { readonly package: string; readonly appOnly?: boolean }): boolean =>
    byPackage.has(entry.package) || entry.appOnly === true;
  const needsOf = (packageName: string): boolean => {
    const entry = byPackage.get(packageName);
    return entry !== undefined && entry.configs.length > 0 && !entry.configured;
  };
  const failedOf = (packageName: string): boolean => byPackage.get(packageName)?.health?.lastError !== undefined;
  const running = providers.filter(activeOf).length;
  const needs = providers.filter((entry) => needsOf(entry.package)).length;
  const failed = providers.filter((entry) => failedOf(entry.package)).length;
  const totalMeta = status.status === 'loading'
    ? kit.t('pluginPage.summaryLoading')
    : [
      kit.t('pluginPage.summarySources', { count: providers.length }),
      ...(known
        ? [
          kit.t('pluginPage.summaryRunning', { count: running }),
          ...(needs === 0 ? [] : [kit.t('pluginPage.summaryNeedsConfig', { count: needs })]),
          ...(failed === 0 ? [] : [kit.t('pluginPage.summaryFailed', { count: failed })]),
        ]
        : []),
    ].join(' · ');

  const groupMeta = (members: readonly { readonly package: string }[]): string => known
    ? kit.t('pluginPage.groupEnabled', {
      on: members.filter(activeOf).length,
      total: members.length,
    })
    : kit.t('pluginPage.groupCount', { count: members.length });

  const stateFor = (packageName: string): { tone: 'done' | 'idle' | 'warning' | 'error' | 'ongoing'; text: string } => {
    if (status.status === 'loading') return { tone: 'ongoing', text: kit.t('pluginPage.readingState') };
    if (!known) return { tone: 'idle', text: '—' };
    if (pending[packageName] === true) return { tone: 'ongoing', text: kit.t('pluginPage.toggling') };
    const error = errors[packageName];
    if (error !== undefined) return { tone: 'error', text: kit.t('pluginPage.toggleFailed', { message: error }) };
    if (restart[packageName] === true) return { tone: 'warning', text: kit.t('pluginPage.restartRequired') };
    if (catalogEntryOf(packageName)?.appOnly === true) return { tone: 'done', text: kit.t('pluginPage.stateAppOnly') };
    if (!byPackage.has(packageName)) return { tone: 'idle', text: kit.t('pluginPage.stateOff') };
    if (failedOf(packageName)) return { tone: 'error', text: kit.t('pluginPage.stateFailed') };
    if (needsOf(packageName)) return { tone: 'warning', text: kit.t('pluginPage.stateNeedsConfig') };
    return { tone: 'done', text: kit.t('pluginPage.stateRunning') };
  };

  const toggle = async (packageName: string, next: boolean): Promise<void> => {
    if (toggles === undefined) return;
    setPending((current) => ({ ...current, [packageName]: true }));
    setErrors((current) => {
      const copy = { ...current };
      delete copy[packageName];
      return copy;
    });
    const result = await toggles.set(packageName, next);
    setPending((current) => {
      const copy = { ...current };
      delete copy[packageName];
      return copy;
    });
    if (result.application === 'failed' || result.application === 'cancelled') {
      setErrors((current) => ({ ...current, [packageName]: result.message ?? kit.t('pluginPage.toggleRefused') }));
      return;
    }
    if (result.application === 'restart-required' || result.application === 'overridden') {
      setRestart((current) => ({ ...current, [packageName]: true }));
    } else {
      setRestart((current) => {
        const copy = { ...current };
        delete copy[packageName];
        return copy;
      });
    }
    statuses.reload();
    globalThis.setTimeout?.(() => { statuses.reload(); }, 700);
  };

  const needle = deferredQuery.trim().toLowerCase();
  const matchesSource = (entry: typeof PROVIDER_CATALOG[number]): boolean => needle === ''
    || [kit.text(entry.title), kit.text(entry.summary), entry.package].some((text) => text.toLowerCase().includes(needle));
  const matched = providers.filter(matchesSource).length;

  const sourceRow = (entry: typeof PROVIDER_CATALOG[number]): ReactElement => {
    const source = stateFor(entry.package);
    const usage = byPackage.get(entry.package);
    const usageChips = [
      ...(usage === undefined || usage.inUse.charts === 0 ? [] : [kit.t('providerPage.statusInUseCharts', { count: usage.inUse.charts })]),
      ...(usage === undefined || usage.inUse.watchlist === 0 ? [] : [kit.t('providerPage.statusInUseWatchlist', { count: usage.inUse.watchlist })]),
    ];
    return createElement('div', { key: entry.package, className: 'dsh-invest-board-source', 'data-source': entry.package },
      createElement('div', { className: 'dsh-invest-board-source-text' },
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-board-source-link',
          onClick: () => { setDialog(entry.package); },
        }, kit.text(entry.title)),
        createElement('span', { className: 'dsh-invest-board-source-desc' }, kit.text(entry.summary)),
        usageChips.length === 0
          ? null
          : createElement('span', { className: 'dsh-invest-board-source-chips' },
            ...usageChips.map((chip) => createElement('span', { key: chip, className: 'dsh-invest-board-source-chip' }, chip)))),
      createElement('div', { className: 'dsh-invest-board-source-control' },
        createElement('span', { className: 'dsh-invest-board-source-state', 'data-tone': source.tone },
          createElement(StateDot, { state: source.tone, size: 10 }),
          createElement('span', null, source.text)),
        entry.configurable === true
          ? createElement(Button, {
            variant: 'ghost',
            size: 'sm',
            className: 'dsh-invest-board-source-gear',
            'aria-label': kit.t('pluginPage.configureSource', { source: kit.text(entry.title) }),
            onClick: () => { setDialog(entry.package); },
          }, createElement(Settings, { size: 16, 'aria-hidden': true }))
          : null,
        canToggle && known
          ? createElement(Switch, {
            checked: byPackage.has(entry.package),
            label: kit.text(entry.title),
            disabled: pending[entry.package] === true,
            onChange: (next: boolean) => { void toggle(entry.package, next); },
          })
          : null));
  };

  return createElement('div', { className: 'dsh-invest-board', 'data-testid': 'plugin-summary' },
    createElement('header', { className: 'dsh-invest-board-head' },
      createElement('div', { className: 'dsh-invest-board-head-text' },
        createElement('h2', { className: 'dsh-invest-board-title' }, kit.t('pluginPage.boardTitle')),
        createElement('p', { className: 'dsh-invest-board-lede' }, kit.t('pluginPage.boardLede'))),
      createElement('div', { className: 'dsh-invest-board-head-actions' },
        createElement('span', { className: 'dsh-invest-board-badge' }, kit.t('settings.appliesNow')),
        canOpen
          ? createElement(Button, {
            variant: 'outline',
            size: 'md',
            icon: createElement(TrendingUp, { size: 15, 'aria-hidden': true }),
            onClick: () => { bindings.open.open(); },
          }, kit.t('pluginPage.openInvest'))
          : null)),
    providers.length > 8
      ? createElement('label', { className: 'dsh-invest-board-search' },
        createElement(Search, { size: 14, 'aria-hidden': true }),
        createElement('input', {
          type: 'search',
          value: query,
          placeholder: kit.t('pluginPage.searchSources'),
          'aria-label': kit.t('pluginPage.searchSources'),
          onChange: (event) => { setQuery(event.target.value); },
        }))
      : null,
    createElement('section', { className: 'dsh-invest-board-section' },
      createElement('div', { className: 'dsh-invest-board-section-head' },
        createElement('h3', { className: 'dsh-invest-board-section-title' }, kit.t('pluginPage.sourcesSection')),
        createElement('span', { className: 'dsh-invest-board-section-meta' }, totalMeta)),
      ...PROVIDER_GROUPS
        .filter((group) => group.id !== 'workbench')
        .map((group) => {
          const members = providers.filter((entry) => entry.group === group.id && matchesSource(entry));
          if (needle !== '' && members.length === 0) return null;
          return createElement('div', { key: group.id, className: 'dsh-invest-board-group', 'data-group': group.id },
            createElement('div', { className: 'dsh-invest-board-group-head' },
              createElement('h4', { className: 'dsh-invest-board-group-title' }, kit.t(group.titleKey)),
              createElement('span', { className: 'dsh-invest-board-group-meta' }, groupMeta(providers.filter((entry) => entry.group === group.id)))),
            ...members.map(sourceRow));
        }),
      needle !== '' && matched === 0
        ? createElement('p', { className: 'dsh-invest-board-foot' }, kit.t('pluginPage.searchEmpty', { query: deferredQuery.trim() }))
        : null),
    query.trim() !== '' ? null : createElement('section', { className: 'dsh-invest-board-section' },
      createElement('div', { className: 'dsh-invest-board-section-head' },
        createElement('h3', { className: 'dsh-invest-board-section-title' }, kit.t('pluginGroup.workbench')),
        createElement('span', { className: 'dsh-invest-board-section-meta' }, kit.t('pluginPage.groupCount', { count: WORKBENCH_COMPONENTS.length }))),
      createElement('div', { className: 'dsh-invest-board-row', 'data-group': 'workbench' },
        createElement('div', { className: 'dsh-invest-board-row-text' },
          createElement('span', { className: 'dsh-invest-board-row-title' }, kit.t('pluginPage.componentsRowTitle')),
          createElement('span', { className: 'dsh-invest-board-row-desc' }, kit.t('pluginGroup.workbenchDesc'))),
        createElement('span', { className: 'dsh-invest-board-row-meta' }, kit.t('pluginPage.componentsRowMeta')))),
    query.trim() === '' && scenesApi !== undefined
      ? createElement(SceneSelection, { localeSource: bindings.localeSource, api: scenesApi })
      : null,
    status.status === 'failed'
      ? createElement(ReadFailure, { message: status.message, label: 'pluginPage.providersFailed', t: kit.t, onRetry: statuses.reload })
      : null,
    dialog === undefined
      ? null
      : createElement(ProviderDialog, { packageName: dialog, bindings, onClose: () => { setDialog(undefined); } }));
}

/** 一个包当前的运行归属与用量。 */
interface ProviderUsage {
  readonly state: 'loading' | 'ready' | 'missing' | 'failed' | 'unavailable';
  readonly entry?: ProviderStatusEntry;
  readonly message?: string;
}

/**
 * 读这个包的 venue 归属与「被几张图使用」。
 *
 * 「在用」只数图库文档里的标的:`FMP:AAPL` 的前缀就是 venue。读不到图表列表时
 * 只是不显示这个数字,不把整行状态判成失败 —— 配置表单仍然可用。
 * @param packageName - 行页对应的 provider 包名。
 * @param bindings - 环境能力。
 * @returns 状态与重试入口。
 */
function useProviderUsage(packageName: string, bindings: PluginPageBindings): { usage: ProviderUsage; reload: () => void } {
  const api = bindings.providerStatus ?? getShell()?.providerStatus;
  const [usage, setUsage] = useState<ProviderUsage>(api === undefined ? { state: 'unavailable' } : { state: 'loading' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (api === undefined) {
      setUsage({ state: 'unavailable' });
      return undefined;
    }
    let live = true;
    setUsage({ state: 'loading' });
    void (async () => {
      try {
        const list = await api.list();
        if (!live) return;
        const entry = list.providers.find((one) => one.package === packageName);
        if (entry === undefined) {
          setUsage({ state: 'missing' });
          return;
        }
        if (live) setUsage({ state: 'ready', entry });
      } catch (error) {
        if (live) setUsage({ state: 'failed', message: describeError(error) });
      }
    })();
    return () => { live = false; };
  }, [api, packageName, revision]);
  return { usage, reload: () => { setRevision((count) => count + 1); } };
}

/** 一行运行归属:几个源、几张图在用、配置好没有。 */
function UsageLine({ usage, kit, onRetry }: {
  readonly usage: ProviderUsage;
  readonly kit: { t: (key: string, params?: Record<string, string | number>) => string };
  readonly onRetry: () => void;
}): ReactElement | null {
  if (usage.state === 'unavailable' || usage.state === 'loading') return null;
  if (usage.state === 'failed') {
    return createElement(ReadFailure, {
      message: usage.message ?? '',
      label: 'providerPage.statusFailed',
      t: kit.t,
      onRetry,
    });
  }
  if (usage.state === 'missing' || usage.entry === undefined) {
    return createElement('p', {
      className: 'dsh-invest-provider-config-note',
      'data-testid': 'plugin-provider-status',
      'data-state': 'missing',
    }, kit.t('providerPage.statusMissing'));
  }
  const entry = usage.entry;
  const parts = [
    entry.venues.length === 0 ? undefined : kit.t('providerPage.statusVenues', { count: entry.venues.length }),
    // 只有数据集、没有 venue 的源（榜单 / 快照 / 指数成分）靠这一格才看得出它在跑什么。
    entry.datasets.length === 0 ? undefined : kit.t('providerPage.statusDatasets', { count: entry.datasets.length }),
    entry.inUse.charts === 0 ? undefined : kit.t('providerPage.statusInUseCharts', { count: entry.inUse.charts }),
    entry.inUse.watchlist === 0 ? undefined : kit.t('providerPage.statusInUseWatchlist', { count: entry.inUse.watchlist }),
    entry.configs.length === 0 ? undefined : entry.configured ? kit.t('providerPage.statusConfigured') : kit.t('providerPage.statusNotConfigured'),
  ].filter((part): part is string => part !== undefined);
  const clock = entry.health?.lastSuccess === undefined
    ? undefined
    : new Date(entry.health.lastSuccess).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return createElement('div', { className: 'dsh-invest-provider-status' },
    createElement('p', {
      className: 'dsh-invest-provider-config-note',
      'data-testid': 'plugin-provider-status',
      'data-state': entry.configured ? 'configured' : 'missing',
    }, parts.join(' · ')),
    entry.health?.lastError === undefined
      ? clock === undefined
        ? null
        : createElement('p', { className: 'dsh-invest-provider-config-note', 'data-state': 'configured' },
          kit.t('providerPage.statusLastSuccess', { time: clock }))
      : createElement('p', {
        className: 'dsh-invest-provider-config-note dsh-invest-dialog-error',
        'data-state': 'failed',
        'data-testid': 'plugin-provider-last-error',
      }, kit.t('providerPage.statusLastError', {
        venue: entry.health.lastError.venue,
        message: entry.health.lastError.message,
      })));
}

/**
 * 一个 provider 包的行页:状态 → 覆盖 → 配置（如有）→ 文档。
 *
 * 每个 provider 都有这一页（不再只有 5 个能点开）：没有配置字段的源给覆盖、
 * 状态与文档，而不是一张「没有可配置项」的空页。页头由宿主画，这里只画正文，
 * 段与段用发丝线，不套卡片。
 * @param props.view - 宿主只请求 `page`。
 * @param props.packageName - 行页对应的 provider 包名（注册时闭包给定）。
 * @param props.bindings - 环境能力。
 * @returns 行页。
 */
/**
 * 板式上点齿轮打开的 provider 弹窗：状态、覆盖、配置与文档。
 *
 * 照 dsh-mnemon 的 Modal 用法：宿主 `Modal` 管焦点/关闭，`className` 管宽度与
 * 高度，`contentClassName` 管滚动，正文自带 padding（弹窗渲染在页面之外）。
 */
function ProviderDialog({ packageName, bindings, onClose }: {
  readonly packageName: string;
  readonly bindings: PluginPageBindings;
  readonly onClose: () => void;
}): ReactElement {
  const kit = useInvestKit(bindings.localeSource, NAMESPACE);
  const catalog = catalogEntryOf(packageName);
  const configurable = catalog?.configurable === true;
  const { read, reload } = useProviderList(bindings, configurable);
  const usage = useProviderUsage(packageName, bindings);
  const api = configurable ? (bindings.providerConfigs ?? getShell()?.providerConfigs) : undefined;
  const [saved, setSaved] = useState<Record<string, ProviderConfigView>>({});
  const views = read.status === 'ready'
    ? read.value.providers
      .filter((entry) => entry.plugin === packageName)
      .map((entry) => saved[entry.id] ?? entry)
    : [];
  const panels = currentInvestService()?.providerConfigPanels.list();

  const configContent = (): ReactElement | ReactElement[] | null => {
    if (!configurable) return null;
    if (api === undefined || read.status === 'unavailable') {
      return createElement('p', { className: 'dsh-invest-provider-note', role: 'status' }, kit.t('prefs.providers.unavailable'));
    }
    if (read.status === 'loading') {
      return createElement('p', { className: 'dsh-invest-provider-note', role: 'status' }, kit.t('providerPage.loading'));
    }
    if (read.status === 'failed') {
      return createElement(ReadFailure, { message: read.message, label: 'providerPage.error', t: kit.t, onRetry: reload });
    }
    if (views.length === 0) {
      return createElement('p', { className: 'dsh-invest-provider-note', role: 'status' }, kit.t('providerPage.noFields'));
    }
    return views.map((entry) => createElement('section', { key: entry.id, className: 'dsh-invest-provider-section', 'data-provider': entry.id },
      createElement('h4', { className: 'dsh-invest-provider-section-title' }, views.length > 1 ? kit.text(entry.label) : kit.t('providerPage.configSection')),
      statusLine(entry, kit),
      createElement(ProviderConfigEditor, {
        view: entry,
        api,
        t: kit.t,
        testIdPrefix: `plugin-dialog-${entry.id}`,
        showDescription: false,
        onSaved: (next) => { setSaved((current) => ({ ...current, [next.id]: next })); usage.reload(); },
        ...(panels === undefined ? {} : { panels }),
      })));
  };

  return createElement(Modal, {
    open: true,
    onClose,
    title: catalog === undefined ? packageName : kit.text(catalog.title),
    ...(catalog === undefined ? {} : { description: kit.text(catalog.summary) }),
    closeLabel: kit.t('common.close'),
    className: 'dsh-invest-provider-dialog',
    contentClassName: 'dsh-invest-provider-dialog-body',
  },
  createElement('div', { className: 'dsh-invest-provider-dialog-surface' },
    catalog?.appOnly === true
      ? createElement('p', { className: 'dsh-invest-provider-note', role: 'status' }, kit.t('providerPage.appOnlyNote'))
      : createElement(UsageLine, { usage: usage.usage, kit, onRetry: usage.reload }),
    catalog === undefined
      ? null
      : createElement('div', { className: 'dsh-invest-provider-coverage' },
        createElement('span', { className: 'dsh-invest-provider-coverage-label' }, kit.t('providerPage.coverage')),
        createElement('span', null, kit.text(catalog.coverage))),
    catalog === undefined || catalog.chips.length === 0
      ? null
      : createElement('div', { className: 'dsh-invest-provider-chips' },
        ...catalog.chips.map((chip: ProviderChip) => createElement('span', { key: chip, className: 'dsh-invest-source-chip' }, kit.t(`chip.${chip}`)))),
    configContent(),
    catalog === undefined
      ? null
      : createElement('a', { className: 'dsh-invest-provider-docs', href: catalog.docs, target: '_blank', rel: 'noreferrer' }, kit.t('providerPage.docs'))));
}

export function ProviderRowPage({ view, packageName, bindings }: { readonly view?: string; readonly packageName: string; readonly bindings: PluginPageBindings }): ReactElement | null {
  const kit = useInvestKit(bindings.localeSource, NAMESPACE);
  const catalog = catalogEntryOf(packageName);
  const { read, reload } = useProviderList(bindings, catalog?.configurable === true);
  const usage = useProviderUsage(packageName, bindings);
  // 没有配置后端的源不发配置请求:它的页只回答覆盖 / 状态 / 文档。
  const api = catalog?.configurable === true ? (bindings.providerConfigs ?? getShell()?.providerConfigs) : undefined;
  const [saved, setSaved] = useState<Record<string, ProviderConfigView>>({});
  if (view !== undefined && view !== 'page') return null;

  const views = read.status === 'ready'
    ? read.value.providers
      .filter((entry) => entry.plugin === packageName)
      .map((entry) => saved[entry.id] ?? entry)
    : [];
  const panels = currentInvestService()?.providerConfigPanels.list();
  const note = (text: string): ReactElement => createElement(
    'p',
    { className: 'dsh-invest-provider-note', role: 'status' },
    text,
  );
  const configSection = (): ReactElement | ReactElement[] => {
    if (catalog?.configurable !== true) return note(kit.t('providerPage.noFields'));
    if (api === undefined || read.status === 'unavailable') return note(kit.t('prefs.providers.unavailable'));
    if (read.status === 'loading') return note(kit.t('providerPage.loading'));
    if (read.status === 'failed') return createElement(ReadFailure, { message: read.message, label: 'providerPage.error', t: kit.t, onRetry: reload });
    if (views.length === 0) return note(kit.t('providerPage.noFields'));
    return views.map((entry) => createElement('section', {
      key: entry.id,
      className: 'dsh-invest-provider-section',
      'data-provider': entry.id,
    },
    createElement('h4', { className: 'dsh-invest-provider-section-title' },
      views.length > 1 ? kit.text(entry.label) : kit.t('providerPage.configSection')),
    statusLine(entry, kit),
    createElement(ProviderConfigEditor, {
      view: entry,
      api,
      t: kit.t,
      testIdPrefix: `plugin-provider-${entry.id}`,
      showDescription: false,
      onSaved: (next) => { setSaved((current) => ({ ...current, [next.id]: next })); usage.reload(); },
      ...(panels === undefined ? {} : { panels }),
    })));
  };

  return createElement('div', { className: 'dsh-invest-provider-config', 'data-testid': `plugin-provider-${packageName}` },
    catalog?.appOnly === true
      ? note(kit.t('providerPage.appOnlyNote'))
      : createElement(UsageLine, { usage: usage.usage, kit, onRetry: usage.reload }),
    catalog === undefined
      ? null
      : createElement('div', { className: 'dsh-invest-provider-coverage' },
        createElement('span', { className: 'dsh-invest-provider-coverage-label' }, kit.t('providerPage.coverage')),
        createElement('span', null, kit.text(catalog.coverage))),
    catalog === undefined || catalog.chips.length === 0
      ? null
      : createElement('div', { className: 'dsh-invest-provider-chips' },
        ...catalog.chips.map((chip: ProviderChip) => createElement('span', {
          key: chip,
          className: 'dsh-invest-source-chip',
        }, kit.t(`chip.${chip}`)))),
    configSection(),
    catalog === undefined
      ? null
      : createElement('a', {
        className: 'dsh-invest-provider-docs',
        href: catalog.docs,
        target: '_blank',
        rel: 'noreferrer',
      }, kit.t('providerPage.docs')));
}

/** 一条 provider 配置的状态行:已配置(带掩码)或未配置(说明会从哪个环境变量读)。 */
function statusLine(
  entry: ProviderConfigView,
  kit: { t: (key: string, params?: Record<string, string | number>) => string },
): ReactElement {
  const masked = Object.values(entry.secrets).find((secret) => secret.configured)?.masked;
  const text = entry.configured
    ? masked === undefined ? kit.t('providerPage.configured') : kit.t('providerPage.configuredMasked', { masked })
    : kit.t('providerPage.notConfigured');
  return createElement('p', {
    className: 'dsh-invest-provider-config-note',
    'data-state': entry.configured ? 'configured' : 'missing',
  }, text);
}

/** 一次安装需要的东西。 */
export interface InstallPluginPageDeps {
  readonly localeSource: LocaleSource;
  readonly settings: InvestSettingsStore;
  readonly warn: (message: string) => void;
  /** 插件更新面；插件详情页「通用」分区里的更新通道行要用它。 */
  readonly update?: InvestUpdateFace;
  /** 测试注入:provider 配置客户端。 */
  readonly providerConfigs?: ProviderConfigApi;
  /** 测试注入:provider 状态客户端。 */
  readonly providerStatus?: ProviderStatusApi;
}

/** 一个包 × 一个 bundle 的 row 页 key。 */
function rowKey(bundle: string, packageName: string): string {
  return `${bundle}#${packageName}`;
}

/**
 * 把三块贡献挂到插件页上;每一块都是 effect/席位注册,卸载时自动撤。
 * @param ctx - 客户端 context。
 * @param deps - 语言面、偏好与可注入的测试面。
 */
export function installPluginPage(ctx: ClientCtx, deps: InstallPluginPageDeps): void {
  const slots = slotsOf(ctx);
  if (slots === undefined) return;
  const open = createOpenInvest(ctx, deps.settings, deps.warn);
  const rowToggles = createRowToggleSeat(ctx, deps.warn);
  const bindings: PluginPageBindings = {
    localeSource: deps.localeSource,
    settings: deps.settings,
    open,
    rowToggles,
    ...(deps.providerConfigs === undefined ? {} : { providerConfigs: deps.providerConfigs }),
    ...(deps.providerStatus === undefined ? {} : { providerStatus: deps.providerStatus }),
    warn: deps.warn,
  };
  /*
   * 头部动作。`entrySeated` 必须在注入回调**内部**再判一次:同一次挂载里可能
   * 已经有别的实例先注册了(与窗口层同一条理由)。
   */
  ctx.effect(() => slots.inject('plugins.detail.actions', () => {
    if (entrySeated(ctx, 'plugins.detail.actions', ACTIONS_ID)) return undefined;
    return slots.register(
      { name: 'plugins.detail.actions', id: ACTIONS_ID, locale: NAMESPACE },
      (props?: { subject?: unknown }) => createElement(OpenInvestAction, { subject: props?.subject, bindings }),
    );
  }), 'dsh-invest: plugin page action');

  /*
   * 标题旁的徽章与正文末尾的分区（都是 list 席位：宿主把整页的 subject 递进来，
   * 由组件自己决定认不认领）。副作用是「每个 provider 的行页都各自显示自己的
   * 已配置状态、行情源/数据面数量，以及具体注册了哪些 id」。
   */
  for (const [name, id, Component] of [
    ['plugins.detail.badge', BADGE_ID, ProviderBadges],
    ['plugins.detail.section', SECTION_ID, ProviderDetailSection],
  ] as const) {
    ctx.effect(() => slots.inject(name, () => {
      if (entrySeated(ctx, name, id)) return undefined;
      return slots.register(
        { name, id, locale: NAMESPACE },
        (props?: { subject?: unknown }) => createElement(Component, { subject: props?.subject, bindings }),
      );
    }), `dsh-invest: plugin ${name}`);
  }

  /*
   * workbench 的配置区 = 工作台偏好卡片 + 数据源总览。
   *
   * 偏好卡片在核心里按 `dsh-invest` 这个 key 注册,但**桌面端装的是
   * `dsh-invest-workbench`**(内核只是它 patch 里的一行),那个 key 在用户真正打开的
   * 这一页上永远不匹配 —— 于是「配色 / 左栏固定 / 外部链接」这些偏好对装工作台的
   * 人不可见。这一页挂同一张卡片(同一个组件实例),两个安装形态都能看到。
   */
  const settingsCard = makeSettingsCard(deps.settings, deps.localeSource, {
    ...(deps.update === undefined ? {} : { update: deps.update }),
  });
  ctx.effect(() => slots.inject('plugins.bundle.config', () => {
    if (entrySeated(ctx, 'plugins.bundle.config', WORKBENCH_BUNDLE)) return undefined;
    return slots.register(
      { name: 'plugins.bundle.config', key: WORKBENCH_BUNDLE, locale: NAMESPACE },
      (props?: { view?: string }) => createElement(Fragment, null,
        createElement(settingsCard),
        createElement(PluginSummary, { view: props?.view, bindings })),
    );
  }), 'dsh-invest: workbench summary');

  /*
   * 每个 provider 的行页（20 个）。两种宿主组合都要覆盖:
   *  · 装 workbench(行属于 workbench 的 patch);
   *  · 单独装某个 provider(它的 patch 自己声明同名行)。
   * 有配置后端的源在页内给字段,其余给覆盖 / 状态 / 文档 —— 每行都可点。
   */
  for (const packageName of ALL_PROVIDER_PACKAGES) {
    for (const bundle of new Set([WORKBENCH_BUNDLE, packageName])) {
      const key = rowKey(bundle, packageName);
      ctx.effect(() => slots.inject('plugins.row.config', () => {
        if (entrySeated(ctx, 'plugins.row.config', key)) return undefined;
        return slots.register(
          { name: 'plugins.row.config', key, locale: NAMESPACE },
          (props?: { view?: string }) => createElement(ProviderRowPage, { view: props?.view, packageName, bindings }),
        );
      }), `dsh-invest: provider page ${key}`);
    }
  }
}
