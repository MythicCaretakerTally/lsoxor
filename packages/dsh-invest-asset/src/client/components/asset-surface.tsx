// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 资产页的展示面:页头、切片、hero、告警与组合账目。
 *
 * 数据态约定沿用仓库约定:这是**展示面** —— 还没读到数据也把 hero 画出来,数字位画
 * `—`,并给一句可断言的状态文本;读失败给可重试的横幅,重试点跟着失败点走。
 *
 * 组合来自 `ctx.invest.portfolios`（首帧 + 成交/账户写入），现价来自
 * `ctx.invest.quotes`；本组件只把标记价合进核心给的切片，再挑选、汇总与格式化。
 *
 * @module dsh-invest-asset/client/components/asset-surface
 */

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Play, RefreshCw, Wallet } from 'lucide-react';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { LiveSessionApi, LiveSessionOwner, LiveSessionTakeoverReason } from '../live-session-api.ts';
import type { AssetInstrumentTarget } from '../types.ts';
import type { Translate } from '../i18n.ts';
import type {
  AssetError,
  AssetFailure,
  AssetPortfolio,
  InvestPortfoliosApi,
  InvestQuotesApi,
} from '../types.ts';
import { formatClock, formatDateTime, sameLocalDay } from '../format.ts';
import {
  compositionOf,
  concentrationOf,
  preferredSliceOf,
  quoteRowsOf,
  reconciliationRowsOf,
  sliceViews,
  totalsOf,
  viewsWithMarks,
  type AssetSlice,
  type PositionSide,
  type PositionSort,
} from '../model.ts';
import { useAssetKit, type LocaleSource } from '../viewkit.ts';
import { readPortfolioCache, writePortfolioCache } from '../portfolio-cache.ts';
import { useAssetSettings, type AssetSettingsStore } from '../settings.ts';
import { observePanelVisibility } from '../visibility.ts';
import { AssetBook } from './book.tsx';
import { AssetHero } from './hero.tsx';
import { LiveErrorDialog } from './live-error-dialog.tsx';
import { EmptyBlock } from './shared.tsx';
import { ErrorBanner, FailureList, Reconciliation, RECON_TTL_MS } from './warnings.tsx';

/**
 * 「打开实盘」失败的界面文案。
 *
 * 服务端的 `message` 是中文兜底（同时给日志/CLI 用）；结构化字段才是界面原料：
 * 锁在谁手里、为什么没接管成。认不出码时才原样显示服务端那句。
 * @param t - 当前语言的翻译函数。
 * @param result - `open` 的失败结果。
 * @returns 弹窗正文。
 */
function liveFailureText(t: Translate, result: {
  readonly code: string;
  readonly message: string;
  readonly owner?: LiveSessionOwner;
  readonly reason?: LiveSessionTakeoverReason;
  readonly detail?: string;
}): string {
  const owner = result.owner;
  switch (result.code) {
    case 'no-live-accounts':
      return t('asset.live.noAccounts');
    case 'live-account-busy':
      return t('asset.live.busy');
    case 'live-session-terminal':
      return t('asset.live.terminal');
    case 'live-session-locked':
      if (owner === undefined) return result.message;
      return owner.local
        ? t('asset.live.lockedLocal', { pid: owner.pid })
        : t('asset.live.lockedRemote', { host: owner.host, pid: owner.pid });
    case 'live-session-takeover-unavailable':
      switch (result.reason) {
        case 'no-owner':
          return t('asset.live.takeoverNoOwner');
        case 'no-endpoint':
          return owner === undefined
            ? t('asset.live.takeoverNoOwner')
            : t('asset.live.takeoverNoEndpoint', { pid: owner.pid });
        case 'remote':
          return owner === undefined
            ? t('asset.live.takeoverNoOwner')
            : t('asset.live.takeoverRemote', { host: owner.host, pid: owner.pid });
        case 'release-failed':
          return owner === undefined
            ? t('asset.live.takeoverNoOwner')
            : t('asset.live.takeoverReleaseFailed', { pid: owner.pid });
        case 'link-failed':
          return t('asset.live.takeoverLinkFailed', { detail: result.detail ?? result.message });
        default:
          return result.message;
      }
    default:
      return result.message;
  }
}

