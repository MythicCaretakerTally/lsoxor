// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把图表页的文档、控制器、回测客户端装配成 PinePanelHost。
 *
 * @module dsh-invest/client/chart/pine-panel/host
 */

import type { BacktestClient } from '../../../client/backtest-api.ts';
import type { ChartController } from '../controller.ts';
import type { ChartDocument } from '../../../shared/document.ts';
import type { IndicatorEngine } from '../../../shared/indicator/engine.ts';
import type {
  PinePanelHost,
  PinePanelState,
  PreparedPineScript,
  StagePineRunRequest,
  StagedPineRun,
  PineRunDetail,
  PineInputField,
  PineIndicatorRun,
} from './types.ts';

/** 装配依赖。 */
export interface PinePanelHostDeps {
  slug: string;
  readDocument(): Promise<ChartDocument>;
  updatePanel(mutator: (current: PinePanelState | undefined) => PinePanelState): Promise<void>;
  engine(): IndicatorEngine | undefined;
  chart(): ChartController | undefined;
  flushStudies(): Promise<void>;
  backtest(): BacktestClient;
}

/** Vela prepare 返回值的最小切面。 */
interface VelaPrepared {
  inputs?: unknown;
  meta?: unknown;
}

/** Vela 引擎最小切面。 */
interface VelaPreparable {
  prepare?(source: string, instanceId: string): Promise<unknown>;
}

/** 把 Vela 的 InputSchema 收窄成面板类型;不认识的条目丢掉。 */
function inputsOf(raw: unknown): PreparedPineScript['inputs'] {
  if (!Array.isArray(raw)) return [];
  const out: PineInputField[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const value = entry as Record<string, unknown>;
    if (typeof value['key'] !== 'string' || typeof value['title'] !== 'string') continue;
    if (typeof value['type'] !== 'string' || !('defval' in value)) continue;
    const defval = value['defval'];
    if (typeof defval !== 'string' && typeof defval !== 'number' && typeof defval !== 'boolean') continue;
    out.push({
      key: value['key'],
      title: value['title'],
      type: value['type'],
      defval,
      ...(typeof value['min'] === 'number' ? { min: value['min'] } : {}),
      ...(typeof value['max'] === 'number' ? { max: value['max'] } : {}),
      ...(typeof value['step'] === 'number' ? { step: value['step'] } : {}),
      ...(Array.isArray(value['options']) && value['options'].every((one) => typeof one === 'string')
        ? { options: value['options'] as string[] }
        : {}),
      ...(typeof value['group'] === 'string' ? { group: value['group'] } : {}),
      ...(typeof value['inline'] === 'string' ? { inline: value['inline'] } : {}),
      ...('when' in value ? { when: value['when'] } : {}),
      ...(typeof value['tooltip'] === 'string' ? { tooltip: value['tooltip'] } : {}),
    });
  }
  return out;
}

/** 面板状态的空值。 */
export function defaultPanelState(): PinePanelState {
  return { tabs: [], drawer: { open: false, tab: 'run', height: 380 } };
}

/**
 * 造一个面板宿主。
 * @param deps - 图表页提供的依赖。
 * @returns 面板端口。
 */
