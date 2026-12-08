// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表贡献的注册表 —— `ctx.invest.chart` 的实现。
 *
 * 与 `chart/provider-registry.ts` 同一个理由做成**模块级单例**：图表可能在服务面
 * 建好之前就创建 workspace，而这张表必须当下可读。门面与服务面是同一份事实。
 *
 * 语义**不用** Vela 的 last-wins：同 kind 同 id 第二次注册直接抛（`shared/registry`
 * 已固化这条纪律，也顺带给了 disposer 身份检查与订阅隔离）。
 *
 * @module dsh-invest/client/chart/contributions/registry
 */

import { createRegistry, type Registry } from '../../../shared/registry.ts';
import { createLogger } from '../../../shared/log.ts';
import { normalizeContributionId } from '../../../shared/chart-contributions/ids.ts';
import {
  CONTRIBUTION_KINDS,
  type ChartActionContribution,
  type ChartAgentActionContribution,
  type ChartAttachmentContribution,
  type ChartContributionRegistry,
  type ChartDefaultEngineContribution,
  type ChartIconContribution,
  type ChartKeybindingContribution,
  type ChartLayerContribution,
  type ChartLayoutContribution,
  type ChartLegendActionContribution,
  type ChartLegendCalloutContribution,
  type ChartPanelContribution,
  type ChartPickerContribution,
  type ChartRankContribution,
  type ChartStateContribution,
  type ChartTypeContribution,
  type ChartApi,
  type ContributionKind,
  type NativeIndicatorContribution,
} from '../../../shared/chart-contributions/types.ts';

/** 注册表里存的东西：原描述符 + 已校验的 id。 */
interface Entry {
  readonly id: string;
  readonly value: unknown;
}

/** 一张表的读侧（诊断、适配器、测试用）。 */
export interface ContributionTables {
  /** 某一类的全部注册项（注册顺序）。 */
  list(kind: ContributionKind): readonly unknown[];
  /** 任一表变化时通知。 */
  subscribe(listener: () => void): () => void;
}

/** 门面：`ctx.invest.chart`。 */
export interface ContributionRegistry extends ChartContributionRegistry, ContributionTables {}

/** 诊断出口的默认实现(没有注入时的 console 后备)。 */
const fallbackLog = createLogger(undefined, 'dsh-invest/chart');

function defaultWarn(message: string): void {
  fallbackLog.warn(message);
}

/**
 * 造一套注册表。
 * @param warn - 诊断出口（订阅者抛错时用）。
 * @returns 门面。
 */
export function createContributionRegistry(warn: (message: string) => void): ContributionRegistry {
  const tables = new Map<ContributionKind, Registry<Entry>>();
  for (const kind of CONTRIBUTION_KINDS) tables.set(kind, createRegistry<Entry>(`图表贡献(${kind})`, warn));

  const tableOf = (kind: ContributionKind): Registry<Entry> => tables.get(kind)!;

  /**
   * 校验并登记。
   * @param kind - 表名（进错误消息）。
   * @param contribution - 插件交的描述符。
   * @returns 撤销函数。
   */
  function add<T>(kind: ContributionKind, contribution: T): () => void {
    const record = typeof contribution === 'object' && contribution !== null
      ? contribution as { id?: unknown }
      : {};
    const id = normalizeContributionId(record.id);
    if (id === undefined) {
      throw new Error(`图表贡献(${kind}): id '${String(record.id)}' 必须形如 <plugin>:<local>`);
    }
    return tableOf(kind).register({ id: record.id as string, value: contribution });
  }

  const facade: ContributionRegistry = {
    panel: (c: ChartPanelContribution) => add('panel', c),
    action: (c: ChartActionContribution) => add('action', c),
    icon: (c: ChartIconContribution) => add('icon', c),
    rank: (c: ChartRankContribution) => add('rank', c),
    state: (c: ChartStateContribution) => add('state', c),
    chartType: (c: ChartTypeContribution) => add('chartType', c),
    nativeIndicator: (c: NativeIndicatorContribution) => add('nativeIndicator', c),
    layer: (c: ChartLayerContribution) => add('layer', c),
    layout: (c: ChartLayoutContribution) => add('layout', c),
    legendAction: (c: ChartLegendActionContribution) => add('legendAction', c),
    legendCallout: (c: ChartLegendCalloutContribution) => add('legendCallout', c),
    defaultEngine: (c: ChartDefaultEngineContribution) => add('defaultEngine', c),
    attachment: (c: ChartAttachmentContribution) => add('attachment', c),
    keybinding: (c: ChartKeybindingContribution) => add('keybinding', c),
    picker: (c: ChartPickerContribution) => add('picker', c),
    agentAction: (c: ChartAgentActionContribution) => add('agentAction', c),
    list: (kind: ContributionKind) => tableOf(kind).list().map((entry) => entry.value),
    subscribe(listener: () => void) {
      const offs = [...tables.values()].map((table) => table.subscribe(listener));
      return () => { for (const off of offs) off(); };
    },
  };
  return facade;
}

/** `ctx.invest.chart` 的单例。 */
export const chartContributionRegistry: ContributionRegistry = createContributionRegistry(defaultWarn);

/**
 * 订阅所有贡献表的变化。
 * @param listener - 变化回调。
 * @returns 取消订阅。
 */
export function subscribeContributions(listener: () => void): () => void {
  return chartContributionRegistry.subscribe(listener);
}


/** 当前是否装了图表选择器。 */
export function hasChartPicker(): boolean {
  return chartContributionRegistry.list('picker').length > 0;
}

/**
 * 调用已注册的图表选择器。
 * @param api - 当前图表壳的 api。
 * @returns 关闭函数；没有注册或打开失败时 undefined。
 */
export function openChartPicker(api: ChartApi): (() => void) | undefined {
  const contribution = chartContributionRegistry.list('picker')[0] as ChartPickerContribution | undefined;
  if (contribution === undefined) return undefined;
  try {
    const close = contribution.open(api);
    return typeof close === 'function' ? close : () => {};
  } catch (error) {
    defaultWarn(`图表选择器 ${contribution.id} 打开失败:${String(error)}`);
    return undefined;
  }
}
