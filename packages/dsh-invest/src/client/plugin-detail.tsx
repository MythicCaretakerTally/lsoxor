// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件详情页的另外两个席位：`plugins.detail.badge`（标题旁的标签）与
 * `plugins.detail.section`（正文末尾的分区）。
 *
 * 它们都是 **list** 席位（不是 keyed）：宿主把整页的 subject 递给每个贡献，贡献自己
 * 判断「这个话题我有没有东西可说」，没东西就返回 `null`（slot-contract.ts:173-186）。
 *
 * | subject | 谁 | 我们画什么 |
 * |---|---|---|
 * | `bundle` | 投资工作台这一包 | 徽章：`N 个源 · M 个运行中 · K 个需配置`；分区：不画（总览已在 `plugins.bundle.config`，一份数据只出现一次） |
 * | `row` | provider 的行页（row id === 包名） | 徽章：已配置/需配置 + `N 个行情源` + `N 个数据面`；分区：注册内容（具体的 venue / dataset id）与最近成败 |
 * | `item` / 别人的包 | 宿主官方插件页、其它 bundle | `null` —— 不认领 |
 *
 * 数据只有一处来源：`/provider-status`（`ProviderStatusEntry`）。读不到时两个席位都
 * 返回 `null`，绝不画一个「0 个源」的假标签。
 *
 * @module dsh-invest/client/plugin-detail
 */

import { createElement, type ReactElement } from 'react';
import { statusEntryOf, useProviderStatus } from './provider-status-hook.ts';
import { ALL_PROVIDER_PACKAGES, PROVIDER_CATALOG, catalogEntryOf } from './provider-catalog.ts';
import type { PluginPageBindings } from './plugin-page.tsx';
import { NAMESPACE, WORKBENCH_BUNDLE } from './constants.ts';
import { getShell } from './shell.ts';
import { useInvestKit } from './viewkit.ts';

/** 宿主递进来的 subject（结构重述：宿主类型不能进插件的依赖面）。 */
interface SubjectLike {
  readonly kind?: string;
  readonly pkg?: { readonly name?: string };
  readonly row?: { readonly rowId?: string };
}

/** 收窄成普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * subject 对应的 **provider 包名**。
 *
 * 行页的 `row.rowId` 就是 patch 行的 id，而本仓库的约定是 `id === name === 包名`，
 * 所以这里直接拿 rowId 去分类表里查；查不到就不是我们的行（不认领）。
 * @param subject - 宿主递进来的 subject。
 * @returns 包名；不是我们的 provider 行时 undefined。
 */
export function providerOfSubject(subject: unknown): string | undefined {
  if (!isRecord(subject)) return undefined;
  const like = subject as SubjectLike;
  if (like.kind !== 'row') return undefined;
  const rowId = like.row?.rowId;
  return typeof rowId === 'string' && ALL_PROVIDER_PACKAGES.includes(rowId) ? rowId : undefined;
}

/**
 * 这个 subject 是不是「投资工作台」这一包。
 * @param subject - 宿主递进来的 subject。
 * @returns 是时为 true。
 */
export function isWorkbenchSubject(subject: unknown): boolean {
  if (!isRecord(subject)) return false;
  const like = subject as SubjectLike;
  return like.kind === 'bundle' && like.pkg?.name === WORKBENCH_BUNDLE;
}

/** 行页分区的正文在同一个文件里写着（见下），状态读取统一走 hook。 */

/** 一个标签。 */
function badge(text: string, tone: 'plain' | 'warn' | 'muted' = 'plain', key?: string): ReactElement {
  return createElement('span', {
    className: 'dsh-invest-plugin-badge',
    'data-tone': tone,
    ...(key === undefined ? {} : { key }),
  }, text);
}

/**
 * `plugins.detail.badge`：标题旁的短标签。
 * @param props.subject - 宿主递进来的 subject。
 * @param props.bindings - 席位绑定的能力面。
 * @returns 标签们，或 null。
 */
