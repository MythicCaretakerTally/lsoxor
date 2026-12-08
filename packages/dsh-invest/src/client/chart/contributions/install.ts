// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 把注册表里的贡献接到 Vela 上，并跟着表的变化增量同步。
 *
 * 两件事：
 * 1. **应用**：每条贡献交给对应 adapter（adapter 只认注入的 seam，不 import Vela）。
 * 2. **同步**：表变了就 diff —— 新增的补上、消失的撤销 —— 然后调一次 `refresh()`
 *    （生产里是 `workspace.refreshActions()`，Vela 会重投影动作/面板/附件/图例）。
 *
 * 启动那一次**不**刷新：workspace 刚建好，还没有可刷的东西。
 *
 * @module dsh-invest/client/chart/contributions/install
 */

import { describeError } from '../../../shared/errors.ts';
import type {
  ActionApi,
  ChartActionContribution,
  ChartApi,
  ChartPanelContribution,
  ChartAttachmentContribution,
  ChartDefaultEngineContribution,
  ChartKeybindingContribution,
  ChartLegendActionContribution,
  ChartLegendCalloutContribution,
  ChartStateContribution,
  ChartSurface,
  ChartLayerContribution,
  ChartLayoutContribution,
  ChartRankContribution,
  ChartTypeContribution,
  ContributionKind,
  EngineApi,
  NativeIndicatorContribution,
  PanelApi,
} from '../../../shared/chart-contributions/types.ts';
import { chartContributionRegistry, type ContributionRegistry } from './registry.ts';
import { applyAction, applyIcon, type ActionSeam, type IconSeam } from './adapters/actions.ts';
import { applyPanel, type PanelHeaderLike, type SidePanelSeam } from './adapters/panels.ts';
import { applyChartType, type ChartTypeSeam } from './adapters/chart-type.ts';
import { applyNativeIndicator, type NativeIndicatorSeam } from './adapters/native-indicator.ts';
import { applyLayer, type RendererLayerSeam } from './adapters/renderer-layer.ts';
import { applyLayout } from './adapters/layout.ts';
import { applyDefaultEngine } from './adapters/engine.ts';
import { applyRanking, type RankingSeam } from './adapters/ranking.ts';
import { applyState, type StateSeam } from './adapters/state.ts';
import { applyKeybinding, type KeymapSeam } from './adapters/keymap.ts';
import { applyAttachment, type AttachmentSeam } from './adapters/attachment.ts';
import { applyLegendAction, applyLegendCallout } from './adapters/legend.ts';

/** 目前接上的 Vela 注册面（后续 Task 逐个补齐）。 */
export interface ContributionSeams {
  readonly action: ActionSeam;
  readonly panel: SidePanelSeam;
  readonly icon: IconSeam;
  readonly chartType: ChartTypeSeam;
  readonly nativeIndicator: NativeIndicatorSeam;
  readonly layer: RendererLayerSeam;
  readonly layout: { registerLayout(definition: unknown): void; unregisterLayout?(id: string): void };
  readonly ranking: RankingSeam;
  readonly defaultEngine: { registerDefaultEngine(language: string, make: () => unknown): () => void };
  readonly state: StateSeam;
  /** workspace 自己的 keymap；没有 workspace 的场合可以不给。 */
  readonly keybinding?: KeymapSeam;
  readonly attachment: AttachmentSeam;
  readonly legendAction: { registerLegendAction(desc: unknown): () => void };
  readonly legendCallout: { registerLegendCallout(desc: unknown): () => void };
}

/** 接线参数。 */
export interface InstallOptions {
  /** Vela 的注册函数；测试注入假的。 */
  readonly seams: ContributionSeams;
  /** 表变了之后重投影。 */
  readonly refresh: () => void;
  /** 按 id 造 api；给 header 时说明调用方是面板。 */
  readonly apiFor: (id: string, ctx: unknown, header?: PanelHeaderLike) => ChartApi;
  /** Vela 的底部停靠（面板用）。 */
  readonly dockStripFor: (ctx: unknown) => (element: HTMLElement) => () => void;
  /** 图表类型 / 原生指标的数据面（把 Vela 的 host 换成 EngineApi）。 */
  readonly engineApiFor: (ctx: unknown) => EngineApi;
  /** `isSupported(symbol)` 用的 api（不来自 DataControl）。缺省按 symbol 现造一个。 */
  readonly symbolApiFor?: (symbol: string) => EngineApi;
  /** 快捷键的 api；缺省退回 `apiFor(id, undefined)`。 */
  readonly keybindingApi?: (id: string) => ChartApi;
  /**
   * 换标的 / 换活动 cell / venue 元数据晚到之后的通知。
   *
   * 动作的 `when` 由 Vela 每次重投影顶栏时求值；面板没有 `when`，核心只能按条件
   * 撤销/重新登记，所以它需要这条外部信号才知道「该重新算一次了」。
   */
  readonly subscribeVisibility?: (listener: () => void) => () => void;
  readonly warn: (message: string) => void;
  /** 测试注入；缺省是模块级单例。 */
  readonly registry?: ContributionRegistry;
  /** 已占用的默认引擎语言（install 自己拥有，跨条去重）。 */
  readonly claimedLanguages: Set<string>;
  /** 当前图表壳；缺省 `chart`。 */
  readonly surface?: ChartSurface;
  /** 运行时隐藏 / 恢复 Vela 内置顶栏入口。 */
  readonly setBuiltinVisible?: (id: 'indicators', visible: boolean) => void;
}

