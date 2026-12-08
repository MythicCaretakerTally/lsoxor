// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情的两张运行期注册表：模板 + 插槽。
 *
 * 语义照 harness `ui-slots` 的三条纪律，但运行期用本仓库的 `createRegistry`：
 * 同 id 抛错、disposer 幂等且做身份检查、订阅者逐个隔离。插槽按 kind 分表；
 * `snapshot()` 在两次变更之间返回同一个对象，View 才能安全地喂 `useSyncExternalStore`。
 *
 * @module dsh-invest/client/instrument/registry
 */

import { createRegistry, type Registry } from '../../shared/registry.ts';
import { resolveTemplate } from './resolution.ts';
import type {
  DetailChartContribution,
  DetailChartOverlayContribution,
  DetailChartToolbarContribution,
  DetailContributionBase,
  DetailFactContribution,
  DetailHeaderActionContribution,
  DetailHeaderContribution,
  DetailTabContribution,
  DetailTabFilter,
  InstrumentDetailSlotRegistry,
  InstrumentDetailSlotSnapshot,
  InstrumentDetailTemplate,
  CatalogPort,
  InstrumentDetailTemplateRegistry,
  VenueInfoPort,
} from './types.ts';

/** 贡献 id 的命名空间规则：`<plugin>:<local>`，两段都非空。 */
const CONTRIBUTION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;

/** 模板 id 的规则：内置名（小写字母/数字/`-`）或命名空间。 */
const TEMPLATE_ID = /^(?:[a-z][a-z0-9-]*|[a-z][a-z0-9-]*:[a-z][a-z0-9-]*)$/;

/** 注册表构造参数。 */
export interface TemplateRegistryOptions {
  readonly warn: (message: string) => void;
  /** 当前能力清单；模板的 `requires` 不满足时注册被拒。 */
  readonly features?: readonly string[];
  /** 模板判定的两个外部端口；失败时判定落 default。 */
  readonly venueInfo?: VenueInfoPort;
  readonly catalog?: CatalogPort;
}

/** 插槽注册表构造参数。 */
export interface SlotRegistryOptions {
  readonly warn: (message: string) => void;
  /** 当前能力清单；`requires` 不满足时注册被拒。 */
  readonly features: readonly string[];
}

/**
 * 造一个模板表。
 * @param options - 诊断出口与可选判定函数。
 * @returns 模板注册表。
 */
export function createTemplateRegistry(options: TemplateRegistryOptions): InstrumentDetailTemplateRegistry {
  const registry: Registry<InstrumentDetailTemplate> = createRegistry('详情模板', options.warn);

  return {
    register(template) {
      if (!TEMPLATE_ID.test(template.id)) {
        throw new Error(`详情模板: id '${template.id}' 不是合法模板 id`);
      }
      const missing = (template.requires ?? []).filter((feature) => !(options.features ?? []).includes(feature));
      if (missing.length > 0) {
        throw new Error(`unsupported feature: 详情模板 '${template.id}' 需要 ${missing.join(',')}`);
      }
      return registry.register(template);
    },
    get: (id) => registry.get(id),
    list: () => registry.list(),
    subscribe: (listener) => registry.subscribe(listener),
    resolve(target, explicit) {
      return resolveTemplate({
        target,
        ...(explicit === undefined ? {} : { explicit }),
        templates: registry.list(),
        ...(options.venueInfo === undefined ? {} : { venueInfo: options.venueInfo }),
        ...(options.catalog === undefined ? {} : { catalog: options.catalog }),
      });
    },
  };
}