export function ProviderBadges({ subject, bindings }: {
  readonly subject?: unknown;
  readonly bindings: PluginPageBindings;
}): ReactElement | null {
  const kit = useInvestKit(bindings.localeSource, NAMESPACE);
  const { status } = useProviderStatus(bindings.providerStatus ?? getShell()?.providerStatus);

  if (isWorkbenchSubject(subject)) {
    if (status.state !== 'ready') return null;
    const packages = new Set(ALL_PROVIDER_PACKAGES);
    const entries = status.list.providers.filter((one) => packages.has(one.package));
    const registered = new Set(entries.map((one) => one.package));
    // 只做首页的包（Viben）不在状态表里，但它是装好且在用的 —— 不能算成「没跑」。
    const running = PROVIDER_CATALOG.filter((one) => registered.has(one.package) || one.appOnly === true).length;
    const needConfig = entries.filter((one) => one.configs.length > 0 && !one.configured).length;
    return createElement('span', { className: 'dsh-invest-plugin-badges' },
      badge(kit.t('pluginBadge.sources', { count: PROVIDER_CATALOG.length })),
      running === 0 ? null : badge(kit.t('pluginBadge.running', { count: running })),
      needConfig === 0 ? null : badge(kit.t('pluginBadge.needConfig', { count: needConfig }), 'warn'));
  }

  const packageName = providerOfSubject(subject);
  if (packageName === undefined) return null;
  if (status.state !== 'ready') return null;
  // 只做首页/路由的包（Viben）：它确实不注册数据面，但那是设计，不是「停了」。
  if (catalogEntryOf(packageName)?.appOnly === true) {
    const entry = statusEntryOf(status, packageName);
    return createElement('span', { className: 'dsh-invest-plugin-badges' },
      badge(kit.t('pluginBadge.appOnly')),
      entry === undefined || entry.datasets.length === 0 ? null : badge(kit.t('providerPage.statusDatasets', { count: entry.datasets.length })));
  }
  const entry = statusEntryOf(status, packageName);
  if (entry === undefined) {
    // 没在状态表里 = 这个包没注册任何 venue/dataset/配置（或已被停用）。
    return createElement('span', { className: 'dsh-invest-plugin-badges' },
      badge(kit.t('pluginBadge.unregistered'), 'warn'));
  }
  return createElement('span', { className: 'dsh-invest-plugin-badges' },
    entry.configs.length === 0
      ? null
      : badge(kit.t(entry.configured ? 'providerPage.statusConfigured' : 'providerPage.statusNotConfigured'),
        entry.configured ? 'plain' : 'warn'),
    entry.venues.length === 0 ? null : badge(kit.t('providerPage.statusVenues', { count: entry.venues.length })),
    entry.datasets.length === 0 ? null : badge(kit.t('providerPage.statusDatasets', { count: entry.datasets.length })),
    // 一个也没注册的包：不能只靠徽章为空表达「它什么都没干」。
    entry.configs.length === 0 && entry.venues.length === 0 && entry.datasets.length === 0
      ? badge(kit.t('pluginSection.empty'), 'muted')
      : null);
}

/** 一段 id 列表。 */
function idList(label: string, ids: readonly string[], key: string): ReactElement {
  return createElement('div', { className: 'dsh-invest-plugin-section-row', key },
    createElement('span', { className: 'dsh-invest-plugin-section-label' }, label),
    createElement('span', { className: 'dsh-invest-plugin-ids' },
      ...ids.map((id) => createElement('code', { className: 'dsh-invest-plugin-id', key: id }, id))));
}

/**
 * `plugins.detail.section`：正文末尾的分区。
 *
 * 只认领 provider 行页：画出**具体注册了什么**（venue id / dataset id）与最近一次
 * 失败/成功 —— 这三样是徽章的数字背后的东西，也是「这个源现在到底在跑什么」的答案。
 * bundle 页返回 null：总览已经在 `plugins.bundle.config` 里，一份数据只出现一次。
 * @param props.subject - 宿主递进来的 subject。
 * @param props.bindings - 席位绑定的能力面。
 * @returns 分区，或 null。
 */
export function ProviderDetailSection({ subject, bindings }: {
  readonly subject?: unknown;
  readonly bindings: PluginPageBindings;
}): ReactElement | null {
  const packageName = providerOfSubject(subject);
  if (packageName === undefined) return null;
  return createElement(ProviderSectionBody, { packageName, bindings });
}

/** 行页分区的正文（hook 必须在组件里，不能在条件分支后调用）。 */
function ProviderSectionBody({ packageName, bindings }: {
  readonly packageName: string;
  readonly bindings: PluginPageBindings;
}): ReactElement | null {
  const kit = useInvestKit(bindings.localeSource, NAMESPACE);
  const { status } = useProviderStatus(bindings.providerStatus ?? getShell()?.providerStatus);
  if (status.state !== 'ready') return null;
  const entry = statusEntryOf(status, packageName);
  if (entry === undefined) return null;
  const empty = entry.venues.length === 0 && entry.datasets.length === 0;
  const clock = entry.health?.lastSuccess === undefined
    ? undefined
    : new Date(entry.health.lastSuccess).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return createElement('section', { className: 'dsh-invest-plugin-section', 'data-package': packageName },
    createElement('h4', { className: 'dsh-invest-plugin-section-title' }, kit.t('pluginSection.title')),
    empty
      ? createElement('p', { className: 'dsh-invest-plugin-section-note' }, kit.t('pluginSection.empty'))
      : null,
    entry.venues.length === 0 ? null : idList(kit.t('pluginSection.venues'), entry.venues, 'venues'),
    entry.datasets.length === 0 ? null : idList(kit.t('pluginSection.datasets'), entry.datasets, 'datasets'),
    entry.health?.lastError === undefined
      ? clock === undefined
        ? null
        : createElement('p', { className: 'dsh-invest-plugin-section-note' },
          kit.t('providerPage.statusLastSuccess', { time: clock }))
      : createElement('p', { className: 'dsh-invest-plugin-section-note dsh-invest-plugin-section-error' },
        kit.t('providerPage.statusLastError', {
          venue: entry.health.lastError.venue,
          message: entry.health.lastError.message,
        })));
}

/** 两个席位的 id（list 席位按 id 去重）。 */
export const BADGE_ID = 'dsh-invest/provider-badges';
export const SECTION_ID = 'dsh-invest/provider-section';