/** 展示面 props。 */
export interface AssetSurfaceProps {
  readonly localeSource: LocaleSource;
  readonly settings: AssetSettingsStore;
  /** 窗口声明的最小化状态；页面还会自己观察根元素是否可见。 */
  readonly visible: boolean;
  /** 组合订阅面；缺席时显示订阅不可用。 */
  readonly portfolios?: InvestPortfoliosApi;
  /** 现价订阅面；缺席时用宿主快照里的标记价。 */
  readonly quotes?: InvestQuotesApi;
  /** 页面所在工作区的绝对路径；缺省按当前会话解析。 */
  readonly workspace?: string;
  readonly onNotify?: (message: string) => void;
  /** 点持仓标的名打开核心详情;旧核心没有详情面时不传。 */
  readonly onOpenInstrument?: (target: AssetInstrumentTarget) => void;
  /** 空态里的「让引导跑一个 paper 账户」。 */
  readonly onRestartGuide?: () => void;
  /** 实盘会话面；缺席时不画实盘按钮。 */
  readonly liveSession?: LiveSessionApi;
  /** 当前 agent session；打开实盘时写进 header.agents。 */
  readonly sessionId?: string;
  /** 打开实盘执行会话整页。 */
  readonly onOpenExecutorSession?: () => void;
  /** 打开偏好对话框的交易账户页；旧核心没有偏好请求面时不传。 */
  readonly onConnectAccount?: () => void;
}

/** 一次成功读取的数据。 */
interface SurfaceData {
  readonly portfolios: readonly AssetPortfolio[];
  readonly failures: readonly AssetFailure[];
}

/** 读取失败。 */
type SurfaceError = AssetError;

/** 展示面的读取状态。 */
interface SurfaceState {
  readonly status: 'loading' | 'ready' | 'unavailable';
  readonly data?: SurfaceData;
  readonly error?: SurfaceError;
  /** 手动刷新已发出、还没等到下一帧。 */
  readonly refreshing: boolean;
  readonly updatedAt: number;
  /**
   * 这一帧从哪来。
   *
   * `cache` 只负责「先画」，它不能替用户决定默认切片：缓存里可能只有另一侧，
   * 真实第一帧到了就该纠正一次。没有数据时缺席。
   */
  readonly origin?: 'cache' | 'live';
}

/** 没有数据时的稳定空数组:effect 依赖它,不能每次渲染都给新身份。 */
const NO_VIEWS: readonly AssetPortfolio[] = [];

/** 同上,给 failures 用。 */
const NO_FAILURES: readonly AssetFailure[] = [];

/** 一帧数据等多久还没落定就当成可重试的失败（冷启动实测 1–3s）。 */
const SETTLE_TIMEOUT_MS = 12_000;

/** 一次读取的初始状态。 */
function initialState(): SurfaceState {
  return { status: 'loading', refreshing: true, updatedAt: 0 };
}

/**
 * 挂载时的起点:有上次成功的一帧就先画它,读还在路上。
 *
 * 交易所慢的时候,空页比旧数据更糟 —— 旧数据的时刻会如实画在页头。
 * @param workspace - 当前工作区。
 * @returns 展示状态。
 */
function initialStateFor(workspace: string | undefined): SurfaceState {
  const cached = readPortfolioCache(workspace);
  if (cached === undefined) return initialState();
  return {
    status: 'ready',
    data: { portfolios: cached.portfolios, failures: cached.failures },
    refreshing: true,
    updatedAt: cached.updatedAt,
    origin: 'cache',
  };
}

/** 没有报价时的稳定空表。 */
const NO_MARKS: ReadonlyMap<string, number> = new Map();

/** 报价帧的节流下限（秒）。 */
const MARKS_REFRESH_SEC = 1;

/** 两份标记价是否一致。 */
function sameMarks(left: ReadonlyMap<string, number>, right: ReadonlyMap<string, number>): boolean {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) {
    if (right.get(key) !== value) return false;
  }
  return true;
}