/** 本轮接上的种类；其余种类在后续 Task 里加。 */
const SUPPORTED: readonly ContributionKind[] = [
  'panel', 'action', 'icon', 'chartType', 'nativeIndicator', 'layer', 'layout', 'defaultEngine',
  'state', 'keybinding', 'attachment', 'legendAction', 'legendCallout',
];

/**
 * 取一个贡献的 id。
 * @param contribution - 注册项。
 * @returns id（坏形状给空串，只用于诊断）。
 */
function idOf(contribution: unknown): string {
  return typeof contribution === 'object' && contribution !== null
    ? String((contribution as { id?: unknown }).id ?? '')
    : '';
}

/**
 * 一条贡献是否属于当前图表壳。
 *
 * 只有 action / keybinding 声明了 surfaces；其余种类默认只进主图表页。
 * @param kind - 贡献种类。
 * @param contribution - 注册项。
 * @param surface - 当前图表壳。
 * @returns 是否应在本壳应用。
 */
function appliesToSurface(
  kind: ContributionKind,
  contribution: unknown,
  surface: ChartSurface,
): boolean {
  if (kind !== 'action' && kind !== 'keybinding') return surface === 'chart';
  const raw = (contribution as { surfaces?: unknown }).surfaces;
  const surfaces = Array.isArray(raw)
    ? raw.filter((value): value is ChartSurface => value === 'chart' || value === 'detail')
    : [];
  return (surfaces.length === 0 ? ['chart'] : surfaces).includes(surface);
}

/**
 * 一条面板贡献此刻是否该出现在面板条上。
 *
 * 条件抛错按可见处理：宁可多一个旧行为的面板按钮，也不要因为一次求值异常把
 * 用户本来能用的面板整块藏掉。
 * @param contribution - 面板贡献。
 * @param id - 贡献 id（诊断用）。
 * @param options - 接线参数。
 * @returns 是否应登记这块面板。
 */
function panelVisible(
  contribution: ChartPanelContribution,
  id: string,
  options: InstallOptions,
): boolean {
  if (contribution.when === undefined) return true;
  try {
    return contribution.when(options.apiFor(id, undefined));
  } catch (error) {
    options.warn(`面板 ${id} when: ${describeError(error)}`);
    return true;
  }
}

/**
 * 应用一条贡献。
 * @param kind - 种类。
 * @param contribution - 注册项。
 * @param options - 接线参数。
 * @returns 撤销函数；图标没有（Vela 不导出 unregister）。
 */
