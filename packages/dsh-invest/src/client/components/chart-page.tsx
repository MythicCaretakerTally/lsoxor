// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表页:两阶段渲染 —— **先画框架,再等数据**。
 *
 * ## 为什么框架不等文档
 *
 * 文档要过一次 HTTP(读盘 + 校验 + 版本)。如果整页等它,打开过程的第一秒是一块
 * 空白 —— 用户无法判断"在加载"还是"坏了"。所以页面同步画出框架、状态行与画布容器,
 * 状态行自己说"加载中";文档到了才把市场、画线、指标交给控制器。
 *
 * ## 失败面
 *
 * 文档读失败**不**是错误页:用内置默认文档继续画,状态行标"文档损坏,已用默认值"。
 * 一个坏文件不该让用户看不到图 —— 他要的是一张能用的图,而且此时最好的动作是
 * 让他在图上继续工作,而不是面对一个重试按钮。
 *
 * ## 为什么 Vela 是动态 import
 *
 * `ChartPage` 在 `apply` 时就进了模块图,而 Vela 是整包(~2MB)的图表库。顶层
 * import 会让**每次**插件激活都执行它,包括用户永远不打开图表的会话(以及
 * `scripts/verify.mjs` 那个只有替身 window 的产物验证环境)。所以端口工厂在
 * effect 里 `await import`:只有真的要画图时 Vela 才进入执行。
 *
 * @module dsh-invest/client/components/chart-page
 */

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { ChevronDown, LayoutGrid } from 'lucide-react';
import { BUILD_STAMP, PLUGIN_VERSION } from '../../shared/about.ts';
import { sharedMarketStream } from '../chart/market-stream.ts';
import { intradayContextOf, setIntradayContext, setIntradaySupport } from '../chart/intraday-entry.ts';
import { INTRADAY_PRICE_STYLE, intradayPriceAxisTicks } from '../chart/intraday-vela.ts';
import { readPreviousCloseOf } from '../chart/previous-close.ts';
import { venueClockOf, venueStreamChannelsOf, venueTimeframesOf } from '../chart/venue-timeframes.ts';
import { hostVenueTimeframes } from '../chart/host-provider.ts';
import type { VenueClock } from '../../shared/venue-clock.ts';
import type { StreamChannel } from '../../shared/invest/stream.ts';
import type { IntradaySubject } from '../../shared/invest/intraday.ts';
import type { InvestSettings } from '../../shared/settings.ts';
import type { PluginSourceInfo } from '../../shared/sources.ts';
import { viewIsUsable } from '../../shared/timeframe.ts';
import {
  configureVelaExtensions,
  configureVelaReplay,
  currentVelaExtensionsBridge,
  OPEN_CHART_SETTINGS_EVENT,
  OPEN_LAYOUT_EVENT,
  OPEN_TRADING_SETTINGS_EVENT,
  type DshInvestExtensions,
} from '../chart/extensions.ts';
import { createBacktestApi } from '../backtest-api.ts';
import { installPanelHeightControls } from '../chart/panel-height.ts';
import { createPinePanelHost } from '../chart/pine-panel/host.ts';
import { PINE_PANEL_SYNC_EVENT } from '../chart/pine-panel/events.ts';
import type { ScriptingEngine, SerializedDrawing } from '@luxalgo/vela';
import {
  DEFAULT_CHART_DOCUMENT,
  DEFAULT_CHART_STUDIES,
  DEFAULT_TIMEFRAME_FAVORITES,
  type ChartDocument,
  type ChartInstrument,
  type Drawing,
  type Study,
} from '../../shared/document.ts';
import { instrumentRefKey, velaSymbolOf } from '../../shared/invest/identity.ts';
import { instrumentOfVelaSymbol } from '../chart/vela-symbol.ts';
import { describeError } from '../../shared/errors.ts';
import { registerChartActions } from '../chart/actions.ts';
import { reportBatched, reportToHost } from '../diagnostics.ts';
import { GENERIC_TIMEFRAMES } from '../../shared/sources.ts';
import type { ChartController, ChartStatus, WorkspaceInfo } from '../chart/controller.ts';
import { dismissToast, showToast } from '../notifications.ts';
import { shouldPollNow } from '../panel-visibility.ts';
import { ChartEmptyState } from './chart-empty-state.tsx';
import { useChangeToast } from './use-change-toast.ts';
import { createDrawingSync, type DrawingSync } from '../chart/drawings.ts';
import { fetchSourceAlternatives, type SourceAlternative } from '../chart/alternatives.ts';
import { hostVenueIsPrediction, registerHostVenue } from '../chart/host-provider.ts';
import { bareTickerOf, marketKeysOf } from '../chart/venue-market.ts';
import { clientChartProviderOf } from '../chart/provider-registry.ts';
import { fallbackTranslate, type Translate } from '../i18n.ts';
import type { LocaleId } from '../../shared/locale.ts';
import type { SettingsApi } from '../settings-api.ts';
import { getSessionId, getShell, type CommitResult, type ReadResult } from '../shell.ts';
import { requestIdentity } from '../session.ts';
import { currentInvestService } from '../invest/current.ts';
import { pageInvest } from '../invest/page-link.ts';
import { PreferencesDialog } from './preferences-dialog.tsx';
import { LayoutDialog } from './layout-dialog.tsx';

/** 页面入参。语言面由 tab 根传下来;单独挂载时可以不给(走默认语言字典)。 */
export interface ChartPageProps {
  /** 要画哪张图。 */
  readonly slug: string;
  /** 界面装饰词的翻译函数。 */
  readonly t?: Translate;
  /** DSH 当前语言;Vela 贡献面(自选/订单)用它,不读 navigator。 */
  readonly locale?: LocaleId;
  /**
   * 页面准备好后交出一个 flush（画线同步 + workspace 写入队列）；卸载时以
   * undefined 收回。标签页宿主用它保证「切 tab 之前先把这一张落盘」。
   */
  readonly registerFlush?: (flush: (() => Promise<void>) | undefined) => void;
  /**
   * 文档顶层的标的/周期已经落盘。标签页宿主用它重取摘要，让默认名跟着标的走。
   */
  readonly onMarketPersisted?: (instrument: ChartInstrument, timeframe: string) => void;
}

/** 没有宿主语言面时的缺省:按浏览器主语言猜中/英,Vela 与扩展文案共用同一份。 */
function resolvedLocaleOf(locale: LocaleId | undefined): LocaleId {
  if (locale !== undefined) return locale;
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

/** 能当普通对象用吗。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 从 chart.json 里取 dshInvest 扩展。 */
function dshExtensionsOf(document: ChartDocument): DshInvestExtensions {
  return (recordOf(recordOf(document.extensions)?.['dshInvest']) ?? {}) as DshInvestExtensions;
}



/** 两个结构化标的是否同一个身份（venue + market + ticker）。 */
function sameInstrument(left: ChartInstrument, right: ChartInstrument): boolean {
  return left.venue.trim().toLowerCase() === right.venue.trim().toLowerCase()
    && (left.market ?? '').trim().toLowerCase() === (right.market ?? '').trim().toLowerCase()
    && left.ticker === right.ticker;
}

/** 页面自己记住的文档摘要(只留渲染需要的字段,不把整份文档塞进 state)。 */
interface PageDocument {
  readonly instrument: ChartInstrument;
  readonly timeframe: string;
  /** Vela priceStyle(candles/line/...);旧文档没有时用默认。 */
  readonly priceStyle?: string;
  readonly source: ReadResult['source'];
  /** 读失败(不是"读到了一份默认文档")。 */
  readonly degraded: boolean;
}

/** 原生指标（由 workspace 的 ledger 恢复，不靠根文档 `studies` 持久化）。 */
function isNativeStudy(study: Study): boolean {
  return study.language === 'native' || study.nativeType !== undefined;
}

/** studies 写回防抖：恢复/连续增删会连发多次回调，合并成一次 patch。 */
const STUDIES_WRITE_DEBOUNCE_MS = 150;

/** 文档还没回来时的替身:框架已经画出去了,徽标先用默认市场。 */
const INITIAL_DOCUMENT: PageDocument = {
  instrument: DEFAULT_CHART_DOCUMENT.instrument,
  timeframe: DEFAULT_CHART_DOCUMENT.timeframe,
  source: 'file',
  degraded: false,
};


/**
 * 把文档顶层的标的/周期/画法盖回持久化的 workspace 状态。
 *
 * 为什么需要它:Vela 恢复持久化状态时,**它自己那份市场信息优先于构造参数** ——
 * 恢复出来的 cell 会覆盖 `symbol/timeframe/priceStyle` 种子。而 chart.json 顶层的
 * `instrument/timeframe/priceStyle` 才是权威:宿主侧动作(后台会话)只改这一层,不改
 * workspace 快照。不盖回去会有两个后果:用户下次打开看到的还是旧标的;页面随后把
 * 旧标的当成「用户切了市场」写回文档,把后台那次改动顶掉。
 *
 * 每个 cell 的旧串都在这里迁成结构；活动 cell 再跟随顶层 `instrument/timeframe/priceStyle`。
 * 形状不认识时原样返回 —— 这是展示层,不该成为恢复失败的原因。
 * @param document - `chart.json`（顶层标的是活动 cell 的权威）。
 * @returns 可直接交给 Vela 的 workspace 与按 cell id 索引的结构化标的。
 */
function prepareWorkspace(document: ChartDocument): {
  readonly workspace: unknown;
  readonly instruments: Record<string, ChartInstrument>;
} {
  const raw = document.workspace;
  const instruments: Record<string, ChartInstrument> = { ...(document.workspaceInstruments ?? {}) };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { workspace: raw, instruments };
  }
  const record = raw as { charts?: unknown; activeCellId?: unknown };
  if (!Array.isArray(record.charts)) return { workspace: raw, instruments };
  const cells = record.charts.map((cell) => (
    typeof cell === 'object' && cell !== null ? { ...(cell as Record<string, unknown>) } : cell
  ));
  const activeId = typeof record.activeCellId === 'string'
    ? record.activeCellId
    : typeof (cells[0] as { id?: unknown } | undefined)?.id === 'string'
      ? (cells[0] as { id: string }).id
      : undefined;
  const charts: unknown[] = [];
  for (const cell of cells) {
    if (typeof cell !== 'object' || cell === null) continue;
    const row = cell as Record<string, unknown>;
    const id = typeof row['id'] === 'string' ? row['id'] : '';
    if (id === '') continue;
    // 活动 cell 以根文档为准；其余 cell 必须有 workspaceInstruments 的结构，
    // 没有就丢弃 —— 运行期不再从旧 symbol 串反解。
    const instrument = id === activeId ? document.instrument : instruments[id];
    if (instrument === undefined) continue;
    instruments[id] = instrument;
    row['symbol'] = velaSymbolOf(instrument);
    if (id === activeId) {
      row['timeframe'] = document.timeframe;
      if (document.priceStyle !== undefined) row['priceStyle'] = document.priceStyle;
    }
    charts.push(cell);
  }
  return { workspace: { ...record, charts, ...(activeId === undefined ? {} : { activeCellId: activeId }) }, instruments };
}
/** 老文档的 studies 没有 cellId:归到当前活动 cell。 */
function normalizeStudies(studies: readonly Study[], cellId: string | null): Study[] {
  if (cellId === null) return [...studies];
  return studies.map((study) => (study.cellId === undefined ? { ...study, cellId } : study));
}

/** 只取某个 cell 的 studies;没有 cellId 的按活动 cell 处理。 */
function studiesOfCell(studies: readonly Study[], cellId: string | null | undefined): Study[] {
  if (cellId === null || cellId === undefined) return [...studies];
  return studies.filter((study) => (study.cellId ?? cellId) === cellId);
}

/**
 * 根文档画线并到画布现有画线上:同 id 以根文档为准,画布上多出来的保留。
 *
 * 挂载时 Vela 的 workspace 状态不恢复 `drawings`(它只在保存时被快照),所以根文档
 * 是画线唯一的恢复来源;这里做合并而不是整体替换,避免把只在画布上存在的画线抹掉。
 * @param current - 画布现有画线。
 * @param rootDrawings - 根文档画线。
 * @returns 合并结果。
 */