export function createPinePanelHost(deps: PinePanelHostDeps): PinePanelHost {
  const panelOf = (doc: ChartDocument): PinePanelState => {
    const extensions = doc['extensions'];
    const root = typeof extensions === 'object' && extensions !== null
      ? extensions as Record<string, unknown>
      : undefined;
    const raw = root?.['dshInvest'];
    const pine = typeof raw === 'object' && raw !== null
      ? (raw as { pine?: unknown }).pine
      : undefined;
    if (typeof pine !== 'object' || pine === null) return defaultPanelState();
    const value = pine as Partial<PinePanelState> & { draft?: unknown };
    // 旧面板把未加入图表的脚本存成 `draft`;升级后先收成一条标签,不让用户手写的内容消失。
    const legacyDraft = typeof value.draft === 'string' && value.draft.trim() !== '' ? value.draft : undefined;
    const tabs = Array.isArray(value.tabs) && value.tabs.length > 0
      ? value.tabs
      : legacyDraft === undefined
        ? []
        : [{
          id: 'legacy_draft',
          source: legacyDraft,
          inputs: {},
          updatedAt: Date.now(),
        }];
    return {
      tabs,
      ...(typeof value.activeId === 'string'
        ? { activeId: value.activeId }
        : legacyDraft === undefined ? {} : { activeId: 'legacy_draft' }),
      drawer: {
        open: value.drawer?.open !== false,
        tab: value.drawer?.tab === 'log' || value.drawer?.tab === 'error' ? value.drawer.tab : 'run',
        height: typeof value.drawer?.height === 'number' && Number.isFinite(value.drawer.height)
          ? Math.min(620, Math.max(240, value.drawer.height))
          : 380,
      },
      ...(typeof value.panelHeight === 'number' && Number.isFinite(value.panelHeight)
        ? { panelHeight: Math.min(900, Math.max(190, value.panelHeight)) }
        : {}),
    };
  };

  return {
    slug: deps.slug,
    async snapshot() {
      const document = await deps.readDocument();
      return {
        slug: deps.slug,
        studies: document.studies,
        reports: document.reports,
        panel: panelOf(document),
        document,
      };
    },
    async prepare(source, signal) {
      if (signal?.aborted === true) throw new Error('已取消');
      const engine = deps.engine();
      if (engine === undefined) throw new Error('没有 Pine 引擎(安装 dsh-invest-pine 后重试)');
      const vela = engine.velaEngine?.() as VelaPreparable | undefined;
      if (vela?.prepare === undefined) throw new Error('Pine 引擎没有 prepare');
      const prepared = await vela.prepare(source, `pine-panel-${Date.now().toString(36)}`) as VelaPrepared;
      const meta = typeof prepared.meta === 'object' && prepared.meta !== null
        ? prepared.meta as { title?: unknown; shorttitle?: unknown; overlay?: unknown }
        : {};
      return {
        inputs: inputsOf(prepared.inputs),
        meta: {
          ...(typeof meta.title === 'string' ? { title: meta.title } : {}),
          ...(typeof meta.shorttitle === 'string' ? { shorttitle: meta.shorttitle } : {}),
          ...(typeof meta.overlay === 'boolean' ? { overlay: meta.overlay } : {}),
        },
      };
    },
    async validate(source) {
      const chart = deps.chart();
      if (chart === undefined) return { ok: false, message: '图表还没就绪' };
      try {
        await chart.runScript(source);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
    async applyStudy(study) {
      const chart = deps.chart();
      if (chart === undefined) throw new Error('图表还没就绪');
      const exists = chart.getState().studies?.some((one) => one.id === study.id) === true;
      if (exists) {
        await chart.updateStudySource(study.id, study.source ?? '');
        await chart.setStudyInputs?.(study.id, study.inputs ?? {});
      } else {
        await chart.addStudy(study);
      }
      await deps.flushStudies();
    },
    async setStudyInputs(studyId, inputs) {
      const chart = deps.chart();
      if (chart === undefined) throw new Error('图表还没就绪');
      await chart.setStudyInputs?.(studyId, inputs as Record<string, unknown>);
      await deps.flushStudies();
    },
    async flushStudies() {
      await deps.flushStudies();
    },
    async runIndicator(source, inputs): Promise<PineIndicatorRun> {
      const chart = deps.chart();
      if (chart === undefined) throw new Error('图表还没就绪');
      const started = performance.now();
      const output = await chart.runScript(source, { inputs: inputs as Record<string, unknown> });
      const timeframe = chart.getState().timeframe ?? '—';
      return {
        id: `indicator_${Date.now().toString(36)}`,
        at: Date.now(),
        studyId: '',
        title: '',
        inputs,
        plots: output.plots.map((plot) => ({
          title: plot.title,
          ...(plot.color === undefined ? {} : { color: plot.color }),
          values: plot.values,
        })),
        markers: output.markers?.length ?? 0,
        bars: output.plots[0]?.values.length ?? 0,
        timeframe,
        warnings: (output.warnings ?? []).map((warning) => ({
          message: warning.message,
          ...(warning.line === undefined ? {} : { line: warning.line }),
        })),
        ms: Math.round(performance.now() - started),
      };
    },
    async stageRun(request: StagePineRunRequest): Promise<StagedPineRun> {
      return deps.backtest().run({
        slug: deps.slug,
        study: request.study,
        stage: true,
        source: request.source,
        inputs: request.inputs,
        ...(request.from === undefined ? {} : { from: request.from }),
        ...(request.to === undefined ? {} : { to: request.to }),
      });
    },
    async commitRun(name) {
      const result = await deps.backtest().commit(deps.slug, name);
      if (!result.reportAppended) throw new Error(result.warning ?? '报告未追加');
    },
    async readRun(name, signal): Promise<PineRunDetail> {
      if (signal?.aborted === true) throw new Error('已取消');
      return deps.backtest().read(deps.slug, name);
    },
    async savePanel(state) {
      await deps.updatePanel(() => state);
    },
  };
}