function applyOne(
  kind: ContributionKind,
  contribution: unknown,
  options: InstallOptions,
): (() => void) | undefined {
  const id = idOf(contribution);
  switch (kind) {
    case 'panel':
      return applyPanel(contribution as ChartPanelContribution, {
        seam: options.seams.panel,
        apiFor: (ctx, header) => options.apiFor(id, ctx, header) as PanelApi,
        dockStripFor: options.dockStripFor,
        warn: options.warn,
      });
    case 'action':
      return applyAction(contribution as ChartActionContribution, {
        seam: options.setBuiltinVisible === undefined
          ? options.seams.action
          : { ...options.seams.action, setBuiltinVisible: options.setBuiltinVisible },
        apiFor: (ctx) => options.apiFor(id, ctx) as ActionApi,
        warn: options.warn,
      });
    case 'chartType':
      return applyChartType(contribution as ChartTypeContribution, {
        seam: options.seams.chartType,
        engineApiFor: options.engineApiFor,
        warn: options.warn,
      });
    case 'nativeIndicator':
      return applyNativeIndicator(contribution as NativeIndicatorContribution, {
        seam: options.seams.nativeIndicator,
        engineApiFor: options.engineApiFor,
        symbolApiFor: options.symbolApiFor ?? ((symbol) => options.engineApiFor({ symbol })),
        warn: options.warn,
      });
    case 'layer':
      return applyLayer(contribution as ChartLayerContribution, { seam: options.seams.layer, warn: options.warn });
    case 'layout':
      return applyLayout(contribution as ChartLayoutContribution, { seam: options.seams.layout, warn: options.warn });
    case 'defaultEngine':
      return applyDefaultEngine(contribution as ChartDefaultEngineContribution, {
        seam: options.seams.defaultEngine,
        claimed: options.claimedLanguages,
        warn: options.warn,
      });
    case 'state':
      return applyState(contribution as ChartStateContribution, {
        seam: options.seams.state,
        apiFor: (ctx) => options.apiFor(id, ctx),
        warn: options.warn,
      });
    case 'keybinding':
      return options.seams.keybinding === undefined
        ? undefined
        : applyKeybinding(contribution as ChartKeybindingContribution, {
          seam: options.seams.keybinding,
          api: () => (options.keybindingApi === undefined
            ? options.apiFor(id, undefined)
            : options.keybindingApi(id)),
          warn: options.warn,
        });
    case 'attachment':
      return applyAttachment(contribution as ChartAttachmentContribution, {
        seam: options.seams.attachment,
        apiFor: (ctx) => options.apiFor(id, ctx),
        warn: options.warn,
      });
    case 'legendAction':
      return applyLegendAction(contribution as ChartLegendActionContribution, {
        seam: {
          registerLegendAction: options.seams.legendAction.registerLegendAction,
          registerLegendCallout: options.seams.legendCallout.registerLegendCallout,
        },
        apiFor: (ctx) => options.apiFor(id, ctx),
        warn: options.warn,
      });
    case 'legendCallout':
      return applyLegendCallout(contribution as ChartLegendCalloutContribution, {
        seam: {
          registerLegendAction: options.seams.legendAction.registerLegendAction,
          registerLegendCallout: options.seams.legendCallout.registerLegendCallout,
        },
        apiFor: (ctx) => options.apiFor(id, ctx),
        warn: options.warn,
      });
    case 'icon':
      applyIcon(contribution as { id: string; svg: string }, {
        seam: options.seams.icon,
        warn: options.warn,
      });
      return undefined;
    default:
      return undefined;
  }
}

/**
 * 开始把注册表接到 Vela。
 * @param options - 接线参数。
 * @returns 停止并撤销本轮的所有接线。
 */
export function startChartContributions(options: InstallOptions): () => void {
  const registry = options.registry ?? chartContributionRegistry;
  const applied = new Map<string, { dispose?: () => void }>();
  let rankingDispose: (() => void) | undefined;
  let rankingSignature = '';
  let disposed = false;

  const sync = (): void => {
    if (disposed) return;
    let changed = false;
    const desired = new Set<string>();

    for (const kind of SUPPORTED) {
      for (const contribution of registry.list(kind)) {
        const key = `${kind}:${idOf(contribution)}`;
        if (!appliesToSurface(kind, contribution, options.surface ?? 'chart')) continue;
        if (kind === 'panel'
          && !panelVisible(contribution as ChartPanelContribution, idOf(contribution), options)) continue;
        desired.add(key);
        if (applied.has(key)) continue;
        try {
          const dispose = applyOne(kind, contribution, options);
          applied.set(key, dispose === undefined ? {} : { dispose });
          changed = true;
        } catch (error) {
          options.warn(`图表贡献 ${key}: ${describeError(error)}`);
        }
      }
    }

    for (const [key, entry] of [...applied]) {
      if (desired.has(key)) continue;
      applied.delete(key);
      changed = true;
      try {
        entry.dispose?.();
      } catch (error) {
        options.warn(`图表贡献 ${key} 撤销: ${describeError(error)}`);
      }
    }

    const ranks = registry.list('rank').map((entry) => entry as ChartRankContribution);
    const signature = ranks.map((entry) => entry.id).join('|');
    if (signature !== rankingSignature) {
      rankingSignature = signature;
      rankingDispose?.();
      rankingDispose = applyRanking(ranks, { seam: options.seams.ranking, warn: options.warn });
      changed = true;
    }

    /*
     * 首次也要刷新：插件通常在图表页挂载**之前**就注册完了，而 workspace 是在
     * 之后才构造的 —— 不刷新，那批面板的 dock 按钮要等到下一次表变化才出现。
     */
    if (changed) options.refresh();
  };

  const off = registry.subscribe(() => { sync(); });
  sync();
  const offVisibility = options.subscribeVisibility?.(() => { sync(); }) ?? (() => {});

  return () => {
    disposed = true;
    offVisibility();
    off();
    for (const [key, entry] of applied) {
      try {
        entry.dispose?.();
      } catch (error) {
        options.warn(`图表贡献 ${key} 撤销: ${describeError(error)}`);
      }
    }
    applied.clear();
    try {
      rankingDispose?.();
    } catch (error) {
      options.warn(`图表排序撤销: ${describeError(error)}`);
    }
    rankingDispose = undefined;
  };
}