function mergeDrawings(current: readonly Drawing[], rootDrawings: readonly Drawing[]): Drawing[] {
  const byId = new Map(current.map((drawing) => [drawing.id, drawing]));
  for (const drawing of rootDrawings) byId.set(drawing.id, drawing);
  return [...byId.values()];
}

/**
 * 从 workspace 的活动 cell 取画线。
 *
 * Vela 恢复 workspace 状态时不套用它自己快照的 `drawings`,所以挂载时得自己读
 * 出来。形状不认识时返回空数组,由根文档的画线兜底。
 * @param workspace - 文档里的 workspace。
 * @param fromVela - Vela 序列化形态 → 规范画线。
 * @returns 活动 cell 的画线。
 */
function drawingsOfWorkspace(
  workspace: unknown,
  fromVela: (serialized: SerializedDrawing) => Drawing,
): Drawing[] {
  if (typeof workspace !== 'object' || workspace === null || Array.isArray(workspace)) return [];
  const record = workspace as { charts?: unknown; activeCellId?: unknown };
  if (!Array.isArray(record.charts)) return [];
  const activeId = typeof record.activeCellId === 'string' ? record.activeCellId : undefined;
  const found = activeId === undefined
    ? -1
    : record.charts.findIndex((cell) => (cell as { id?: unknown } | null)?.id === activeId);
  const index = found >= 0 ? found : 0;
  const cell = record.charts[index];
  if (typeof cell !== 'object' || cell === null) return [];
  const bag = (cell as { drawings?: unknown }).drawings;
  if (typeof bag !== 'object' || bag === null) return [];
  const list = (bag as { drawings?: unknown }).drawings;
  if (!Array.isArray(list)) return [];
  return list.flatMap((one) => {
    if (typeof one !== 'object' || one === null) return [];
    try {
      return [fromVela(one as SerializedDrawing)];
    } catch {
      return [];
    }
  });
}

/**
 * 让画布上的脚本指标与文档一致:补缺、换源码、删掉文档里已经没有的。
 *
 * 身份用 `Study.id`:页面的 `addStudyTo` 把它当作 Vela 的 indicator id,所以文档、
 * 图例、编辑器共用同一个键,不再按标题/下标猜。
 *
 * 跳过原生指标:它们由 workspace 的 native ledger 恢复,补一遍会多出一个。
 * @param target - 当前控制器。
 * @param studies - 文档里的指标清单。
 */
async function applyDocumentStudies(
  target: ChartController,
  studies: readonly Study[],
): Promise<void> {
  const wanted = studies.filter((study): study is Study & { source: string } =>
    (study.nativeType === undefined || study.nativeType === '')
    && study.source !== undefined && study.source !== '');
  const current = (target.getState().studies ?? []).filter((study) =>
    study.nativeType === undefined || study.nativeType === '');
  const byId = new Map(current.map((study) => [study.id, study]));
  const wantedIds = new Set(wanted.map((study) => study.id));
  for (const study of current) {
    if (!wantedIds.has(study.id)) await target.removeStudy(study.id);
  }
  for (const study of wanted) {
    const present = byId.get(study.id);
    if (present === undefined) {
      await target.addStudy(study);
      continue;
    }
    if (present.source === study.source) continue;
    await target.updateStudySource(study.id, study.source);
  }
}

/**
 * 卸载时等画线落盘的上限。
 *
 * `flush()` 是一次真实的 POST:磁盘慢/网络挂住时它可能永远不 resolve,而卸载路径
 * 里还排着 `stop()` 与 `destroy()` —— 不能为了最多 1 秒的编辑把整棵 Vela 留在
 * 内存里(它的 ResizeObserver/事件订阅会一直活着)。
 */
const FLUSH_TIMEOUT_MS = 1000;

/**
 * 设置里**启用**的数据源 id,加上 `/sources` 里的插件 venue —— 要注册进 Vela 的
 * 就是这一组。
 *
 * 插件 venue 不在设置文件里(它们没有启停开关,装了就有),所以只能从 sources 读。
 * 设置还没到时插件 id 仍要返回:文档可能先指向 `TENCENT`,provider 越晚登记,
 * 那一格就多挂起一会儿。
 * @param settings - 已读到的设置;未读到时只有插件 venue。
 * @param pluginVenueIds - `/sources` 里带 venue 的源 id。
 * @returns provider id 列表。
 */

/**
 * 这张图**真正用到**的 venue。
 *
 * Vela 只解析注册过的 provider 前缀(`resolve` 对没注册的 provider 返回 null),
 * 所以至少要把文档里出现过的标的与当前活动标的挂上。其余源不挂:这张图用不到
 * 就不该进它的解析表,切到别的源时 `setSymbol` 会补登记(`ensureProviders`)。
 *
 * 用到 = 文档里出现过的标的 + 当前活动标的;空图时取可用源的第一个,一个可用源
 * 都没有就保持空表。
 * @param settings - 当前设置。
 * @param pluginVenueIds - 插件注册的 venue id。
 * @param symbols - 这张图已知的标的。
 * @returns 去重后的 venue id(只含这张图真的会取数的源)。
 */
function providerIdsOf(
  settings: InvestSettings | undefined,
  pluginVenueIds: readonly string[] = [],
  symbols: readonly string[] = [],
): string[] {
  const known = new Set<string>([
    ...(settings?.builtins ?? []).filter((provider) => provider.enabled).map((provider) => provider.id),
    ...(settings?.custom ?? []).filter((provider) => provider.enabled).map((provider) => provider.id),
    ...(settings?.exchangeSources ?? []).filter((provider) => provider.enabled).map((provider) => provider.id),
    ...pluginVenueIds,
  ]);
  /*
   * 标的里的 provider 段与设置里的 id **按名字对上**,不按大小写对上:表里的 key
   * 永远是设置里那个字符串(不改写),但老文档里的 `BINANCE:` 仍要能认领到 `binance`。
   */
  const knownByName = new Map([...known].map((id) => [id.toLowerCase(), id]));
  const used: string[] = [];
  const push = (id: string): void => {
    const canonical = knownByName.get(id.toLowerCase());
    if (canonical === undefined || used.includes(canonical)) return;
    used.push(canonical);
  };
  for (const symbol of symbols) push(instrumentOfVelaSymbol(symbol)?.venue ?? '');
  /*
   * 一张图都没有的时候仍然要能画默认视图,但**不编一个 venue**:取当前可用源里
   * 的第一个(设置顺序 → `/sources` 顺序)。一个源都没有时保持空表 —— 空态由
   * 图表页自己回答,总比把不存在的 `binance` 注册进 Vela 好。
   */
  if (used.length === 0) {
    const first = known.values().next();
    if (first.done !== true) used.push(first.value);
  }
  return used;
}

/**
 * 从 `/sources` 取插件 venue 的 id。
 * @param sources - 插件数据源元数据。
 * @returns 带 venue 的源 id(去重)。
 */
function pluginVenueIdsOf(sources: readonly PluginSourceInfo[]): string[] {
  return [...new Set(sources.flatMap((source) => (source.venue === undefined ? [] : [source.venue.id])))];
}

/**
 * 登记 `/sources` 里的 venue 元数据（周期 / 能力 / 时钟 / 标的图标）。
 *
 * 必须在建图之前至少跑一次：状态栏的标的 logo 取自 venue 的图标模板，图建好
 * 之后才登记就只剩类别标记。
 * @param sources - 插件数据源元数据。
 * @param locale - 展示名取哪种语言。
 */
function registerSourceVenues(sources: readonly PluginSourceInfo[], locale: 'zh' | 'en'): void {
  for (const source of sources) {
    /* v8 ignore next -- 解析器已经丢掉坏 venue;这里只是对形状再防一次。 */
    if (source.venue !== undefined) registerHostVenue(source.venue, locale);
  }
}

/**
 * 这条插件源能不能读历史 K 线。
 *
 * 优先读 manifest 的能力投影（`caps.history` 存在 = 有 history 切面）；旧宿主
 * 没有 `caps` 时退回「`timeframes` 非空」这条粗信号 —— 它正是设置页今天判断
 * 一个源能不能画图用的字段。
 * @param source - `/sources` 的一条源。
 * @returns 能读历史时为 true。
 */
function servesHistoryOf(source: PluginSourceInfo): boolean {
  const venue = source.venue;
  if (venue === undefined) return false;
  return venue.caps === undefined ? venue.timeframes.length > 0 : venue.caps.history !== undefined;
}

/**
 * 这条源是不是某个 provider 段（id / 旧别名 / venue id）。
 * @param source - `/sources` 的一条源。
 * @param venue - 标的里的 provider 段，例如 `BINANCE`。
 * @returns 命中时为 true（大小写不敏感）。
 */
function sourceMatchesVenue(source: PluginSourceInfo, venue: string): boolean {
  const wanted = venue.trim().toLowerCase();
  // 没有 venue 的元数据源（详情源）不提供行情，不能算「这个标的有主人」。
  if (wanted === '' || source.venue === undefined) return false;
  const names = [source.id, ...(source.aliases ?? []), source.venue.id];
  return names.some((name) => name.trim().toLowerCase() === wanted);
}

/**
 * 默认文档里的标的在当前源里是否有主人；没有就改选第一个能画图的默认标的。
 *
 * 只用源自己声明的 `defaultInstrument`：核心不猜「第一个标的」，也不认识任何
 * 交易所。没有任何源、或没有源声明默认标的时返回 undefined，调用方保留空态。
 * @param sources - 当前 `/sources` 投影。
 * @returns 可用的默认标的；没有时 undefined。
 */
export function defaultInstrumentOf(sources: readonly PluginSourceInfo[]): ChartInstrument | undefined {
  for (const source of sources) {
    const instrument = source.defaultInstrument;
    if (instrument === undefined || instrument.ticker.trim() === '') continue;
    if (!servesHistoryOf(source)) continue;
    return {
      venue: source.id,
      ticker: instrument.ticker,
      ...(instrument.market === undefined ? {} : { market: instrument.market }),
      ...(source.assetClass === undefined ? {} : { assetClass: source.assetClass }),
    };
  }
  return undefined;
}

/**
 * 补上源的资产类别。
 *
 * 默认文档与源声明的默认标的都只有身份三字段；没有类别时状态栏会落成「?」，
 * 而源自己声明了 `assetClass`。
 * @param instrument - 文档里的结构化标的。
 * @param source - 它所属的源。
 * @returns 带类别的标的（已有类别或源没声明时原样返回）。
 */
function withSourceAssetClass(instrument: ChartInstrument, source: PluginSourceInfo): ChartInstrument {
  if (instrument.assetClass !== undefined || source.assetClass === undefined) return instrument;
  return { ...instrument, assetClass: source.assetClass };
}

/**
 * 默认文档的标的选择：当前 venue 有源就保留，没有就换第一个可画的默认标的。
 *
 * `DEFAULT_CHART_DOCUMENT.instrument` 是刻意的 fail-open（见 `shared/document.ts`），
 * 不能删；但它只在 binance 源在场时画得出来。一个源都没有时保留原标的（空态），
 * 不编一个不存在的 venue。
 *
 * 当前 venue 有源时保留结构、只补源声明的资产类别；没有才换用源声明的默认标的。
 * @param instrument - 文档里的结构化标的。
 * @param sources - 当前 `/sources` 投影。
 * @returns 实际交给控制器的标的。
 */
function defaultInstrumentChoice(
  instrument: ChartInstrument,
  sources: readonly PluginSourceInfo[],
): ChartInstrument {
  const source = instrument.venue === ''
    ? undefined
    : sources.find((one) => sourceMatchesVenue(one, instrument.venue));
  if (source !== undefined) return withSourceAssetClass(instrument, source);
  return defaultInstrumentOf(sources) ?? instrument;
}

/**
 * 把注册表里带 Vela 适配器的引擎收成工厂表。
 *
 * 只收有 `velaEngine` 的那些:一个纯批处理引擎(只有 `run`)塞进 `engines` 会让
 * 图表在加指标时拿到一个形状不符的对象,而失败点会离原因很远。
 * @param indicatorEngines - 客户端指标引擎注册表。
 * @returns 语言 → Vela 引擎工厂。
 */