/** 一条报价帧里的标记价。 */
interface MarksState {
  readonly marks: ReadonlyMap<string, number>;
  readonly asOf: number;
  /** 报价订阅被宿主判死 / 拒绝：现价停了，界面要说出来。 */
  readonly degraded: boolean;
}

/**
 * 订阅持仓标的的现价。
 *
 * 行集合只在组合结构变化时变；报价由 `quotes` 推送，不走定时器。页面不可见时
 * 退订，恢复时重新订阅。
 *
 * 只订**当前切片**：另一侧不画，何必每秒替它查价。切页签会换一条订阅身份，
 * 宿主会立刻读一次，代价是一次重读。
 * @param api - 报价订阅面。
 * @param views - 当前切片的组合。
 * @param visible - 页面是否可见。
 * @returns 标记价、最近一帧的时刻与降级标记。
 */
function usePortfolioMarks(
  api: InvestQuotesApi | undefined,
  views: readonly AssetPortfolio[],
  visible: boolean,
): MarksState {
  const rows = useMemo(() => quoteRowsOf(views), [views]);
  const signature = useMemo(() => rows.map((row) => instrumentRefKey(row)).sort().join('\u0000'), [rows]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const [state, setState] = useState<MarksState>({ marks: NO_MARKS, asOf: 0, degraded: false });

  useEffect(() => {
    if (!visible || api === undefined || signature === '') return undefined;
    const degrade = (): void => {
      setState((prev) => (prev.degraded ? prev : { ...prev, degraded: true }));
    };
    const take = (quotes: readonly { readonly key: string; readonly price: number }[]): void => {
      const next = new Map<string, number>();
      for (const quote of quotes) {
        if (quote.price > 0) next.set(quote.key, quote.price);
      }
      setState((prev) => {
        const same = sameMarks(prev.marks, next);
        if (same && !prev.degraded) return prev;
        return {
          marks: same ? prev.marks : next,
          asOf: same ? prev.asOf : Date.now(),
          degraded: false,
        };
      });
    };
    const onStatus = (status: 'live' | 'retrying' | 'down'): void => {
      if (status === 'down') degrade();
    };
    let stop: (() => void) | undefined;
    const subscribeRows = api.subscribeRows;
    if (subscribeRows !== undefined) {
      stop = subscribeRows.call(api, {
        rows: rowsRef.current,
        fields: ['price'],
        refreshSec: MARKS_REFRESH_SEC,
      }, { onQuotes: take, onStatus, onError: degrade });
    }
    return () => { stop?.(); };
  }, [api, signature, visible]);

  return state;
}

/**
 * 订阅组合视图。
 *
 * 一条订阅覆盖整个挂载期：首帧由宿主立刻给（一次 `portfolioViews()`），之后按
 * 成交/账户写入推送。页面不可见时退订，恢复时重新订阅拿最新一帧。
 *
 * 两条订阅都要有「最多等多久」：宿主的组合流对连续失败做了去重，一次刷新失败
 * 可能什么事件都不发，只靠事件复位 `refreshing` 会让刷新按钮永远转下去。
 * @param api - 组合订阅面。
 * @param workspace - 工作区。
 * @param visible - 页面是否可见。
 * @param unavailableText - 没有订阅能力时的那句话。
 * @param timeoutText - 等不到帧时的那句话。
 * @param notify - 手动刷新成功后的通知。
 * @returns 状态与刷新入口。
 */
function usePortfolios(
  api: InvestPortfoliosApi | undefined,
  workspace: string | undefined,
  visible: boolean,
  unavailableText: { readonly current: string },
  timeoutText: { readonly current: string },
  notify: () => void,
): { state: SurfaceState; refresh: () => void } {
  const [state, setState] = useState<SurfaceState>(() => initialStateFor(workspace));
  const [attempt, setAttempt] = useState(0);
  const subRef = useRef<{ stop(): void; refresh(): void } | undefined>(undefined);
  const downRef = useRef(false);
  const scopeRef = useRef(workspace);
  const notifyNext = useRef(false);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearTimer = (): void => {
    if (timerRef.current === undefined) return;
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
  };

  const fail = (code: string, message: string, retryable: boolean): void => {
    clearTimer();
    setState((prev) => ({
      status: prev.data === undefined ? 'unavailable' : 'ready',
      ...(prev.data === undefined ? {} : { data: prev.data }),
      ...(prev.origin === undefined ? {} : { origin: prev.origin }),
      error: { ok: false, code, message, retryable },
      refreshing: false,
      updatedAt: prev.updatedAt,
    }));
  };

  /** 一次订阅 / 一次刷新最多等这么久；到点落成可重试的失败。 */
  const armTimer = (message: string, code: string): void => {
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined;
      fail(code, message, true);
    }, SETTLE_TIMEOUT_MS);
  };

  useEffect(() => {
    if (!visible) return;
    // 工作区变了就是另一份数据:先清空,避免把上一个工作区的资产画成当前的。
    const scopeChanged = scopeRef.current !== workspace;
    scopeRef.current = workspace;
    setState((prev) => (scopeChanged
      ? initialStateFor(workspace)
      : { ...prev, status: prev.data === undefined ? 'loading' : prev.status, refreshing: true, error: undefined }));
    const sub = api?.subscribe({
      ...(workspace === undefined ? {} : { workspace }),
    }, {
      onPortfolios(frame, meta) {
        downRef.current = false;
        clearTimer();
        const updatedAt = meta.asOf ?? Date.now();
        setState({
          status: 'ready',
          data: { portfolios: frame.portfolios, failures: frame.failures },
          refreshing: false,
          updatedAt,
          origin: 'live',
        });
        writePortfolioCache(workspace, {
          portfolios: frame.portfolios,
          failures: frame.failures,
          updatedAt,
        });
        if (notifyNext.current) {
          notifyNext.current = false;
          notifyRef.current();
        }
      },
      onStatus(status) {
        /*
         * ack 会把订阅推到 live，但首帧未必同时到；只有帧或明确的 down 才结算看门狗。
         * 否则 ack 之后帧丢了，页面会永远停在「正在读取」——连重试入口都没有。
         */
        if (status !== 'down') return;
        downRef.current = true;
        clearTimer();
        setState((prev) => ({
          status: prev.data === undefined ? 'unavailable' : 'ready',
          ...(prev.data === undefined ? {} : { data: prev.data }),
          ...(prev.origin === undefined ? {} : { origin: prev.origin }),
          error: prev.error ?? { ok: false, code: 'down', message: unavailableText.current, retryable: true },
          refreshing: false,
          updatedAt: prev.updatedAt,
        }));
      },
      onError(code, message) {
        fail(code, message, true);
      },
    });
    if (sub === undefined) {
      fail('unavailable', unavailableText.current, false);
      return;
    }
    subRef.current = sub;
    armTimer(timeoutText.current, 'timeout');
    return () => {
      clearTimer();
      sub.stop();
      if (subRef.current === sub) subRef.current = undefined;
    };
  }, [api, workspace, visible, attempt, unavailableText, timeoutText]);

  const refresh = (): void => {
    const sub = subRef.current;
    if (sub === undefined || downRef.current) {
      // 没订上或订阅已终结：重试是重新订阅，不是重发 refresh。
      downRef.current = false;
      setAttempt((value) => value + 1);
      return;
    }
    notifyNext.current = true;
    setState((prev) => ({ ...prev, refreshing: true }));
    armTimer(timeoutText.current, 'timeout');
    sub.refresh();
  };
  return { state, refresh };
}