/** 造一个插槽表。 */
export function createSlotRegistry(options: SlotRegistryOptions): InstrumentDetailSlotRegistry {
  const { warn } = options;
  const tabs: Registry<DetailTabContribution> = createRegistry('详情 tab', warn);
  const filters: Registry<DetailTabFilter> = createRegistry('详情 tab filter', warn);
  const headers: Registry<DetailHeaderContribution> = createRegistry('详情 header', warn);
  const headerActions: Registry<DetailHeaderActionContribution> = createRegistry('详情 header 动作', warn);
  const facts: Registry<DetailFactContribution> = createRegistry('详情 facts', warn);
  const charts: Registry<DetailChartContribution> = createRegistry('详情图表', warn);
  const chartOverlays: Registry<DetailChartOverlayContribution> = createRegistry('详情图表叠加', warn);
  const chartToolbars: Registry<DetailChartToolbarContribution> = createRegistry('详情图表工具条', warn);

  let cache: InstrumentDetailSlotSnapshot | undefined;

  const invalidate = (): void => { cache = undefined; };

  for (const registry of [tabs, filters, headers, headerActions, facts, charts, chartOverlays, chartToolbars]) {
    registry.subscribe(invalidate);
  }

  /**
   * 公共校验：命名空间、必需字段、能力。
   *
   * 抛错而不是 warn：注册是代码路径，不是用户输入。拼错的 id 或漏掉的 render
   * 应该在 `apply` 时立刻炸，而不是等用户切到那个 tab 才白屏。
   */
  const accept = (what: string, contribution: DetailContributionBase): void => {
    if (!CONTRIBUTION_ID.test(contribution.id)) {
      throw new Error(`${what}: id '${contribution.id}' 没有命名空间(应为 <plugin>:<local>)`);
    }
    const missing = (contribution.requires ?? []).filter((feature) => !options.features.includes(feature));
    if (missing.length > 0) {
      throw new Error(`unsupported feature: ${what} '${contribution.id}' 需要 ${missing.join(',')}`);
    }
  };

  function byOrder<T extends { readonly order?: number }>(one: T, other: T): number {
    return (one.order ?? 100) - (other.order ?? 100);
  }
  function byPriority<T extends { readonly priority?: number }>(one: T, other: T): number {
    return (other.priority ?? 0) - (one.priority ?? 0);
  }

  return {
    registerTab(tab) {
      accept('详情 tab', tab);
      const isCore = tab.id.startsWith('core:');
      if (isCore !== (tab.core === true)) {
        throw new Error(`详情 tab: '${tab.id}' 的 core 标记与 id 前缀不一致`);
      }
      return tabs.register(tab);
    },
    registerTabFilter(filter) {
      accept('详情 tab filter', filter);
      return filters.register(filter);
    },
    registerHeader(header) {
      accept('详情 header', header);
      return headers.register(header);
    },
    registerHeaderAction(action) {
      accept('详情 header 动作', action);
      return headerActions.register(action);
    },
    registerFact(fact) {
      accept('详情 facts', fact);
      return facts.register(fact);
    },
    registerChart(chart) {
      accept('详情图表', chart);
      return charts.register(chart);
    },
    registerChartOverlay(overlay) {
      accept('详情图表叠加', overlay);
      return chartOverlays.register(overlay);
    },
    registerChartToolbar(action) {
      accept('详情图表工具条', action);
      return chartToolbars.register(action);
    },
    snapshot() {
      if (cache !== undefined) return cache;
      cache = {
        tabs: tabs.list().slice().sort(byOrder),
        filters: filters.list().slice().sort(byOrder),
        headers: headers.list().slice().sort(byPriority),
        headerActions: headerActions.list().slice().sort(byOrder),
        facts: facts.list().slice().sort(byOrder),
        charts: charts.list().slice().sort(byPriority),
        chartOverlays: chartOverlays.list().slice().sort(byOrder),
        chartToolbars: chartToolbars.list().slice().sort(byOrder),
      };
      return cache;
    },
    subscribe(listener) {
      const offs = [
        tabs.subscribe(listener), filters.subscribe(listener), headers.subscribe(listener),
        headerActions.subscribe(listener), facts.subscribe(listener), charts.subscribe(listener),
        chartOverlays.subscribe(listener), chartToolbars.subscribe(listener),
      ];
      return () => { for (const off of offs) off(); };
    },
  };
}