function engineFactories(indicatorEngines: {
  list(): readonly { readonly language: string }[];
  get(language: string): { velaEngine?(): unknown } | undefined;
}): Record<string, () => ScriptingEngine> {
  const factories: Record<string, () => ScriptingEngine> = {};
  for (const info of indicatorEngines.list()) {
    // list() 就是从同一张表投影出来的,所以 get 一定命中(命中不了说明注册表坏了)。
    const engine = indicatorEngines.get(info.language)!;
    if (engine.velaEngine !== undefined) {
      const factory = engine.velaEngine.bind(engine);
      factories[info.language] = () => factory() as ScriptingEngine;
    }
  }
  return factories;
}

/** 文档来源的说明;正常读到文件时不加噪音。 */
/**
 * 一次性失败:同一类失败的后续消息原地更新(画线自动保存每次编辑都会提交,失败会连发),
 * 6 秒够读完一条带原因的文案。
 */
type FailureArea = 'save' | 'restore' | 'studies' | 'type' | 'view' | 'config';

/** 一次成功装载之后,这些告警都过期了 —— 它们说的是上一次失败。 */
const FAILURE_AREAS: readonly FailureArea[] = ['save', 'restore', 'studies', 'type', 'view', 'config'];

/** 数据没来时的自动重试节奏；用完就停，剩下的由卡片上的重试接手。 */
const RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000];

function notifyFailure(area: FailureArea, title: string): void {
  showToast({ kind: 'error', title, id: `chart.${area}`, duration: 6000 });
}

function documentNote(document: PageDocument, t: Translate): string | undefined {
  if (document.degraded) return t('chart.document.degraded');
  if (document.source === 'backup') return t('chart.document.backup');
  if (document.source === 'default') return t('chart.document.default');
  return undefined;
}

/**
 * 图表页。
 * @param props - 见 {@link ChartPageProps}。
 * @returns 框架 + 状态行 + 画布容器。
 */