/**
 * 资产页。
 * @param props - 见 {@link AssetSurfaceProps}。
 * @returns 页面。
 */
export function AssetSurface(props: AssetSurfaceProps): ReactElement {
  const { localeSource, settings, visible, onNotify, onOpenInstrument } = props;
  const { t, locale } = useAssetKit(localeSource);
  const prefs = useAssetSettings(settings);
  const rootRef = useRef<HTMLDivElement | null>(null);
  /*
   * `visible` 只说明窗口有没有最小化；tab 切走、面板收起时两个挂载点都传 true。
   * 根元素在不在视口里才是可靠信号 —— 不可见就退订，宿主那边也跟着停轮询。
   */
  const [panelVisible, setPanelVisible] = useState(true);
  useEffect(() => {
    const visibility = observePanelVisibility(() => rootRef.current);
    setPanelVisible(visibility.isVisible());
    const off = visibility.subscribe(setPanelVisible);
    return () => {
      off();
      visibility.dispose();
    };
  }, []);
  const pageVisible = visible && panelVisible;

  const tRef = useRef(t);
  tRef.current = t;
  const notify = (): void => {
    try {
      onNotify?.(tRef.current('asset.notify.refreshed'));
    } catch {
      /* 通知是可选面 */
    }
  };
  const unavailableText = useRef(t('asset.subscriptionUnavailable'));
  unavailableText.current = t('asset.subscriptionUnavailable');
  const timeoutText = useRef(t('asset.timeout'));
  timeoutText.current = t('asset.timeout');
  const { state, refresh } = usePortfolios(
    props.portfolios,
    props.workspace,
    pageVisible,
    unavailableText,
    timeoutText,
    notify,
  );

  const baseId = useId().replace(/:/g, '');
  /*
   * `errorFrom` 区分「读状态失败」与「打开失败」：前者下一次读到状态就该收掉，
   * 后者是用户刚做的那一下的结果，不能被紧随其后的状态刷新悄悄抹掉 —— 那会让
   * 「点了没反应」看起来像没点过。
   */
  const [live, setLive] = useState<{
    running: boolean;
    busy: boolean;
    error?: string;
    errorFrom?: 'read' | 'open';
    /** 这次失败是「锁在另一个 DSH 实例手里」。 */
    locked?: boolean;
    /** 持锁实例就在本机：可以强制接管。 */
    forceable?: boolean;
  }>({
    running: false,
    busy: false,
  });
  const [liveAttempt, setLiveAttempt] = useState(0);
  const [slice, setSlice] = useState<AssetSlice>('account');
  const [autoSlice, setAutoSlice] = useState<AssetSlice | undefined>(undefined);
  /*
   * `undefined` = 还没选过，落到第一个组合；`null` = 用户把这一侧全收起了。
   * 两者不能合并：同一次挂载里，收起到 0 个之后不该被下一帧数据重新撑开。
   */
  const [expanded, setExpanded] = useState<Record<AssetSlice, string | null | undefined>>({
    account: undefined,
    strategy: undefined,
  });
  // 排序/筛选是**整页**的镜头:切组合、切切片都保持,用户不用重选一次。
  const [positionSort, setPositionSort] = useState<PositionSort>('exposure');
  const [sideFilter, setSideFilter] = useState<PositionSide>('all');
  // 对账是警告:用户关掉或倒计时到点就不再画,同一次挂载里不因为推送再冒出来。
  const [reconHidden, setReconHidden] = useState(false);
  const reconExpiresAt = useRef<number | undefined>(undefined);
  const sliceTouched = useRef(false);
  const sliceSettled = useRef(false);
  const settledScope = useRef(props.workspace);

  const rawViews = state.data?.portfolios ?? NO_VIEWS;
  // 现价只订当前切片那几行:另一侧不画,没必要每秒替它查价。
  const markRows = useMemo(() => sliceViews(rawViews, slice), [rawViews, slice]);
  const marks = usePortfolioMarks(props.quotes, markRows, pageVisible);
  const views = useMemo(() => viewsWithMarks(rawViews, marks.marks), [rawViews, marks.marks]);
  const updatedAt = Math.max(state.updatedAt, marks.asOf);
  const loaded = state.data !== undefined;
  const current = useMemo(() => sliceViews(views, slice), [views, slice]);
  const totals = useMemo(() => totalsOf(views, slice), [views, slice]);
  const composition = useMemo(() => compositionOf(current), [current]);
  const concentration = useMemo(
    () => concentrationOf(current, slice === 'account' ? totals.equity : totals.gross),
    [current, slice, totals.equity, totals.gross],
  );
  const reconRows = useMemo(
    () => (prefs.showReconciliation ? reconciliationRowsOf(views) : []),
    [prefs.showReconciliation, views],
  );
  const hasRecon = reconRows.length > 0;
  const failures = state.data?.failures ?? NO_FAILURES;
  const chosen = expanded[slice];
  const expandedId = chosen === undefined
    ? current[0]?.id
    : chosen === null
      ? undefined
      : current.find((view) => view.id === chosen)?.id ?? current[0]?.id;

  /*
   * 倒计时是**后台**的:窗口最小化、页面不可见都不暂停,到点就消失;
   * 主动关闭与到点走同一条路。
   */
  if (!hasRecon || reconHidden) {
    reconExpiresAt.current = undefined;
  } else if (reconExpiresAt.current === undefined) {
    reconExpiresAt.current = Date.now() + RECON_TTL_MS;
  }
  const reconDeadline = reconExpiresAt.current;

  /*
   * 打开时落在有数据的切片:账户切片只收非 paper 账户,而多数用户的数据在策略侧。
   * 只决定**一次**——之后哪怕另一侧长出数据,也不在用户看的时候把页面挪走。
   *
   * 例外是缓存:它只负责先画,里面可能只有另一侧。真实第一帧到达后,如果当前这一侧
   * 是空的、另一侧有数据,再纠正一次；换了工作区也重新决定。
   */
  useEffect(() => {
    if (settledScope.current !== props.workspace) {
      settledScope.current = props.workspace;
      sliceSettled.current = false;
      // 这一轮还带着上一个工作区的视图:等新数据落定再决定。
      return;
    }
    if (!loaded) {
      sliceSettled.current = false;
      return;
    }
    if (!sliceSettled.current) {
      sliceSettled.current = true;
      if (sliceTouched.current) return;
      const preferred = preferredSliceOf(views, prefs.defaultSlice);
      setSlice(preferred);
      setAutoSlice(preferred === prefs.defaultSlice ? undefined : preferred);
      return;
    }
    if (state.origin !== 'live' || sliceTouched.current || current.length > 0) return;
    const preferred = preferredSliceOf(views, prefs.defaultSlice);
    if (preferred === slice) return;
    setSlice(preferred);
    setAutoSlice(preferred === prefs.defaultSlice ? undefined : preferred);
  }, [loaded, views, prefs.defaultSlice, props.workspace, state.origin, current.length, slice]);

  // 偏好那一侧后来有了数据:页面按设计不挪走，但「已经切到策略」这句话该收回了。
  const preferredHasData = views.some((view) => view.scope.kind === prefs.defaultSlice);
  useEffect(() => {
    if (autoSlice === undefined || !preferredHasData) return;
    setAutoSlice(undefined);
  }, [autoSlice, preferredHasData]);

  useEffect(() => {
    const api = props.liveSession;
    if (!pageVisible || api === undefined) return;
    let cancelled = false;
    void api.read().then((state) => {
      if (cancelled) return;
      if ('error' in state) {
        setLive((prev) => ({ ...prev, error: tRef.current('asset.live.readFailed'), errorFrom: 'read' }));
        return;
      }
      setLive((prev) => prev.errorFrom === 'open'
        ? { ...prev, running: state.running }
        : { ...prev, running: state.running, error: undefined, errorFrom: undefined });
    });
    return () => { cancelled = true; };
  }, [props.liveSession, pageVisible, liveAttempt]);

  const openLive = (force = false): void => {
    const api = props.liveSession;
    if (api === undefined) return;
    setLive((prev) => ({
      ...prev,
      busy: true,
      error: undefined,
      errorFrom: undefined,
      locked: undefined,
      forceable: undefined,
    }));
    void api.open(props.sessionId, { force }).then((result) => {
      if (result.ok) {
        setLive({ running: true, busy: false });
        props.onOpenExecutorSession?.();
        return;
      }
      const message = liveFailureText(tRef.current, result);
      setLive({
        running: false,
        busy: false,
        error: message,
        errorFrom: 'open',
        ...(result.code === 'live-session-locked' ? { locked: true } : {}),
        // 只有锁在**本机**的另一个实例手里时才能强制接管；远端实例请求不到。
        ...(result.code === 'live-session-locked' && result.owner?.local === true ? { forceable: true } : {}),
      });
      if (result.retryable) setLiveAttempt((value) => value + 1);
    });
  };

  const closeLiveError = useCallback((): void => {
    setLive((prev) => ({ ...prev, error: undefined, errorFrom: undefined, locked: undefined, forceable: undefined }));
  }, []);

  const chooseSlice = (next: AssetSlice): void => {
    sliceTouched.current = true;
    setAutoSlice(undefined);
    setSlice(next);
  };

  // 稳定下来，账页的 memo 才有机会在「只换了个状态行」的渲染里跳过整本账。
  const toggleExpanded = useCallback((id: string): void => {
    setExpanded((old) => ({ ...old, [slice]: expandedId === id ? null : id }));
  }, [expandedId, slice]);

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, id: AssetSlice): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next: AssetSlice = event.key === 'Home'
      ? 'account'
      : event.key === 'End'
        ? 'strategy'
        : id === 'account' ? 'strategy' : 'account';
    chooseSlice(next);
    document.getElementById(`${baseId}-tab-${next}`)?.focus();
  };

  const tab = (id: AssetSlice): ReactElement => {
    const selected = slice === id;
    const count = loaded ? sliceViews(views, id).length : undefined;
    return (
      <button
        type="button"
        role="tab"
        id={`${baseId}-tab-${id}`}
        aria-selected={selected}
        aria-controls={`${baseId}-panel`}
        tabIndex={selected ? 0 : -1}
        className="dsh-invest-asset-tab"
        onClick={() => { chooseSlice(id); }}
        onKeyDown={(event) => { onTabKeyDown(event, id); }}
      >
        {t(id === 'account' ? 'asset.slice.account' : 'asset.slice.strategy')}
        {count === undefined ? null : <span className="dsh-invest-asset-tab-count">{count}</span>}
      </button>
    );
  };

  /*
   * 刷新中不换文案,否则状态行每隔几秒消失一次、下面的内容跟着跳。
   * 刷新中的反馈是旋转的图标与禁用态。失败时也不再挂着「正在读取」——横幅已经说了。
   */
  const error = state.error;
  const status = loaded || error !== undefined ? undefined : t('asset.loading');

  const emptyAction = (label: string, run: () => void): ReactElement => (
    <button type="button" className="dsh-invest-asset-empty-action" onClick={run}>{label}</button>
  );

  let body: ReactNode;
  if (!loaded) {
    body = (
      <AssetHero
        slice={slice}
        loaded={false}
        totals={totals}
        composition={composition}
        t={t}
      />
    );
  } else if (views.length === 0) {
    body = (
      <EmptyBlock
        title={t('asset.empty')}
        hint={t('asset.emptyHint')}
        action={props.onRestartGuide === undefined
          ? undefined
          : emptyAction(t('asset.emptyAction'), props.onRestartGuide)}
      />
    );
  } else if (current.length === 0) {
    const target: AssetSlice = slice === 'account' ? 'strategy' : 'account';
    body = (
      <EmptyBlock
        title={t(slice === 'account' ? 'asset.empty.accounts.title' : 'asset.empty.strategies.title')}
        hint={t(slice === 'account' ? 'asset.empty.accounts.hint' : 'asset.empty.strategies.hint')}
        action={emptyAction(
          t(target === 'strategy' ? 'asset.empty.showStrategies' : 'asset.empty.showAccounts'),
          () => { chooseSlice(target); },
        )}
      />
    );
  } else {
    body = (
      <>
        <AssetHero
          slice={slice}
          loaded
          totals={totals}
          composition={composition}
          {...(concentration === undefined ? {} : { concentration })}
          t={t}
        />
        {reconDeadline !== undefined ? (
          <Reconciliation
            rows={reconRows}
            showPortfolio={new Set(reconRows.map((row) => row.portfolioId)).size > 1}
            expiresAt={reconDeadline}
            onExpire={() => { setReconHidden(true); }}
            onDismiss={() => { setReconHidden(true); }}
            t={t}
          />
        ) : null}
        <AssetBook
          views={current}
          {...(expandedId === undefined ? {} : { expandedId })}
          onExpand={toggleExpanded}
          t={t}
          locale={locale}
          sort={positionSort}
          side={sideFilter}
          onSort={setPositionSort}
          onSide={setSideFilter}
          baseId={`${baseId}-${slice}`}
          {...(onOpenInstrument === undefined ? {} : { onOpenInstrument })}
        />
      </>
    );
  }

  return (
    <div
      ref={rootRef}
      className="dsh-invest-asset-root"
      data-density={prefs.density}
      data-locale={locale}
    >
      <header className="dsh-invest-asset-header">
        <h2 className="dsh-invest-asset-title">{t('nav.title')}</h2>
        <div className="dsh-invest-asset-actions">
          {props.onConnectAccount === undefined ? null : (
            <button
              type="button"
              className="dsh-invest-asset-connect-button"
              data-testid="asset-connect-account"
              aria-label={t('asset.connectAccount')}
              title={t('asset.connectAccount')}
              onClick={props.onConnectAccount}
            >
              <Wallet size={12} aria-hidden="true" />
              <span className="dsh-invest-asset-connect-label">{t('asset.connectAccount')}</span>
            </button>
          )}
          {props.liveSession === undefined ? null : (
            <button
              type="button"
              className={`dsh-invest-asset-live-button${live.running ? ' is-running' : ''}`}
              data-testid="asset-live-button"
              data-state={live.running ? 'running' : 'idle'}
              disabled={live.busy}
              onClick={() => { openLive(); }}
            >
              <Play size={12} aria-hidden="true" />
              {live.busy
                ? t('asset.live.opening')
                : live.running ? t('asset.live.running') : t('asset.live.open')}
            </button>
          )}
          <span className="dsh-invest-asset-updated">
            {updatedAt > 0
              ? t('asset.updated', {
                time: sameLocalDay(updatedAt, Date.now())
                  ? formatClock(updatedAt, locale)
                  : formatDateTime(updatedAt, locale),
              })
              : t('asset.neverUpdated')}
          </span>
          <button
            type="button"
            className={`dsh-invest-asset-icon-button${state.refreshing ? ' is-refreshing' : ''}`}
            aria-label={t('asset.refresh')}
            title={t('asset.refresh')}
            disabled={state.refreshing}
            onClick={refresh}
          >
            <RefreshCw size={14} className="dsh-invest-asset-refresh-icon" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="dsh-invest-asset-tabs" role="tablist" aria-label={t('asset.slices.label')}>
        {tab('account')}
        {tab('strategy')}
      </div>

      {live.error === undefined || live.errorFrom === 'open' ? null : (
        <div className="dsh-invest-asset-note" role="status" data-testid="asset-live-error">{live.error}</div>
      )}

      {autoSlice === undefined ? null : (
        <div className="dsh-invest-asset-note" role="status">
          {t(autoSlice === 'strategy' ? 'asset.empty.switchedToStrategy' : 'asset.empty.switchedToAccount')}
        </div>
      )}

      {marks.degraded ? (
        <div className="dsh-invest-asset-note" role="status" data-testid="asset-quotes-stopped">
          {t('asset.quotes.stopped')}
        </div>
      ) : null}

      {error === undefined ? null : (
        <ErrorBanner
          error={error}
          stale={loaded}
          t={t}
          onRetry={refresh}
        />
      )}

      <FailureList failures={failures} t={t} />

      <div
        className="dsh-invest-asset-panel"
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${slice}`}
      >
        {status === undefined ? null : (
          <div className="dsh-invest-asset-status" role="status">{status}</div>
        )}
        {body}
      </div>

      <LiveErrorDialog
        title={live.errorFrom === 'open' && live.locked === true
          ? t('asset.live.lockedTitle')
          : t('asset.live.failed')}
        message={live.errorFrom === 'open' ? live.error : undefined}
        forceHint={live.errorFrom === 'open' && live.forceable === true ? t('asset.live.forceHint') : undefined}
        forceable={live.errorFrom === 'open' && live.forceable === true}
        t={t}
        onClose={closeLiveError}
        onRetry={() => { openLive(); }}
        onForce={() => { openLive(true); }}
      />
    </div>
  );
}