export function ChartPage(props: ChartPageProps): ReactElement {
  const { t = fallbackTranslate, locale: pageLocale } = props;
  const [status, setStatus] = useState<ChartStatus>({ kind: 'loading' });
  /** 控制器初始化失败后原地重建的次数（`重试` 不刷新页面）。 */
  const [initAttempt, setInitAttempt] = useState(0);
  /** 文档里的 venue 已不在当前源表里：卡片改成「换标的」，重试没有对象。 */
  const [venueMissing, setVenueMissing] = useState(false);
  /**
   * 控制器是否已经挂上画布。
   *
   * 加载卡片只在没挂上时出现(首屏读文档/设置那段画布全空);挂上之后换标的的
   * `load:start` 不该再出卡片 —— 旧数据还在,Vela 自己也有加载指示。
   */
  const [painted, setPainted] = useState(false);
  const [documentState, setDocumentState] = useState<PageDocument>(INITIAL_DOCUMENT);
  const instrumentKey = instrumentRefKey(documentState.instrument);
  /** 分时的 venue 元数据；模式本身是 priceStyle + 1m，不是这个状态。 */
  const [intradayMeta, setIntradayMeta] = useState<{
    readonly clock?: VenueClock;
    readonly supported: boolean;
  }>({ supported: false });
  /** 元数据可能先于控制器到达：记下结论，控制器建好后再写入口表。 */
  const intradaySupportedRef = useRef(false);
  /** 数据源设置;未读到(加载中/失败)时 undefined —— 界面 fail open 到文档里的标的。 */
  const localeRef = useRef(pageLocale);
  localeRef.current = pageLocale;
  /** 实时翻译:标的搜索弹窗在打开时求值,语言变了立刻生效(不重建图)。 */
  const tRef = useRef(t);
  tRef.current = t;
  const [settings, setSettings] = useState<InvestSettings | undefined>(undefined);
  /** 设置读取失败的原因;对话框据此画一行可重试的说明。 */
  const [settingsError, setSettingsError] = useState<string | undefined>(undefined);
  /** 每次 +1 触发一次重新读取(对话框的重试入口)。 */
  const [settingsReload, setSettingsReload] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'general' | 'trading'>('general');
  const [layoutOpen, setLayoutOpen] = useState(false);
  const layoutOpenRef = useRef(false);
  const [layoutPosition, setLayoutPosition] = useState<{ left: number; top: number } | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const [workspaceInfo, setWorkspaceInfo] = useState<WorkspaceInfo>({
    id: '1', label: '1', rows: 1, cols: 1, cells: 1, sync: {},
  });
  /**
   * 工具栏换市场最终没保存。
   *
   * 不用 `onStatus` 的 ready 清理:换市场会触发一次重载,而那条 ready 几乎一定在
   * 提交失败之后到 —— 它说的是换市场本身,不是取数。只有下一次**成功**的保存才置回。
   */
  const [marketFailed, setMarketFailed] = useState(false);
  /**
   * 实时推送是否可用。false 时图表靠 3s 轮询续命 —— 界面必须说出来，
   * 否则「慢了」和「坏了」看起来一样（next.html §21.5 的可截图状态）。
   */
  const [liveDown, setLiveDown] = useState(false);
  useEffect(() => {
    const stream = sharedMarketStream();
    // 端口给出的状态就是「推送是否在走」：mux 没装/被拦/断开都为 false。
    const off = stream.onStatus((connected) => { setLiveDown(!connected); });
    setLiveDown(!stream.connected);
    return off;
  }, []);

  /*
   * 实时断线要说,但**不能立刻说**:mux 连上是异步的,首帧必然 down,立即报会在每次
   * 打开图表时闪一条假告警。所以持续 3 秒才报一次;恢复时只在报过之后再说一句。
   * 它们以前常驻在顶部横条上;横条拆掉后不再有常驻位(见 spec §7 的已知代价)。
   */
  const liveDownAnnounced = useRef(false);
  useEffect(() => {
    const offline = (): void => {
      liveDownAnnounced.current = true;
      showToast({ kind: 'error', title: tRef.current('chart.status.liveDown'), id: 'chart.live', duration: 6000 });
    };
    if (!liveDown) {
      if (liveDownAnnounced.current) {
        liveDownAnnounced.current = false;
        showToast({ kind: 'success', title: tRef.current('chart.status.liveBack'), id: 'chart.live', duration: 4000 });
      }
      return undefined;
    }
    const timer = setTimeout(offline, 3000);
    return () => { clearTimeout(timer); };
  }, [liveDown]);
  /*
   * 文档来源用「降级 / 普通来源」做键,不用整个对象:换标的会换出一个新对象,
   * 拿对象当值会在每次换标的重提里再弹一遍。
   */
  const documentKey = documentState.degraded ? 'degraded' : documentState.source;
  useChangeToast(documentKey, (_previous, next) => {
    if (next === 'degraded') {
      // 降级时画线同步器根本没起,用户画的每一笔都会被丢弃 —— 这条必须说清楚。
      return { kind: 'error', title: t('chart.notice.drawingsDisabled'), id: 'chart.drawings', duration: 8000 };
    }
    const note = documentNote(documentState, t);
    return note === undefined
      ? undefined
      : { kind: 'info', title: note, id: 'chart.document', duration: 6000 };
  });
  useChangeToast(marketFailed, (_previous, next) => next
    ? { kind: 'error', title: t('chart.notice.marketFailed'), id: 'chart.market', duration: 6000 }
    : undefined);

  /** 初始化失败的**翻译后**明细;技术原因留在 `status.message` 里,不直接上屏。 */
  const [detail, setDetail] = useState<string | undefined>(undefined);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<ChartController | undefined>(undefined);
  /** 数据没来时自动重试的次数；`ready` 或换标的时清零。 */
  const retryAttemptsRef = useRef(0);
  /** true 之后 Vela 的 workspace 文档是唯一写入者,root 字段不再重复提交。 */
  const workspaceReadyRef = useRef(false);
  /** 平移/缩放与外观配置都是高频事件:合并成一次写盘。 */
  const viewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const configTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /**
   * 页面**当前**的市场身份。`setDocumentState` 是异步的,而 `market:changed` 可能在
   * 同一帧里连续到达 —— 用它比较"这次事件是不是真的换了市场",而不是拿 state 闭包。
   */
  const documentStateRef = useRef<PageDocument>(INITIAL_DOCUMENT);
  /** 上一次看到的指标清单;用来区分「用户新加」与「文档恢复」。 */
  const studiesRef = useRef<readonly Study[] | undefined>(undefined);
  /** chart.json 里的 studies(所有 cell)。画布上的 `studiesRef` 只记当前 cell 的基线。 */
  const documentStudiesRef = useRef<readonly Study[]>([]);
  /** 恢复文档期间 Vela 会多次回调 onStudiesChange,这期间只更新基线、不报新增。 */
  const restoringStudiesRef = useRef(false);
  /** 这张图已知的标的(文档的 + 活动 cell 的)。provider 只按这些源的 venue 登记。 */
  const symbolsRef = useRef<string[]>([]);
  /**
   * 最近一次读到的设置。控制器在 effect 里创建,而设置可能比它晚到(两条独立的
   * 请求),所以创建时读 ref 而不是 state 闭包;晚到的设置再补注册 provider。
   */
  const settingsRef = useRef<InvestSettings | undefined>(undefined);
  /**
   * `/sources` 里带 venue 的插件源 id。
   *
   * 它们不在设置文件里,所以单独记一份:文档先到、控制器后建、设置再晚到,这三个
   * 时机都要能拿到同一份列表。
   */
  const pluginVenueIdsRef = useRef<readonly string[]>([]);
  /** venue → 展示名(`/sources` 的 label);换源建议用它而不是裸 id。 */
  const sourceLabelsRef = useRef<ReadonlyMap<string, string>>(new Map());
  /** 「换一个数据源」的候选与「问过谁」的记账(每个标的只问一次)。 */
  const [alternatives, setAlternatives] = useState<readonly SourceAlternative[]>([]);
  const alternativesAskedRef = useRef<string | undefined>(undefined);
  /** 设置客户端:读到设置之后保存/检查更新都走它(壳被销毁也不影响已拿到的实例)。 */
  const settingsApiRef = useRef<SettingsApi | undefined>(undefined);
  /*
   * 自选表点击 → 工作台 activeInstrument → 本页切图。只在自选侧写,图表回写
   * 文档不会反过来再触发一次;两边都用 `venue:ticker`。
   */
  useEffect(() => {
    const invest = pageInvest();
    if (invest === undefined) return undefined;
    const sessionId = getSessionId();
    const scope = sessionId === undefined
      ? { kind: 'workspace' as const, workspaceId: null, sessionId: null }
      : { kind: 'session' as const, workspaceId: null, sessionId };
    const sync = (): void => {
      const active = invest.getSnapshot(scope).activeInstrument;
      if (active === null) return;
      const symbol = velaSymbolOf(active);
      if (!symbolsRef.current.includes(symbol)) symbolsRef.current = [...symbolsRef.current, symbol];
      const controller = controllerRef.current;
      if (controller === undefined || controller.getState().symbol === symbol) return;
      /* v8 ignore next -- 图表尚未 ready 的防御分支;下一条 ready 会重新同步。 */
      void controller.setSymbol(active).catch(() => {});
    };
    const off = invest.subscribe(sync);
    sync();
    return off;
  }, [status.kind]);

  /*
   * 语言变了:面板标题、动作文案这些在"应用贡献时"求值的字段要按新语言重算。
   * 首帧 controller 还没建,`?.` 直接跳过。
   */
  useEffect(() => {
    // Vela 自己的菜单/设置/内置指标不跟随 document,只认 setLocale;贡献面的标题
    // 则是应用时求值,所以两件事一起做。
    controllerRef.current?.setLocale?.(resolvedLocaleOf(pageLocale));
    controllerRef.current?.refreshContributions?.();
  }, [pageLocale]);

  /*
   * 设置读取独立于文档:两者都失败时页面仍然要能画(各自 fail open)。重新读取
   * 只由对话框的重试驱动,所以这里以 `settingsReload` 为依赖,而不是每次渲染都读。
   */
  /*
   * 数据没来时问一次「还有哪个源能画这只票」。换源不静默发生:候选只渲染成
   * 按钮,口径变化由用户点那一下决定(跨源前复权基准不同)。
   */
  useEffect(() => {
    if (status.kind !== 'unavailable' && status.kind !== 'unresolved') {
      alternativesAskedRef.current = undefined;
      setAlternatives((current) => (current.length === 0 ? current : []));
      return undefined;
    }
    if (alternativesAskedRef.current === instrumentKey) return undefined;
    alternativesAskedRef.current = instrumentKey;
    let cancelled = false;
    void fetchSourceAlternatives(documentState.instrument, documentState.timeframe).then((found) => {
      if (cancelled) return;
      setAlternatives(found.candidates.filter((one) => (
        one.venue !== documentState.instrument.venue
        || one.market !== documentState.instrument.market
        || one.ticker !== documentState.instrument.ticker
      )).slice(0, 4));
    });
    return () => { cancelled = true; };
  }, [status.kind, instrumentKey, documentState.timeframe]);

  /*
   * 数据没来由页面自己退避重试:一次上游抖动不该变成「请用户去查代理/刷新」。
   * 换标的与一次成功装载会清零;四次之后停下,把剩下的一下交给卡片上的重试。
   */
  useEffect(() => {
    retryAttemptsRef.current = 0;
  }, [instrumentKey]);
  useEffect(() => {
    if (status.kind === 'ready') {
      retryAttemptsRef.current = 0;
      return undefined;
    }
    if (
      status.kind !== 'unavailable'
      || status.cause === 'init'
      || status.cause === 'timeframe'
      || venueMissing
    ) {
      return undefined;
    }
    const attempt = retryAttemptsRef.current;
    if (attempt >= RETRY_DELAYS_MS.length || !shouldPollNow()) return undefined;
    const timer = window.setTimeout(() => {
      retryAttemptsRef.current += 1;
      controllerRef.current?.retry();
    }, RETRY_DELAYS_MS[attempt]!);
    return () => { window.clearTimeout(timer); };
  }, [status.kind, instrumentKey, venueMissing]);

  /** 把右侧原生价格轴换成涨跌幅；退出分时清掉。 */
  const applyIntradayTicks = useCallback((): void => {
    const context = intradayContextOf(controllerRef.current?.workspaceHost?.());
    if (context === undefined) {
      controllerRef.current?.setPriceAxisTicks?.(null);
      return;
    }
    void readPreviousCloseOf(context.subject.venue, context.subject.ticker, context.clock, {
      ...(context.subject.market === undefined ? {} : { market: context.subject.market }),
      ...(context.subject.type === undefined ? {} : { type: context.subject.type }),
    }).then((previousClose) => {
      controllerRef.current?.setPriceAxisTicks?.(intradayPriceAxisTicks(previousClose));
    }).catch(() => { /* 取不到就保留原生轴 */ });
  }, []);

  useEffect(() => {
    const shell = getShell();
    // 没有壳 = 没有 HTTP 客户端(组件被单独挂载)。这不是可重试的错误:不画错误,
    // 对话框会停在「正在读取」,与没有设置源的部署表现一致。
    if (shell === undefined) return undefined;
    settingsApiRef.current = shell.settings;
    let cancelled = false;
    void (async () => {
      /*
       * 先用首帧聚合（/bootstrap）一次拿回设置与源清单；旧宿主/失败再回退两条
       * 独立读。两条回退也各自失败：插件源读不到只该让插件 venue 缺席。
       */
      const boot = await shell.bootstrap(props.slug);
      if (cancelled) return;
      let loaded: InvestSettings | undefined;
      let settingsError: unknown;
      if (boot?.settings !== undefined) {
        loaded = boot.settings;
      } else {
        try {
          loaded = await shell.settings.read();
        } catch (error) {
          settingsError = error;
        }
      }
      if (cancelled) return;
      const sources = boot?.sources ?? await shell.sources.list().catch(() => []);
      const pluginIds = pluginVenueIdsOf(sources);
      pluginVenueIdsRef.current = pluginIds;
      const labelLocale = resolvedLocaleOf(pageLocale) === 'en' ? 'en' : 'zh';
      sourceLabelsRef.current = new Map(sources.flatMap((source) => (
        source.venue === undefined ? [] : [[source.venue.id, source.label[labelLocale]] as const]
      )));
      // 周期表是 Vela 的 info();晚登记也比不登记好,`info()` 每次读当下的表。
      registerSourceVenues(sources, resolvedLocaleOf(pageLocale));
      if (loaded === undefined) {
        // 失败开放:保留已经读到的(或出厂)设置,图表照常画。
        setSettingsError(describeError(settingsError ?? new Error('设置不可用')));
        return;
      }
      settingsRef.current = loaded;
      setSettings(loaded);
      setSettingsError(undefined);
      /*
       * 设置里的自定义源/交易所派生源不在 `/sources` 里，但它们的 label 仍然是
       * 用户看得懂的名字。只补展示名：周期/能力维持原来的空表与全 true 口径。
       */
      const locale = resolvedLocaleOf(pageLocale);
      const customIds = new Set(loaded.custom.map((provider) => provider.id));
      for (const source of [...loaded.custom, ...loaded.exchangeSources]) {
        // 插件 venue 的元数据来自 `/sources`；同名时不要用空表覆盖它。
        if (pluginIds.includes(source.id)) continue;
        const custom = customIds.has(source.id);
        registerHostVenue({
          id: source.id,
          timeframes: custom ? [...GENERIC_TIMEFRAMES] : [],
          maxLimit: custom ? 5000 : 0,
          displayName: { zh: source.label, en: source.label },
          ...(custom
            ? { capabilities: { enumerate: false, stream: true, symbolInfo: false } }
            : { requiresApiKey: true }),
        }, locale);
      }
      // 只注册不重设标的 —— 注册本身会解开「provider 还没到」的挂起加载。
      controllerRef.current?.ensureProviders(providerIdsOf(loaded, pluginIds, symbolsRef.current));
    })();
    return () => { cancelled = true; };
  }, [settingsReload, pageLocale]);

  /*
   * 分时的 venue 元数据：时钟/实时通道/1m 支持。结论写进入口表（动作的 when
   * 只查表，不解析 ctx.symbol），元数据晚到时 refreshActions 补投影。
   */
  useEffect(() => {
    const locale = resolvedLocaleOf(pageLocale) === 'en' ? 'en' : 'zh';
    const instrument = documentState.instrument;
    let cancelled = false;
    void Promise.all([
      venueClockOf(instrument.venue, locale),
      venueTimeframesOf(instrument.venue, locale),
    ]).then(([clock, timeframes]) => {
      if (cancelled) return;
      const supported = clock !== undefined && timeframes?.includes('1') === true;
      intradaySupportedRef.current = supported;
      setIntradayMeta({
        ...(clock === undefined ? {} : { clock }),
        supported,
      });
      const host = controllerRef.current?.workspaceHost?.();
      const subject = {
        venue: instrument.venue,
        ticker: instrument.ticker,
        ...(instrument.market === undefined ? {} : { market: instrument.market }),
        ...(instrument.type === undefined ? {} : { type: instrument.type }),
      };
      setIntradaySupport(host, supported);
      setIntradayContext(host, clock === undefined ? undefined : {
        subject,
        clock,
        setStatuslineOhlc: (visible) => { controllerRef.current?.setStatuslineOhlc?.(visible); },
        setInteractionLock: (locked) => { controllerRef.current?.setInteractionLock?.(locked); },
      });
      controllerRef.current?.refreshActions?.();
    }).catch(() => {
      // /sources 读不到：入口保持隐藏（fail closed），不影响 K 线。
    });
    return () => { cancelled = true; };
  }, [documentState.instrument.venue, documentState.instrument.ticker, pageLocale]);

  useEffect(() => {
    const shell = getShell();
    // 没有壳(组件被单独挂载,或壳已卸载)时只画框架:这不是可重试的错误。
    if (shell === undefined) return undefined;
    // 重建控制器（初始化失败后的原地重试）时，状态回到加载中，别留着上一轮的空态卡片。
    setStatus({ kind: 'loading' });
    setPainted(false);
    setDetail(undefined);
    /*
     * 先把三个面取出来:嵌套函数(restore/persistMarket)里 TypeScript 不再沿用
     * `shell !== undefined` 的窄化,而这三个 const 在声明处就已经是确定形状。
     */
    const actions = shell.actions;
    const indicatorEngines = shell.indicatorEngines;
    const documents = shell.documentsFor(props.slug);
    /*
     * 这一页读写的那份 chart.json 属于**挂载时**的请求身份(会话 + 工作区)。
     * 切会话时旧页在提交阶段卸载、持有者里已经是新身份 —— 此时再 flush 就会拿
     * 上一个会话的状态去写新会话的同名文件。身份对不上就只读不写。
     */
    const owner = requestIdentity();
    /**
     * 画线同步器直接读写文档客户端(不经过 {@link commitQueued});这份门面让它的
     * 写回也带上同一条身份校验,卸载时的 flush 不会落到新会话。
     */
    const drawingDocuments = {
      ...documents,
      commit: (patch: Partial<ChartDocument>, baseRevision: number): Promise<CommitResult> => (
        requestIdentity() === owner
          ? documents.commit(patch, baseRevision)
          : Promise.resolve({ ok: false, code: 'superseded', message: '会话已切换,画线不写入新会话。' })
      ),
    };

    /*
     * 本页对 chart.json 的读写只走这两条口子。
     *
     * 以前每个写回都先 `documents.read()` 拿 revision 再 `commit`：一次打开会为
     * 同一份文档发十来条 GET，而且多个 effect 并发提交时会互相 409。这里把
     * 「最近一次读/写后的快照」留在本地，写回排进一条队列：队列内的写共享
     * revision，只有真正撞车（别的标签页写了）才强制重读。读也共用同一份快照。
     */
    let latestRead: ReadResult | undefined;
    let writeChain: Promise<void> = Promise.resolve();
    const readLatest = async (force = false): Promise<ReadResult> => {
      if (!force && latestRead !== undefined) return latestRead;
      latestRead = await documents.read();
      return latestRead;
    };
    /** 排一次写；返回宿主结果，stale 由调用方决定是否重读重提。 */
    const commitQueued = (patch: Partial<ChartDocument>): Promise<CommitResult> => {
      const superseded = (): CommitResult =>
        ({ ok: false, code: 'superseded', message: '会话已切换,这份文档的写回已作废。' });
      const run = async (): Promise<CommitResult> => {
        // 入队时同一身份,排队期间也可能切会话/工作区:发送前再对一次。
        if (requestIdentity() !== owner) return superseded();
        const current = await readLatest();
        if (requestIdentity() !== owner) return superseded();
        const result = await documents.commit(patch, current.revision);
        if (result.ok) {
          latestRead = {
            document: { ...current.document, ...patch } as ChartDocument,
            revision: result.revision,
            source: current.source,
          };
        }
        return result;
      };
      const next = writeChain.then(run);
      writeChain = next.then(() => undefined, () => undefined);
      return next;
    };

    /** Vela 的 workspace 状态写入 chart.json.workspace;CAS 与 root 摘要共用文档客户端。 */
    async function writeWorkspace(state: unknown): Promise<void> {
      const workspaceInstruments = controller?.workspaceInstruments();
      const patch: Partial<ChartDocument> = {
        workspace: state,
        ...(workspaceInstruments === undefined ? {} : { workspaceInstruments }),
      };
      for (let attempt = 0; ; attempt += 1) {
        const result = await commitQueued(patch);
        if (result.ok) return;
        // 会话已换:这份状态属于旧会话,不是「保存失败」。
        if (result.code === 'superseded') return;
        if (attempt === 0 && result.code === 'stale-revision' && 'revision' in result) {
          await readLatest(true);
          continue;
        }
        throw new Error('message' in result ? result.message : result.code);
      }
    }

    let workspaceWrite: Promise<void> = Promise.resolve();
    /**
     * 上一次真正交给宿主的 workspace 状态。
     *
     * 两个作用：避免切 tab 时把没变过的状态再写一遍（每次切换都涨一个 revision 是
     * 噪音），以及让 `flushAll` 的「强制写当前状态」在没变时不产生请求。
     */
    let lastWorkspace: string | undefined;
    const queueWorkspaceWrite = (state: unknown): Promise<void> => {
      const next = workspaceWrite.then(() => writeWorkspace(state));
      workspaceWrite = next;
      return next;
    };
    const workspaceStorage = {
      async get() {
        try {
          // Vela 的 workspace 读取只发生在挂载/切 tab，强制读一次才能反映别处的写入与读失败。
          const current = await readLatest(true);
          const value = current.document.workspace === undefined
            ? null
            : JSON.stringify(prepareWorkspace(current.document).workspace);
          // Vela 读到的就是当前落盘值；它紧接着 set 同一份时不该再写一版。
          lastWorkspace = value ?? undefined;
          return value;
        } catch {
          return null;
        }
      },
      set(_key: string, value: string) {
        if (value === lastWorkspace) return Promise.resolve();
        lastWorkspace = value;
        const next = queueWorkspaceWrite(JSON.parse(value) as unknown).catch((error: unknown) => {
          notifyFailure('save', t('chart.notice.saveFailed', { message: describeError(error) }));
        });
        workspaceWrite = next;
        return next;
      },
    };

    let disposed = false;
    let controller: ChartController | undefined;
    let sync: DrawingSync | undefined;
    let unsubscribeStatus: (() => void) | undefined;
    /** 窄档抽屉的高度抓手；随图表实例一起装卸。 */
    let disposePanelHeights: (() => void) | undefined;

    /**
     * 把「这一张图」挂起的写入排空：画线同步 + Vela workspace 写入队列。
     *
     * 不做超时：调用方（标签页）自己与一个上限赛跑 —— 超时是**切换策略**，
     * 不是落盘语义，放在这里会让「卸载时的 flush」也跟着被截断。
     */
    const flushAll = async (): Promise<void> => {
      /*
       * Vela 的脏标记是**防抖**的（约 500ms）：此刻可能还没有任何东西入队，光等
       * `workspaceWrite` 会立刻返回，于是「先 flush 再切 tab」对布局状态不成立。
       * 所以主动向控制器要一份当前状态，塞进同一条队列 —— `set` 内部会去重，
       * 没变过就没有额外写入。
       */
      const state = controller?.getWorkspaceState();
      if (state !== undefined) {
        workspaceStorage.set('flush', JSON.stringify(state)).catch(() => {
          /* 失败会由 set 自己提示；这里只保证队列继续往下走 */
        });
      }
      await Promise.allSettled([
        flushStudies(),
        sync === undefined ? Promise.resolve() : sync.flush(),
        workspaceWrite,
      ]);
    };

    /*
     * 动作必须**同步**注册:宿主在页面 ready 之后才会下发动作,而 ready 由 tab 根的
     * effect 发出 —— 它排在页面的 effect 之后。异步注册会让第一秒里的动作全是
     * `action-unknown`,而那是"这个插件没有这个能力"的意思。
     */
    props.registerFlush?.(flushAll);
    /*
     * 客户端只剩截图这一个动作:文档与脚本动作在宿主侧(不要求这一页在场)。
     * 所以这里只交注册表与控制器入口;文档客户端仍是页面自己的同步面。
     */
    const disposeActions = registerChartActions({
      actions,
      controller: () => controllerRef.current,
    });

    /**
     * 宿主侧 `display` 动作落盘之后的刷新:重读文档,把画布跟上去。
     *
     * 套用市场、画法、画线与脚本指标 —— 这几项都是宿主侧动作会写的。布局/其余外观
     * 仍归用户,不在这里覆盖。
     */
    async function followDisplayAction(): Promise<void> {
      const target = controllerRef.current;
      if (disposed || target === undefined) return;
      let read: ReadResult;
      try {
        read = await readLatest(true);
      } catch (error) {
        throw new Error(`重读图表文档失败:${describeError(error)}`);
      }
      const pushed = read.document;
      const current = documentStateRef.current;
      if (!sameInstrument(pushed.instrument, current.instrument)) await target.setSymbol(pushed.instrument);
      if (pushed.priceStyle !== undefined && pushed.priceStyle !== current.priceStyle) {
        target.setPriceStyle?.(pushed.priceStyle);
      }
      if (pushed.timeframe !== current.timeframe) await target.setTimeframe(pushed.timeframe);
      documentStateRef.current = {
        ...documentStateRef.current,
        instrument: pushed.instrument,
        timeframe: pushed.timeframe,
        ...(pushed.priceStyle === undefined ? {} : { priceStyle: pushed.priceStyle }),
      };
      setDocumentState(documentStateRef.current);
      /*
       * 画线交给同步器:它同时换画布与 revision 锚。没有同步器(降级启动或少见
       * 的无 workspace 路径)时只把文档里的画线铺上去。
       */
      if (sync === undefined) target.setDrawings(pushed.drawings);
      else sync.adopt(pushed.drawings, read.revision);
      documentStudiesRef.current = pushed.studies;
      restoringStudiesRef.current = true;
      try {
        await applyDocumentStudies(target, studiesOfCell(pushed.studies, target.activeCellId()));
      } finally {
        holdStudiesBaseline(target);
      }
      window.dispatchEvent(new CustomEvent(PINE_PANEL_SYNC_EVENT, { detail: { slug: props.slug } }));
    }

    /*
     * 串成一条队列:两次 display 动作挨着到时,后一次的重读必须排在前一次套用之后,
     * 否则 `setSymbol` 与 `setTimeframe` 会交错,画布停在半新半旧的市场。
     */
    let displayQueue: Promise<void> = Promise.resolve();
    const unsubscribeDisplay = shell.onDisplayApplied((action) => {
      // 只关心图表文档类的动作;别的 display 动作由别的页面订阅同一个事件。
      if (!action.startsWith('chart.')) return;
      displayQueue = displayQueue.then(followDisplayAction).catch((error: unknown) => {
        notifyFailure('restore', t('chart.notice.restoreFailed', { reason: describeError(error) }));
      });
    });

    /** 恢复期间屏蔽「新增指标」上报;恢复的尾巴安静下来后再开闸。 */
    function holdStudiesBaseline(target: ChartController): void {
      studiesRef.current = (target.getState().studies ?? []) as readonly Study[];
      settleRestoreStudies(target);
    }

    /**
     * 等恢复的回调安静下来再结束「恢复中」。
     *
     * Vela 的 `onStudiesChange` 不保证在 `applyDocumentStudies` 的 await 内完成；
     * 只等一次 await 会把后续回调当成用户编辑，产生没有用户的 studies 写回。
     * 静默 200ms 后再开闸，期间只更新基线、不落盘。
     */
    function settleRestoreStudies(target: ChartController): void {
      if (restoreSettleTimer !== undefined) clearTimeout(restoreSettleTimer);
      restoreSettleTimer = setTimeout(() => {
        restoreSettleTimer = undefined;
        const final = (target.getState().studies ?? []) as readonly Study[];
        studiesRef.current = final;
        restoredStudyIds.clear();
        for (const study of final) restoredStudyIds.add(study.id);
        restoringStudiesRef.current = false;
      }, 200);
    }

    /** 把文档里的画线/指标铺回图上;失败只上报,不推翻已经画出来的图。 */
    async function restore(
      target: ChartController,
      drawings: ChartDocument['drawings'],
      studies: readonly Study[],
    ): Promise<void> {
      restoringStudiesRef.current = true;
      try {
        target.setDrawings(drawings);
        for (const study of studies) await target.addStudy(study);
      } catch (error) {
        notifyFailure('restore', t('chart.notice.restoreFailed', { reason: describeError(error) }));
      } finally {
        holdStudiesBaseline(target);
      }
    }

    /**
     * 用户在 **Vela 自己的工具栏**里换了市场:文档要跟上,否则刷新一次就丢。
     *
     * 先读文档比较一次:动作(`chart.set_symbol`)是**先提交再动画布**的,所以由动作
     * 驱动的市场变化在这里读到的文档已经是新值,不该再提交一遍(那会凭空多一个版本)。
     *
     * 撞车(stale-revision)只重读重提**一次**(与画线同步同一条纪律):另一个标签页
     * 在被接管前仍可能写一手,无限重试会变成两个页面互相顶掉对方。第二次仍失败就
     * 在状态行说明 —— 否则这次工具栏操作会静默消失。
     */
    async function persistMarket(timeframe: string, instrument: ChartInstrument): Promise<void> {
      /** 最终失败:开发日志 + 一条用户看得见的说明。 */
      const failed = (reason: string): void => {
        reportToHost('chart.market-save-failed', { reason });
        setMarketFailed(true);
      };
      try {
        for (let attempt = 0; ; attempt += 1) {
          /*
           * 先看本地快照：市场/周期没变时不发读请求（页面自己 retry 补发的合成事件
           * 走这条）。真正要写之前强制重读一次，别处的提交与本地的读失败都在这里
           * 决定「不提交」还是「提示失败」。
           */
          const cached = await readLatest();
          if (
            sameInstrument(cached.document.instrument, instrument)
            && cached.document.timeframe === timeframe
          ) {
            setMarketFailed(false);
            props.onMarketPersisted?.(instrument, timeframe);
            return;
          }
          const current = await readLatest(true);
          if (
            sameInstrument(current.document.instrument, instrument)
            && current.document.timeframe === timeframe
          ) {
            setMarketFailed(false);
            props.onMarketPersisted?.(instrument, timeframe);
            return;
          }
          const result = await commitQueued({ instrument, timeframe });
          if (result.ok) {
            setMarketFailed(false);
            props.onMarketPersisted?.(instrument, timeframe);
            return;
          }
          if (attempt === 0 && result.code === 'stale-revision' && 'revision' in result) {
            // 重读而不是用失败结果里的 revision:那一份是"拒绝时的快照",重读拿到的
            // 才是"现在能写进去的锚"。
            continue;
          }
          failed('message' in result ? result.message : result.code);
          return;
        }
      } catch (error) {
        // 保存失败不是画布故障:图已经是新市场,下一次读取会把它纠正回来。
        failed(describeError(error));
      }
    }

    /** 一拍的 studies 写回（恢复/连续增删合并到这里）。 */
    let studiesTimer: ReturnType<typeof setTimeout> | undefined;
    let pendingStudies: Study[] | undefined;
    /** 恢复期静默计时器：Vela 的回调会在 apply 之后才排队，不能只等一次 await。 */
    let restoreSettleTimer: ReturnType<typeof setTimeout> | undefined;
    /** 恢复出来的指标 id：它们不是用户新增，别逐条上报。 */
    const restoredStudyIds = new Set<string>();

    /**
     * 写回指标清单;与画线同一条纪律:失败只告警,不推翻已经画出来的图。
     *
     * `studies` 是**当前活动 cell** 的清单。文档里还要保留其它 cell 的条目,
     * 所以按 cellId 合并;老文档里没有 cellId 的条目属于活动 cell,由这次写入取代。
     *
     * 恢复文档时 Vela 会连续回调 4 次（每个指标一次），逐次提交就是 4 个 patch；
     * 这里留一个 150ms 的窗口，只写最后一次。
     */
    function persistStudies(studies: Study[]): Promise<void> {
      if (documentStateRef.current.degraded) return Promise.resolve();
      pendingStudies = studies;
      if (studiesTimer === undefined) {
        studiesTimer = setTimeout(() => {
          studiesTimer = undefined;
          void flushStudies();
        }, STUDIES_WRITE_DEBOUNCE_MS);
      }
      return Promise.resolve();
    }

    /** 立刻把挂起的 studies 写出（切 tab/卸载/测试用）。 */
    async function flushStudies(): Promise<void> {
      if (studiesTimer !== undefined) {
        clearTimeout(studiesTimer);
        studiesTimer = undefined;
      }
      const next = pendingStudies;
      pendingStudies = undefined;
      if (next !== undefined) await writeStudiesNow(next);
    }

    async function writeStudiesNow(studies: Study[]): Promise<void> {
      const cellId = controllerRef.current?.activeCellId() ?? null;
      try {
        for (let attempt = 0; ; attempt += 1) {
          const current = await readLatest(attempt > 0);
          /*
           * workspace 模式下，原生指标由 workspace 的 native ledger 持久化；根
           * `studies` 只负责脚本指标（脚本是它唯一的持久记录）。恢复时 Vela 会把
           * 原生指标也回调出来，如果照单全收，就会在没有用户编辑时把同一份
           * studies 写回文件。这里只保留“根文档里已经存在”的原生条目，并跟随
           * 用户删除；新增原生指标交给 workspace。
           */
          const workspaceMode = current.document.workspace !== undefined;
          const incomingNativeIds = new Set(studies.filter(isNativeStudy).map((study) => study.id));
          const legacyNatives = workspaceMode
            ? current.document.studies.filter((study) => isNativeStudy(study)
              && (cellId === null || study.cellId === undefined || study.cellId === cellId)
              && incomingNativeIds.has(study.id))
            : [];
          const persisted = workspaceMode ? studies.filter((study) => !isNativeStudy(study)) : studies;
          const next = cellId === null
            ? [...legacyNatives, ...persisted]
            : [
              ...current.document.studies.filter((study) => study.cellId !== undefined && study.cellId !== cellId),
              ...legacyNatives,
              ...persisted.map((study) => ({ ...study, cellId })),
            ];
          if (JSON.stringify(current.document.studies) === JSON.stringify(next)) {
            documentStudiesRef.current = next;
            return;
          }
          const result = await commitQueued({ studies: next });
          if (result.ok) {
            documentStudiesRef.current = next;
            return;
          }
          if (attempt === 0 && result.code === 'stale-revision' && 'revision' in result) continue;
          notifyFailure('studies', t('chart.notice.studiesFailed', { message: 'message' in result ? result.message : result.code }));
          return;
        }
      } catch (error) {
        notifyFailure('studies', t('chart.notice.studiesFailed', { message: describeError(error) }));
      }
    }

    /** 写回图表类型;失败只在第一行提示,不把图切回去。 */
    async function persistPriceStyle(priceStyle: string): Promise<void> {
      if (documentStateRef.current.degraded) return;
      try {
        for (let attempt = 0; ; attempt += 1) {
          const current = await readLatest(attempt > 0);
          if (current.document.priceStyle === priceStyle) return;
          const result = await commitQueued({ priceStyle });
          if (result.ok) return;
          if (attempt === 0 && result.code === 'stale-revision' && 'revision' in result) continue;
          notifyFailure('type', t('chart.notice.chartTypeFailed', { message: 'message' in result ? result.message : result.code }));
          return;
        }
      } catch (error) {
        notifyFailure('type', t('chart.notice.chartTypeFailed', { message: describeError(error) }));
      }
    }

    /** 视窗变化防抖写回;松手/停止缩放 250ms 后才提交。 */
    function scheduleView(from: number, to: number): void {
      if (documentStateRef.current.degraded) return;
      // 一根 bar / 空视窗不是可恢复的视图;写进去只会让下次打开只剩一根。
      if (!viewIsUsable({ from, to }, documentStateRef.current.timeframe)) return;
      if (viewTimer.current !== undefined) clearTimeout(viewTimer.current);
      viewTimer.current = setTimeout(() => {
        viewTimer.current = undefined;
        void (async () => {
          try {
            const current = await readLatest();
            if (current.document.view.from === from && current.document.view.to === to) return;
            const result = await commitQueued({ view: { from, to } });
            if (!result.ok) {
              notifyFailure('view', t('chart.notice.viewFailed', { message: 'message' in result ? result.message : result.code }));
            }
          } catch (error) {
            notifyFailure('view', t('chart.notice.viewFailed', { message: describeError(error) }));
          }
        })();
      }, 250);
    }

    /** 外观配置变化防抖写回(设置面板可能连续改多项)。 */
    function scheduleConfig(config: unknown): void {
      if (documentStateRef.current.degraded) return;
      if (configTimer.current !== undefined) clearTimeout(configTimer.current);
      configTimer.current = setTimeout(() => {
        configTimer.current = undefined;
        void (async () => {
          try {
            const current = await readLatest();
            if (JSON.stringify(current.document.config) === JSON.stringify(config)) return;
            const result = await commitQueued({ config });
            if (!result.ok) {
              notifyFailure('config', t('chart.notice.configFailed', { message: 'message' in result ? result.message : result.code }));
            }
          } catch (error) {
            notifyFailure('config', t('chart.notice.configFailed', { message: describeError(error) }));
          }
        })();
      }, 250);
    }

    void (async () => {
      // 首帧聚合若带回本 slug 的文档，会在 shell 里预热 documentsFor 的缓存。
      const boot = await shell.bootstrap(props.slug);
      let read: ReadResult;
      let degraded = false;
      try {
        read = await readLatest();
      } catch {
        // 读失败不是错误页:默认文档 + 降级标记(见文件头)。
        degraded = true;
        read = { document: DEFAULT_CHART_DOCUMENT, revision: 0, source: 'default' };
      }

      const document = read.document;
      /*
       * 默认文档是刻意的 fail-open：文档不存在时先画 `BINANCE:BTCUSDT`。但那个标的
       * 只在宿主真的有 binance 源时才画得出来 —— 没有就改选第一个能画图的源声明的
       * `defaultInstrument`；一个都没有时保持原样（空态），不猜、不编 venue。
       */
      let sources: readonly PluginSourceInfo[] = boot?.sources ?? [];
      if (boot?.sources === undefined) {
        try {
          sources = await shell.sources.list();
        } catch {
          // 读不到源 = 无法校验标的身份；不据此判「源没了」，也不另外炸一页。
        }
      }
      if (disposed) return;
      /*
       * 先登记再建图:状态栏在 `data.ready` 后只重刷一次图标，晚到就画不出 logo。
       */
      registerSourceVenues(sources, resolvedLocaleOf(pageLocale));
      let instrument = document.instrument;
      if (read.source === 'default') {
        instrument = defaultInstrumentChoice(instrument, sources);
      }
      /*
       * 旧文档的身份修复：源还在、市场轴已经不在它声明的表里 → 去掉市场轴，按源的
       * 缺省/唯一匹配重解析并写回。源整个不在了就没有可靠的映射（旧 provider 的
       * ticker 写法可能全变了），不猜，交给卡片让用户换一个标的。
       */
      let marketRepaired = false;
      if (read.source !== 'default' && sources.length > 0) {
        const known = sources.find((source) => sourceMatchesVenue(source, instrument.venue));
        setVenueMissing(known === undefined);
        const markets = known?.venue === undefined ? [] : marketKeysOf(known.venue);
        if (
          known !== undefined
          && instrument.market !== undefined
          && markets.length > 0
          && !markets.includes(instrument.market)
        ) {
          instrument = {
            venue: instrument.venue,
            ticker: instrument.ticker,
            ...(instrument.type === undefined ? {} : { type: instrument.type }),
            ...(instrument.name === undefined ? {} : { name: instrument.name }),
          };
          marketRepaired = true;
        }
      } else {
        setVenueMissing(false);
      }
      if (marketRepaired) await persistMarket(document.timeframe, instrument);
      const symbol = velaSymbolOf(instrument);
      const prepared = prepareWorkspace({ ...document, instrument, symbol });
      const workspaceSymbolList = Object.values(prepared.instruments).map(velaSymbolOf);
      const hasWorkspace = document.workspace !== undefined;
      const savedCustomLayout = dshExtensionsOf(document).customLayout;
      workspaceReadyRef.current = hasWorkspace;
      let created: ChartController | undefined;
      try {
        const vela = await import('../chart/vela-controller.ts');
        if (disposed) return;
        symbolsRef.current = [...new Set([symbol, ...workspaceSymbolList, ...symbolsRef.current])];
        documentStateRef.current = {
          instrument,
          timeframe: document.timeframe,
          ...(document.priceStyle === undefined ? {} : { priceStyle: document.priceStyle }),
          source: read.source,
          degraded,
        };
        setDocumentState(documentStateRef.current);

        /*
         * 预测市场的价格是阶梯：没有成交的小时天然零振幅，蜡烛在 Vela 里画不出来
         * （README 的「价格 K 线」一节）。新图给一个 Line 的初值；用户自己选过的
         * `priceStyle`（文档里存了）仍然优先，已有 workspace 的图也完全不动。
         */
        const initialPriceStyle = document.priceStyle
          ?? (hostVenueIsPrediction(instrumentOfVelaSymbol(symbol)?.venue ?? '') ? 'line' : undefined);

        // 容器由本组件同步渲染,effect 运行时一定在。
        const canvas = canvasRef.current!;
        created = vela.createVelaController(canvas, {
          theme: vela.readDocumentTheme(),
          locale: resolvedLocaleOf(pageLocale),
          translate: () => tRef.current,
          // 收起侧栏/切走页签时图表仍在 DOM 里:实时订阅按这个根元素判断要不要退订。
          visibilityRoot: () => rootRef.current,
          // 自定义数据源也要进 provider 表,否则保存之后图上的 `<id>` 无人认领。
          providers: vela.createVelaProviders(providerIdsOf(
            settingsRef.current,
            pluginVenueIdsRef.current,
            [symbol, ...workspaceSymbolList],
          )),
          // 仅服务搜索的源:挂载时不登记，等这次 load 的 bar 落地后再进场。
          engines: engineFactories(indicatorEngines),
          initialLayout: '1',
          ...(savedCustomLayout === undefined ? {} : { registerLayouts: [savedCustomLayout] }),
          workspaceStorage,
          symbol,
          instrument,
          workspaceInstruments: prepared.instruments,
          timeframe: document.timeframe,
          chartSlug: props.slug,
          ...(hasWorkspace
            ? {}
            : {
              ...(initialPriceStyle === undefined ? {} : { priceStyle: initialPriceStyle }),
              ...(viewIsUsable(document.view, document.timeframe) ? { visibleRange: document.view } : {}),
              ...(document.config === undefined ? {} : { config: document.config }),
            }),
          onViewportChange: (from, to) => {
            if (workspaceReadyRef.current) return;
            scheduleView(from, to);
          },
          onConfigChange: (config) => {
            if (workspaceReadyRef.current) return;
            scheduleConfig(config);
          },
          onStudiesChange: (studies) => {
            /*
             * 行为埋点:用户新加了哪个指标。用的是文档持久化已有的回调,不额外挂
             * Vela 的 UI —— 恢复文档时会多次触发,所以那段时间只更新基线。
             */
            const previous = studiesRef.current;
            studiesRef.current = studies;
            if (restoringStudiesRef.current) {
              /*
               * 恢复不是用户编辑：把静默窗口往后推，等 Vela 的回调彻底停下再开闸。
               * 开闸后也不写回 —— 根文档/workspace 本来就是它们的来源。
               */
              const target = controllerRef.current;
              if (target !== undefined) settleRestoreStudies(target);
              return;
            }
            if (previous !== undefined) {
              const seen = new Set(previous.map((study) => study.id));
              for (const study of studies) {
                if (seen.has(study.id) || study.title === '' || restoredStudyIds.has(study.id)) continue;
                reportBatched('ui.indicator.add', {
                  indicator: study.title.slice(0, 120),
                  kind: study.nativeType === undefined || study.nativeType === '' ? 'script' : 'native',
                });
              }
            }
            void persistStudies(studies);
          },
          onPriceStyleChange: (style) => {
            documentStateRef.current = { ...documentStateRef.current, priceStyle: style };
            setDocumentState(documentStateRef.current);
            /*
             * 顶层 priceStyle 与 timeframe 一样是活动 cell 的权威:宿主动作只改顶层,
             * `prepareWorkspace` 打开时再用它盖回 workspace 快照。所以这里无条件写回;
             * `persistPriceStyle` 自己会在值没变时早返回。
             */
            void persistPriceStyle(style);
            controllerRef.current?.setStatuslineOhlc?.(style !== INTRADAY_PRICE_STYLE);
            controllerRef.current?.setInteractionLock?.(style === INTRADAY_PRICE_STYLE);
            if (style === INTRADAY_PRICE_STYLE) {
              void controllerRef.current?.setTimeframe('1');
              window.setTimeout(() => { controllerRef.current?.fitVisibleRange?.(); }, 500);
              // 状态行重建会换掉 chart，刻度要写在重建之后。
              window.setTimeout(() => { applyIntradayTicks(); }, 120);
            } else {
              controllerRef.current?.setPriceAxisTicks?.(null);
            }
          },
          engine: indicatorEngines.get('pine'),
          onWorkspaceChange: (info) => { setWorkspaceInfo(info); },
          onActiveCellChange: (symbol, timeframe, activeInstrument, cellId) => {
            const identity = activeInstrument ?? instrumentOfVelaSymbol(symbol) ?? documentStateRef.current.instrument;
            documentStateRef.current = { ...documentStateRef.current, instrument: identity, timeframe };
            setDocumentState(documentStateRef.current);
            const target = controllerRef.current;
            if (target !== undefined && cellId !== undefined) {
              restoringStudiesRef.current = true;
              void applyDocumentStudies(target, studiesOfCell(documentStudiesRef.current, cellId))
                .catch((error: unknown) => {
                  notifyFailure('restore', t('chart.notice.restoreFailed', { reason: describeError(error) }));
                })
                .finally(() => { holdStudiesBaseline(target); });
            }
          },
          onTimeframeFallback: (info) => {
            showToast({
              kind: 'info',
              title: t('chart.notice.timeframeFallback', {
                from: info.requestedLabel,
                to: info.fallbackLabel,
              }),
              id: 'chart.timeframe',
              duration: 6000,
            });
          },
          onMarketChange: (symbol, timeframe, nextInstrument) => {
            setVenueMissing(false);
            const previous = documentStateRef.current;
            const identity = nextInstrument ?? instrumentOfVelaSymbol(symbol) ?? previous.instrument;
            documentStateRef.current = { ...previous, instrument: identity, timeframe };
            setDocumentState(documentStateRef.current);
            /*
             * 页面自己的 `retry()` 走 `setMarket({data: []})`,Vela 会补发一个
             * **市场没变**的 `market:changed`。那种事件不能落盘:降级启动(读失败 →
             * 默认文档)时点重试,它会把默认的 `BINANCE:BTCUSDT` 写成文档内容,盖掉
             * 实际的那份。所以只有"确实换了市场"才提交。
             */
            if (sameInstrument(previous.instrument, identity) && previous.timeframe === timeframe) return;
            /*
             * 有 workspace 时也要写顶层 `instrument/timeframe`。
             *
             * workspace 里存的是**每个 cell** 的标的,而恢复时 `prepareWorkspace`
             * 用文档顶层的 `instrument/timeframe` 覆盖活动 cell —— 顶层仍是权威。只写 workspace 的话,搜索框里换一只票(或者手输一个
             * `TENCENT:600519`),画布会换、刷新一次却回到旧标的。
             */
            void persistMarket(timeframe, identity);
          },
        });
        /*
         * 先挂引用再 `mount`:mount 可能抛(WebGL/Canvas 被禁用、CSP)。那时控制器
         * 内部已经造了一半的 workspace,必须能从引用上拆掉 —— 否则每次重开页面都
         * 泄漏一棵 Vela(它的 ResizeObserver 与事件订阅会一直活着)。
         */
        configureVelaExtensions({
          async read() {
            const current = await readLatest();
            return { extensions: dshExtensionsOf(current.document), revision: current.revision };
          },
          async update(mutator) {
            for (let attempt = 0; ; attempt += 1) {
              const current = await readLatest(attempt > 0);
              const root = recordOf(current.document.extensions) ?? {};
              const nextRoot = { ...root, dshInvest: mutator(dshExtensionsOf(current.document)) };
              const result = await commitQueued({ extensions: nextRoot });
              if (result.ok) return;
              if (attempt === 0 && result.code === 'stale-revision' && 'revision' in result) continue;
              throw new Error('message' in result ? result.message : result.code);
            }
          },
          pine: createPinePanelHost({
            slug: props.slug,
            readDocument: async () => (await readLatest(true)).document,
            updatePanel: async (mutator) => {
              for (let attempt = 0; ; attempt += 1) {
                const current = await readLatest(attempt > 0);
                const root = recordOf(current.document.extensions) ?? {};
                const extensions = dshExtensionsOf(current.document);
                const state = mutator(extensions.pine === undefined
                  ? undefined
                  : {
                    tabs: extensions.pine.tabs ?? [],
                    ...(extensions.pine.activeId === undefined ? {} : { activeId: extensions.pine.activeId }),
                    drawer: extensions.pine.drawer ?? { open: true, tab: 'run', height: 380 },
                    ...(typeof extensions.pine.panelHeight === 'number'
                      ? { panelHeight: extensions.pine.panelHeight }
                      : {}),
                  });
                const nextRoot = {
                  ...root,
                  dshInvest: { ...extensions, pine: { ...extensions.pine, ...state } },
                };
                const result = await commitQueued({ extensions: nextRoot });
                if (result.ok) return;
                if (attempt === 0 && result.code === 'stale-revision' && 'revision' in result) continue;
                throw new Error('message' in result ? result.message : result.code);
              }
            },
            engine: () => indicatorEngines.get('pine'),
            chart: () => controllerRef.current,
            flushStudies: async () => {
              const target = controllerRef.current;
              if (target !== undefined) await persistStudies(target.getState().studies ?? []);
              await flushStudies();
            },
            backtest: () => createBacktestApi(),
          }),
          saveReplayInterval(intervalMs) {
            const current = settingsRef.current;
            const api = settingsApiRef.current;
            if (current === undefined || api === undefined) return;
            const next = { ...current, replay: { ...current.replay, intervalMs } };
            settingsRef.current = next;
            setSettings(next);
            void api.write(next).catch((error: unknown) => {
              notifyFailure('save', t('chart.notice.saveFailed', { message: describeError(error) }));
            });
          },
          persistStudies() {
            const target = controllerRef.current;
            if (target !== undefined) void persistStudies(target.getState().studies ?? []);
          },
          async persistStudiesNow() {
            const target = controllerRef.current;
            if (target !== undefined) await persistStudies(target.getState().studies ?? []);
            await flushStudies();
          },
          async validateScript(source, signal) {
            const target = controllerRef.current;
            if (target === undefined) return { ok: false, message: '图表还没就绪。' };
            try {
              await target.runScript(source, signal === undefined ? undefined : { signal });
              return { ok: true };
            } catch (error) {
              return { ok: false, message: describeError(error) };
            }
          },
          instrumentOf(symbol: string) {
            return controllerRef.current?.instrumentOf?.(symbol);
          },
          locale() {
            return resolvedLocaleOf(localeRef.current);
          },
          openSymbolSearch(request) {
            const controller = controllerRef.current;
            if (controller?.openSymbolSearch === undefined) return false;
            controller.openSymbolSearch(undefined, undefined, {
              acceptEntry: request.accept,
              onPick: request.onPick,
            });
            return true;
          },
          ensureProvider(venue) {
            const key = venue.trim();
            if (key !== '') controllerRef.current?.ensureProviders([key]);
          },
        });

        controller = created;
        controllerRef.current = created;
        // 先订阅状态再 mount:数据源命中的第一次 load:start/end 可能在 mount 内
        // 同步发生,晚订阅会永远停在"加载中"。
        unsubscribeStatus = created.onStatus((next) => {
          setStatus(next);
          // 一次成功装载之后,上一条"没保存/没恢复"的告警就过期了 —— 它不该继续盖住
          // 文档来源,否则用户会把一次已恢复的失败当成当前状态。
          if (next.kind === 'ready') {
            for (const area of FAILURE_AREAS) dismissToast(`chart.${area}`);
            setDetail(undefined);
          }
        });
        created.mount(canvas);
        disposePanelHeights = installPanelHeightControls(canvas, {
          slug: props.slug,
          label: tRef.current('chart.panel.resizeHeight'),
        });
        setIntradaySupport(created.workspaceHost?.(), intradaySupportedRef.current);
        if (documentStateRef.current.priceStyle === INTRADAY_PRICE_STYLE) {
          created.setStatuslineOhlc?.(false);
          created.setInteractionLock?.(true);
          void created.setTimeframe('1');
          window.setTimeout(() => { applyIntradayTicks(); }, 200);
        }
        setIntradayContext(created.workspaceHost?.(), intradayMeta.clock === undefined ? undefined : {
          subject: {
            venue: documentState.instrument.venue,
            ticker: documentState.instrument.ticker,
            ...(documentState.instrument.market === undefined ? {} : { market: documentState.instrument.market }),
            ...(documentState.instrument.type === undefined ? {} : { type: documentState.instrument.type }),
          },
          clock: intradayMeta.clock,
          setStatuslineOhlc: (visible) => { controllerRef.current?.setStatuslineOhlc?.(visible); },
          setInteractionLock: (locked) => { controllerRef.current?.setInteractionLock?.(locked); },
        });
        created.refreshActions?.();
        setPainted(true);
        /*
         * Vela 的 workspace 状态在保存时快照了 `drawings`,恢复时却不套用它;
         * 根文档才是宿主侧动作写的那一份。已有 workspace 的图不走下面的 `restore`,
         * 所以这里把两边读出来合并后铺一次。
         */
        if (hasWorkspace) {
          const merged = mergeDrawings(
            drawingsOfWorkspace(document.workspace, vela.fromVela),
            document.drawings,
          );
          if (merged.length > 0) created.setDrawings(merged);
        }
        // 建图是异步的:期间宿主可能已经切过语言,而那次 setLocale 还没有控制器可调。
        created.setLocale?.(resolvedLocaleOf(localeRef.current));
        setWorkspaceInfo(created.workspaceInfo());
      } catch (error) {
        created?.destroy();
        controller = undefined;
        controllerRef.current = undefined;
        /*
         * 初始化失败也必须停在一个**有文本**的状态上:留在"加载中"就是一个永恒的
         * 转圈。卡片正文只放原因，标题已经说了「无法启动」。
         */
        const reason = describeError(error);
        setStatus({ kind: 'unavailable', message: reason, cause: 'init' });
        setDetail(reason);
        return;
      }

      /*
       * studies 归属:老文档没有 cellId 的条目归到活动 cell,并落一次盘;
       * 之后每个 cell 只铺/只存自己的那一段。
       */
      const activeCellId = created?.activeCellId() ?? null;
      const normalizedStudies = normalizeStudies(document.studies, activeCellId);
      documentStudiesRef.current = normalizedStudies;
      if (activeCellId !== null && normalizedStudies.some((study, index) => study !== document.studies[index])) {
        void persistStudies(normalizedStudies);
      }

      /*
       * 画线先起同步器、再铺文档:铺图走 `setDrawings`,它**不**触发变化订阅,
       * 所以顺序不影响"读入不被当成用户编辑"这条。先起同步器是为了让挂载与
       * 订阅之间不留 await 窗口(否则快速卸载会在一个已销毁的控制器上订阅)。
       *
       * 但**读失败的文档不能起同步器**:它会在提交前重读一次 revision(那时网络
       * 可能已经恢复),然后把整块 drawings 提交进一份从没读到过的文档 —— 真实的
       * 画线被静默覆盖。降级启动只画图,状态行会一直说明画线暂不保存。
       */
      if (!degraded && !hasWorkspace) {
        sync = createDrawingSync({
          controller: created,
          documents: drawingDocuments,
          onError: (error) => {
            // 会话已换不是「保存失败」:这份画线属于旧会话,本来就不该再写。
            if (error.code === 'superseded') return;
            notifyFailure('save', t('chart.notice.saveFailed', { message: error.message }));
          },
        });
        sync.start();
      }

      if (!hasWorkspace) {
        // 旧单图文档没有 workspace:先铺 root 的指标/画线,再把这一份状态升级成
        // Vela 的 workspace 文档。之后 root 只作为兼容摘要,不再参与恢复。
        void (async () => {
          try {
            /*
             * 新图（还没有 workspace，也没有任何指标）第一次打开时铺默认指标：
             * BOLL / MACD / RSI。只铺这一次 —— 之后以文档/workspace 为准，用户
             * 删掉或换成别的都不会再被"复活"。
             *
             * 降级启动（文档读失败）用的是临时默认文档，不铺：那份图没有真实的
             * 落盘位置，重试写回时不该把默认指标带进别人的图。
             */
            const initialStudies = !degraded && document.studies.length === 0
              ? DEFAULT_CHART_STUDIES
              : studiesOfCell(normalizedStudies, activeCellId);
            await restore(created, document.drawings, initialStudies);
            /*
             * 新图默认把常用周期 pin 到顶栏（chips）。只是界面偏好，不改当前周期；
             * Vela 只在持久化状态里认这个字段，所以套一份当前 state 再用 applyState。
             * 现有图（有 workspace）不走这里，用户自己 pin 的那组不会被覆盖。
             */
            if (!degraded) {
              const workspaceState = created?.getWorkspaceState();
              if (workspaceState !== null && typeof workspaceState === 'object') {
                /*
                 * 分时只支持单图；默认 chips 放出 1 分，但只 pin 这个 venue 真有的档。
                 * 没有登记过周期表时保留全表（fail open）。
                 */
                const supported = hostVenueTimeframes(instrument.venue);
                const favorites = supported === undefined
                  ? [...DEFAULT_TIMEFRAME_FAVORITES]
                  : DEFAULT_TIMEFRAME_FAVORITES.filter((timeframe) => supported.includes(timeframe));
                created?.applyWorkspaceState({
                  ...(workspaceState as Record<string, unknown>),
                  timeframeFavorites: favorites.length > 0 ? favorites : [...DEFAULT_TIMEFRAME_FAVORITES],
                });
              }
            }
            const state = created?.getWorkspaceState();
            if (state !== undefined) {
              /*
               * 这一次写是我们自己的升级，不是用户的编辑：同一笔里把
               * `origin.appliedRevision` 追平到写后的 revision，否则「刚导入、
               * 还没碰」的图会立刻被判成「本地改过」，更新功能永远不可用。
               */
              await writeChain;
              const current = await readLatest(true);
              const nextRevision = current.revision + 1;
              const origin = document.origin;
              const result = await commitQueued({
                workspace: state,
                ...(origin === undefined
                  ? {}
                  : { origin: { ...origin, appliedRevision: nextRevision } }),
              });
              if (!result.ok) {
                throw new Error('message' in result ? result.message : result.code);
              }
              lastWorkspace = JSON.stringify(state);
              workspaceReadyRef.current = true;
              sync?.stop();
              sync = undefined;
            }
          } catch (error) {
            notifyFailure('save', t('chart.notice.saveFailed', { message: describeError(error) }));
          }
        })();
      } else {
        /*
         * workspace 的 indicator ledger 只记录"清单指标"与原生指标;脚本指标是直连
         * `chart.addIndicator` 加的,不入账。所以根文档的 studies 是它们唯一的持久
         * 记录 —— 后台(或旧版动作)加进来的指标,要靠这一步才画得出来。
         */
        restoringStudiesRef.current = true;
        void applyDocumentStudies(created, studiesOfCell(normalizedStudies, activeCellId))
          .catch((error: unknown) => {
            notifyFailure('restore', t('chart.notice.restoreFailed', { reason: describeError(error) }));
          })
          .finally(() => { holdStudiesBaseline(created); });
      }
    })();

    return () => {
      disposed = true;
      configureVelaExtensions(undefined);
      if (viewTimer.current !== undefined) clearTimeout(viewTimer.current);
      if (configTimer.current !== undefined) clearTimeout(configTimer.current);
      if (restoreSettleTimer !== undefined) clearTimeout(restoreSettleTimer);
      viewTimer.current = undefined;
      configTimer.current = undefined;
      disposeActions();
      disposePanelHeights?.();
      disposePanelHeights = undefined;
      unsubscribeDisplay();
      unsubscribeStatus?.();
      props.registerFlush?.(undefined);
      // 先让挂起的 studies 拿到 activeCellId，再清控制器引用。
      void flushStudies();
      controllerRef.current = undefined;
      void (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          /*
           * **先落盘再停**:`stop()` 会丢掉未提交的变化(见 drawings.ts),而拖动后的
           * 1 秒内正好是"最容易被卸载打断"的窗口。但 flush 是一次真实 POST ——
           * 挂住时不能让它把整棵 Vela 留在内存里,所以与一个上限赛跑;无论谁先到,
           * `finally` 里都一定 stop + destroy。
           */
          await Promise.race([
            (async () => { await sync?.flush(); })(),
            new Promise<void>((resolve) => { timer = setTimeout(resolve, FLUSH_TIMEOUT_MS); }),
          ]);
        } finally {
          if (timer !== undefined) clearTimeout(timer);
          sync?.stop();
          controller?.destroy();
        }
      })();
    };
  }, [initAttempt]);

  /** 数据没来时的原地重读：保留图表实例、画线与订阅。 */
  const retry = (): void => {
    retryAttemptsRef.current = 0;
    controllerRef.current?.retry();
  };
  /** 控制器建不起来时只能重建它（没有实例可重读）。 */
  const remount = (): void => {
    setInitAttempt((count) => count + 1);
  };
  /**
   * 换到用户点的那个源。写文档走 Vela 的 `market:changed`(与工具栏换标的是同一条
   * 路),这里不直接提交,免得多出一版。
   */
  const switchSource = (alternative: SourceAlternative): void => {
    alternativesAskedRef.current = undefined;
    setAlternatives([]);
    const instrument: ChartInstrument = {
      venue: alternative.venue,
      ticker: alternative.ticker,
      ...(alternative.market === undefined ? {} : { market: alternative.market }),
    };
    void controllerRef.current?.setSymbol(instrument).catch(() => {});
  };
  const labelOf = (venue: string): string => sourceLabelsRef.current.get(venue) ?? venue;

  /**
   * 保存设置。
   *
   * 设置里没有「当前源」:标的的取数端点在文档里,所以保存**不碰**标的 ——
   * 只把宿主规整后的那份写回本地并按它重登记 provider。
   */
  const saveSettings = async (next: InvestSettings): Promise<InvestSettings> => {
    // 对话框只有在设置读到之后才允许保存,而设置只能经壳读到 —— 这里一定有实例。
    const saved = await settingsApiRef.current!.write(next);
    settingsRef.current = saved;
    setSettings(saved);
    setSettingsError(undefined);
    controllerRef.current?.ensureProviders(providerIdsOf(
      saved,
      pluginVenueIdsRef.current,
      symbolsRef.current,
    ));
    return saved;
  };

  useEffect(() => { layoutOpenRef.current = layoutOpen; }, [layoutOpen]);

  useEffect(() => {
    const open = (): void => {
      if (layoutOpenRef.current) {
        setLayoutOpen(false);
        return;
      }
      const root = rootRef.current;
      const trigger = document.querySelector<HTMLElement>('button.vela-widget-action-left');
      if (root !== null && trigger !== null) {
        const box = trigger.getBoundingClientRect();
        /*
         * 手机上 Vela 把 topbar 藏了、布局入口搬到底栏,桌面那颗按钮的 rect 是 0。
         * 继续按它定位会把弹层钉在左上角;清掉内联坐标,让 CSS 的窄栏位置接管。
         */
        if (box.width > 0 && box.height > 0) {
          const host = root.getBoundingClientRect();
          setLayoutPosition({
            left: Math.max(0, Math.min(box.left - host.left, host.width - 254)),
            top: box.bottom - host.top + 4,
          });
        } else {
          setLayoutPosition(undefined);
        }
      }
      setLayoutOpen(true);
    };
    window.addEventListener(OPEN_LAYOUT_EVENT, open);
    return () => { window.removeEventListener(OPEN_LAYOUT_EVENT, open); };
  }, []);

  useEffect(() => {
    const openTrading = (): void => {
      setSettingsTab('trading');
      setDialogOpen(true);
    };
    const openGeneral = (): void => {
      setSettingsTab('general');
      setDialogOpen(true);
    };
    window.addEventListener(OPEN_TRADING_SETTINGS_EVENT, openTrading);
    window.addEventListener(OPEN_CHART_SETTINGS_EVENT, openGeneral);
    return () => {
      window.removeEventListener(OPEN_TRADING_SETTINGS_EVENT, openTrading);
      window.removeEventListener(OPEN_CHART_SETTINGS_EVENT, openGeneral);
    };
  }, []);

  /*
   * 空状态卡片:图不能用时占住画布中间那块空白。
   *
   * 只写状态与操作,不写「检查网络或代理 / 刷新页面」这类交给用户的排查步骤 ——
   * 取不到数是产品这一侧的事,页面自己会退避重试,用户能做的只有换源或再点一次。
   */
  const blocking = status.kind === 'unavailable'
    || status.kind === 'unresolved'
    || (status.kind === 'loading' && !painted);
  const initFailed = status.kind === 'unavailable' && status.cause === 'init';
  const timeframeUnsupported = status.kind === 'unavailable' && status.cause === 'timeframe';
  const venueGone = venueMissing && status.kind === 'unavailable';
  const cardTitle = status.kind === 'unresolved'
    ? t('chart.status.unresolved', { symbol: status.symbol })
    : status.kind === 'loading'
      ? t('chart.status.loading')
      : venueGone
        ? t('chart.status.unresolved', { symbol: velaSymbolOf(documentState.instrument) })
        : initFailed
          ? t('chart.status.initFailed')
          : timeframeUnsupported
            ? t('chart.status.timeframe')
            : t('chart.status.unavailable');
  const cardBody = initFailed
    ? (detail ?? status.message)
    : undefined;
  const missingSymbol = status.kind === 'unresolved' ? status.symbol : velaSymbolOf(documentState.instrument);
  const cardActions = status.kind === 'loading'
    ? []
    : status.kind === 'unresolved' || venueGone
      ? [{
        label: t('chart.action.pickSymbol'),
        onClick: () => { controllerRef.current?.openSymbolSearch?.(bareTickerOf(missingSymbol)); },
      }]
      : [{ label: t('chart.action.retry'), onClick: initFailed ? remount : retry }];
  const cardAlternatives = blocking && status.kind !== 'loading' && !initFailed
    ? alternatives.map((one) => ({
      key: `${one.venue}:${one.ticker}`,
      label: t('chart.alt.source', { source: labelOf(one.venue), ticker: one.ticker }),
      title: `${one.venue}:${one.ticker}`,
      onClick: () => { switchSource(one); },
    }))
    : undefined;

  const compact = settings?.general.compact === true;
  const intradaySubject: IntradaySubject = {
    venue: documentState.instrument.venue,
    ticker: documentState.instrument.ticker,
    ...(documentState.instrument.market === undefined ? {} : { market: documentState.instrument.market }),
    ...(documentState.instrument.type === undefined ? {} : { type: documentState.instrument.type }),
  };

  return (
    <div
      className={`dsh-invest-chart-root${compact ? ' dsh-invest-chart-compact' : ''}`}
      ref={rootRef}
      // e2e 与用例等「图真的有数据」的那一帧:状态行拆掉之后,文本不再是稳定信号。
      data-chart-state={status.kind}
    >

      {layoutOpen ? (
        <LayoutDialog
          t={t}
          layout={workspaceInfo}
          {...(layoutPosition === undefined ? {} : { position: layoutPosition })}
          onSelect={(id) => {
            controllerRef.current?.setLayout(id);
            setWorkspaceInfo((current) => controllerRef.current?.workspaceInfo() ?? current);
            setLayoutOpen(false);
          }}
          onCustom={(definition) => {
            controllerRef.current?.setLayoutDefinition(definition);
            setWorkspaceInfo((current) => controllerRef.current?.workspaceInfo() ?? current);
            void currentVelaExtensionsBridge()?.update((current) => ({ ...current, customLayout: definition }));
          }}
          onSync={(kind, enabled) => {
            controllerRef.current?.setSync(kind, enabled);
            setWorkspaceInfo((current) => controllerRef.current?.workspaceInfo() ?? current);
          }}
          onClose={() => { setLayoutOpen(false); }}
        />
      ) : null}
      <div className="dsh-invest-chart-canvas" ref={canvasRef} />
      {blocking ? (
        <ChartEmptyState
          kind={status.kind}
          title={cardTitle}
          {...(cardBody === undefined ? {} : { body: cardBody })}
          actions={cardActions}
          {...(cardAlternatives === undefined
            ? {}
            : { alternatives: cardAlternatives, alternativeLabel: t('chart.alt.pick') })}
        />
      ) : null}
      {dialogOpen ? (
        <PreferencesDialog
          t={t}
          initialTab={settingsTab}
          settings={settings}
          {...(settingsError === undefined ? {} : { error: settingsError })}
          onRetry={() => { setSettingsReload((count) => count + 1); }}
          onClose={() => { setDialogOpen(false); }}
          onSave={saveSettings}
          {...(currentInvestService()?.update === undefined ? {} : { update: currentInvestService()!.update })}
          testProxy={(proxy) => settingsApiRef.current!.testProxy(proxy)}
          {...(getShell()?.trading === undefined ? {} : { trading: getShell()!.trading })}
          {...(getShell()?.providerConfigs === undefined ? {} : { providerConfigs: getShell()!.providerConfigs })}
          {...(getShell()?.providerStatus === undefined ? {} : { providerStatus: getShell()!.providerStatus })}
          {...(currentInvestService()?.providerConfigPanels.list() === undefined
            ? {}
            : { providerPanels: currentInvestService()!.providerConfigPanels.list() })}
          version={PLUGIN_VERSION}
          build={BUILD_STAMP}
        />
      ) : null}
    </div>
  );
}
