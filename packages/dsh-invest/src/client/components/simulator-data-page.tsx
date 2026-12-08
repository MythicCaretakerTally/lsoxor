// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 单个本地模拟执行器的「数据就绪」台账。
 *
 * 矩阵/缺口/覆盖率来自 host 的**市场级聚合** `getMarketCoverage()`：一次请求里
 * 把「市场标的 × kinds × timeframes」的分母、就绪分子与缺口格算完，客户端不再
 * 翻几十页 `series`（那会走到请求超时）。`InstallationView` 只提供标的/体积/更新时间。
 *
 * 「补齐缺口」走真实的 `NewDownloadDialog`，市场预选当前品种；管理页不提供全局安装。
 *
 * ### 下载阶段不阻塞页面
 *
 * 建完 Intent 之后，下载由 host 的调度器异步跑，可能要几分钟到几十分钟。页面**不**
 * 原地等它落定：弹窗立刻关闭，页面画一条进度条，按单条 Intent 轮询状态与覆盖率；
 * 终态后再刷新安装行与市场索引。理由是一次 `listIntents()` 会把每条 Intent 的
 * 完整 selector 一起带回（「全部标的」一条就几千个符号），在下载期间每秒拉整张表
 * 会把页面拖成几十秒的无响应 —— 用户看到的就是「点确定后卡住，过一会儿又恢复」。
 *
 * 进度条同时回答「下载了什么」：动作、市场、kind/tf、区间与选择器都来自**这次
 * 提交的入参**，而不是从 Intent 反推。下载目标路径（湖根 + venue/marketType）也
 * 画在页面上，可复制；宿主提供 Remote 时还能直接在文件管理器里打开。
 *
 * @module dsh-invest/client/components/simulator-data-page
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { ArrowLeft, Copy, FolderOpen } from 'lucide-react';
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives';
import type {
  CreateDownloadInput,
  DataKind,
  DownloadsApi,
  InstallationView,
  IntentState,
  IntentProgressView,
  IntentView,
  MarketCoverageView,
  MarketView,
  SelectorInput,
} from '../downloads-api.ts';
import type { ExecutorInfo } from '../trading-api.ts';
import type { Translate } from '../i18n.ts';
import { NewDownloadDialog } from './downloads/new-download-dialog.tsx';

/** 数据台账入参。 */
export interface SimulatorDataPageProps {
  readonly t: Translate;
  readonly api: DownloadsApi;
  readonly row: InstallationView;
  /** 与模拟交易页同一个 `/executors` 结果；补齐弹窗的执行器下拉只列它。 */
  readonly executors?: readonly ExecutorInfo[];
  readonly onBack: () => void;
  /** 只读实例：禁用补齐。 */
  readonly readOnly?: boolean;
  /**
   * 在系统文件管理器里打开湖目录；宿主没有这个能力时缺省。
   *
   * 缺省时仍画路径与复制，只是不画「打开目录」——不给一个按下去必然失败的按钮。
   */
  readonly revealPath?: (path: string) => Promise<boolean>;
  /** 进度轮询间隔；测试缝。 */
  readonly pollMs?: number;
}

/** 字节 → 人类可读。 */
function bytesText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** 时间戳 → 本地日期；缺失返回 `—`。 */
function dayText(ms: number | undefined): string {
  if (ms === undefined) return '—';
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * 一条下载的终态。
 *
 * `paused` 也在这里：用户暂停后调度器不会再动它，进度条该停在「已暂停」而不是
 * 一直转；`blocked` / `failed` 同理，它们的区别只在文案。
 */
const TERMINAL_INTENT_STATES: ReadonlySet<IntentState> = new Set(['done', 'live', 'blocked', 'failed', 'paused']);

/**
 * 一次已提交的下载。
 *
 * `request` 是**用户提交的那一份**，不是从 Intent 反推的：Intent 的 selector 可能
 * 被 host 冻结/裁剪，拿它反推会改变「我到底要下什么」这个答案。
 */
interface DownloadRun {
  readonly request: CreateDownloadInput;
  readonly phase: 'creating' | 'running' | 'settled';
  readonly intentId?: string;
  readonly intent?: IntentProgressView;
  /** 建任务失败或轮询失败的可读原因。 */
  readonly error?: string;
  /** 终态后正在补市场索引；进度条先停在 100% 并说明。 */
  readonly indexing?: boolean;
}

/**
 * 从落盘的 Intent 还原文案要的入参。
 *
 * 进度卡片在页面卸载后就没了；回来时靠这条把「下载了什么」重新画出来 ——
 * 文案必须来自 Intent 的快照，而不是某个已经丢掉的内存对象。
 */
function requestOfIntent(view: IntentView): CreateDownloadInput {
  const selector: SelectorInput = view.selector.kind === 'list'
    ? { kind: 'list', symbols: view.selector.symbols }
    : view.selector.kind === 'rank'
      ? { kind: 'rank', rank: view.selector.rank ?? view.selector.symbols.length, order: 'volume' }
      : { kind: 'all' };
  return {
    action: view.target.kind === 'range' ? 'static' : view.target.kind,
    venue: view.venue,
    marketType: view.marketType,
    selector,
    kinds: view.kinds,
    tfs: view.tfs,
    from: view.target.from,
    ...(view.target.kind === 'range' ? { to: view.target.to } : {}),
  };
}

/**
 * 进度卡片的跨导航恢复。
 *
 * 用 `sessionStorage` 只记「哪个 Intent + 这次提交的入参」：`listIntents()` 会
 * 为每条 Intent 展开全部序列的覆盖，湖里有一个大 Intent 时一次读能到几十秒 ——
 * 每次进数据台账都拉它，页面会卡住。单条 Intent 的进度仍走便宜的 `/progress`。
 */
function storageKey(current: InstallationView): string {
  return `dsh-invest:download:${current.venue}:${current.marketType}`;
}

interface StoredRun {
  readonly intentId: string;
  readonly request: CreateDownloadInput;
}

function readStoredRun(current: InstallationView): StoredRun | undefined {
  try {
    const raw = globalThis.sessionStorage?.getItem(storageKey(current));
    if (raw === undefined || raw === null || raw === '') return undefined;
    const parsed = JSON.parse(raw) as Partial<StoredRun>;
    if (typeof parsed.intentId !== 'string' || parsed.request === undefined) return undefined;
    return { intentId: parsed.intentId, request: parsed.request };
  } catch {
    return undefined;
  }
}

function writeStoredRun(current: InstallationView, run: StoredRun): void {
  try {
    globalThis.sessionStorage?.setItem(storageKey(current), JSON.stringify(run));
  } catch {
    // 私密模式/配额满：少一次恢复，不影响下载。
  }
}

function clearStoredRun(current: InstallationView): void {
  try {
    globalThis.sessionStorage?.removeItem(storageKey(current));
  } catch {
    // 同上。
  }
}

/** 安装状态 → 标签。 */
function statusOf(t: Translate, row: InstallationView): { readonly label: string; readonly tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' } {
  if (row.state === 'installed') return { label: t('data.status.ready'), tone: 'success' };
  if (row.state === 'installing') return { label: t('data.status.installing'), tone: 'info' };
  if (row.state === 'paused') return { label: t('data.status.paused'), tone: 'warning' };
  if (row.state === 'failed') return { label: t('data.status.failed'), tone: 'danger' };
  return { label: t('data.status.needs'), tone: 'warning' };
}

/** 品种展示名（未识别时保留原值）。 */
function marketTypeLabel(t: Translate, marketType: string): string {
  switch (marketType) {
    case 'spot': return t('simulator.marketType.spot');
    case 'linear-usdt': return t('simulator.marketType.linear');
    case 'inverse-btc': return t('simulator.marketType.inverse');
    case 'perp': return t('simulator.marketType.perp');
    case 'future': return t('simulator.marketType.future');
    case 'option': return t('simulator.marketType.option');
    case 'stock': return t('simulator.marketType.stock');
    default: return marketType;
  }
}

/** 数据类型展示名。 */
function kindLabel(t: Translate, kind: DataKind): string {
  switch (kind) {
    case 'trade': return t('data.kind.trade');
    case 'markPrice': return t('data.kind.markPrice');
    case 'indexPrice': return t('data.kind.indexPrice');
    case 'premiumIndex': return t('data.kind.premiumIndex');
  }
}

/** 选择器的人读描述；与建下载弹窗里的同一组文案。 */
function selectorText(t: Translate, selector: SelectorInput): string {
  if (selector.kind === 'all') return t('downloads.new.selector.all');
  if (selector.kind === 'rank') return `${t('downloads.new.selector.rank')} · ${selector.rank}`;
  return t('downloads.new.selector.selected', { count: selector.symbols.length });
}

/** 这次下载的内容：动作/市场/类型/周期/区间/选择器。 */
function requestText(t: Translate, input: CreateDownloadInput): string {
  const range = input.action === 'static' && input.to !== undefined
    ? `${dayText(input.from)} → ${dayText(input.to)}`
    : `${dayText(input.from)} → ${t(`downloads.new.action.${input.action}`)}`;
  return [
    input.venue,
    marketTypeLabel(t, input.marketType),
    input.kinds.map((kind) => kindLabel(t, kind)).join(' / '),
    input.tfs.join(' · '),
    range,
    selectorText(t, input.selector),
  ].join(' · ');
}

/** 被阻塞的可读原因。 */
function blockedText(t: Translate, reason: IntentProgressView['reason']): string | undefined {
  if (reason === 'unsupported') return t('data.download.reason.unsupported');
  if (reason === 'venue-unavailable') return t('data.download.reason.venueUnavailable');
  if (reason === 'indexing') return t('data.download.reason.indexing');
  return undefined;
}

/** 进度条标题。 */
function runTitle(t: Translate, run: DownloadRun): string {
  if (run.error !== undefined) return t('data.download.failed');
  if (run.intent === undefined) {
    return run.phase === 'creating' ? t('data.download.creating') : t('data.download.running');
  }
  switch (run.intent.state) {
    case 'queued': return t('data.download.queued');
    case 'running': return t('data.download.running');
    case 'paused': return t('data.download.paused');
    case 'blocked': return t('data.download.blocked');
    case 'failed': return t('data.download.failed');
    case 'done': return t('data.download.done');
    case 'live': return t('data.download.live');
  }
}

/** 终态失败/阻塞的可读一句话；成功与进行中返回 undefined。 */
function runErrorText(t: Translate, run: DownloadRun): string | undefined {
  if (run.error !== undefined) return run.error;
  const intent = run.intent;
  if (intent?.state === 'blocked') return blockedText(t, intent.reason) ?? t('data.download.blocked');
  if (intent?.state === 'failed') {
    return intent.lastAttempt?.message ?? intent.detail ?? t('data.download.failed');
  }
  return undefined;
}

/** 一组单元格/序列的覆盖。 */
interface GroupStat {
  readonly done: number;
  readonly total: number;
  readonly pct: number;
}

/** 一组 {done,total} 的百分比。 */
function pctOf(done: number, total: number): number {
  return total === 0 ? 0 : Math.round((done / total) * 100);
}

/** 一组单元格的覆盖。 */
function statOfCells(cells: readonly MarketCoverageView['cells'][number][]): GroupStat {
  const done = cells.reduce((sum, cell) => sum + cell.done, 0);
  const total = cells.reduce((sum, cell) => sum + cell.total, 0);
  return { done, total, pct: pctOf(done, total) };
}

/** 湖根 + 市场目录；`root` 缺失时返回 undefined（页面画 `—`）。 */
function targetPathOf(root: string | undefined, venue: string, marketType: string): string | undefined {
  if (root === undefined || root === '') return undefined;
  return `${root.replace(/[\\/]+$/, '')}/${venue}/${marketType}`;
}

/**
 * 单个执行器的数据台账。
 * @param props - 见 {@link SimulatorDataPageProps}。
 * @returns 页面。
 */
export function SimulatorDataPage({
  t, api, row, onBack, readOnly = false, executors, revealPath, pollMs = 3_000,
}: SimulatorDataPageProps): ReactElement {
  const [current, setCurrent] = useState<InstallationView>(row);
  const [coverage, setCoverage] = useState<MarketCoverageView | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [markets, setMarkets] = useState<readonly MarketView[]>([]);
  const [dialog, setDialog] = useState(false);
  const [active, setActive] = useState<DownloadRun | null>(null);
  const [root, setRoot] = useState<string | undefined>(undefined);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | undefined>(undefined);
  /** 覆盖率读取失败后的重试信号；不改市场身份，只让同一个 effect 再跑一次。 */
  const [coverageNonce, setCoverageNonce] = useState(0);

  /** 组件还活着；终态后补索引的异步链不该往已卸载的页面写状态。 */
  const mounted = useRef(true);
  /** 复制反馈的重置计时器；卸载时清掉。 */
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (copyTimer.current !== undefined) clearTimeout(copyTimer.current);
    };
  }, []);

  useEffect(() => { setCurrent(row); }, [row]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    void api.getMarketCoverage(current.venue, current.marketType).then((value) => {
      if (!cancelled) setCoverage(value);
    }).catch((caught: unknown) => {
      if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [api, current.venue, current.marketType, coverageNonce]);

  useEffect(() => {
    let cancelled = false;
    void api.listMarkets().then((list) => {
      if (!cancelled) setMarkets(list.markets);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    void api.getLakeRoot().then((value) => {
      if (!cancelled) setRoot(value);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [api]);

  /* 回到页面：从 sessionStorage 里的这次提交恢复（不读整张 Intent 表）。 */
  useEffect(() => {
    const stored = readStoredRun(current);
    if (stored === undefined) return;
    setActive((prev) => prev ?? {
      request: stored.request,
      phase: 'running',
      intentId: stored.intentId,
    });
  }, [current]);

  /** 只刷新安装行（体积/时间/状态）；覆盖率由终态后的索引补。 */
  const refreshRow = useCallback(async (): Promise<void> => {
    try {
      const list = await api.listInstallations();
      const next = list.installations.find((item) => item.id === current.id);
      if (next !== undefined && mounted.current) setCurrent(next);
    } catch {
      // 刷新失败不覆盖当前快照；用户仍可看到上一份事实。
    }
  }, [api, current.id]);

  /*
   * 进度轮询：只读这一条 Intent。
   *
   * 终态后先补市场索引再落 `settled`：索引本身可能几秒，界面停在「100% · 正在更新
   * 索引」比先显示「完成」再回退更像真的。轮询连续失败 3 次就停下来报错，避免
   * 网络断了还一直显示「下载中」。
   */
  const activeIntentId = active?.intentId;
  const activePhase = active?.phase;
  useEffect(() => {
    if (activeIntentId === undefined || activePhase === 'settled') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const tick = async (): Promise<void> => {
      try {
        const intent = await api.getIntentProgress(activeIntentId);
        if (cancelled) return;
        failures = 0;
        if (!TERMINAL_INTENT_STATES.has(intent.state)) {
          setActive((prev) => (prev?.intentId === activeIntentId ? { ...prev, intent } : prev));
          timer = setTimeout(() => { void tick(); }, pollMs);
          return;
        }
        setActive((prev) => (prev?.intentId === activeIntentId ? { ...prev, intent, indexing: true } : prev));
        const indexed = await api.indexMarketCoverage(current.venue, current.marketType).catch(() => undefined);
        if (indexed !== undefined && mounted.current) setCoverage(indexed);
        await refreshRow();
        if (cancelled || !mounted.current) return;
        setActive((prev) => (prev?.intentId === activeIntentId
          ? { ...prev, intent, indexing: false, phase: 'settled' as const }
          : prev));
      } catch (caught) {
        if (cancelled) return;
        failures += 1;
        if (failures >= 3) {
          setActive((prev) => (prev?.intentId === activeIntentId
            ? { ...prev, phase: 'settled' as const, error: caught instanceof Error ? caught.message : String(caught) }
            : prev));
          return;
        }
        timer = setTimeout(() => { void tick(); }, pollMs);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [activeIntentId, activePhase, api, current.marketType, current.venue, pollMs, refreshRow]);

  const submit = (input: CreateDownloadInput): void => {
    // 弹窗先关：旧 host 的创建回执仍可能投影一遍才返回，不该让弹窗停在「确定」。
    setDialog(false);
    setError(undefined);
    setActive({ request: input, phase: 'creating' });
    void (async () => {
      try {
        const created = await (input.action === 'latest'
          ? api.createLatest(input)
          : input.action === 'follow'
            ? api.subscribe(input)
            : api.createStatic(input));
        if (!mounted.current) return;
        writeStoredRun(current, { intentId: created.intentId, request: input });
        setActive((prev) => (prev?.request === input
          ? {
            ...prev,
            phase: 'running',
            intentId: created.intentId,
          }
          : prev));
      } catch (caught) {
        if (!mounted.current) return;
        setActive((prev) => (prev?.request === input
          ? { ...prev, phase: 'settled', error: caught instanceof Error ? caught.message : String(caught) }
          : prev));
      }
    })();
  };

  const targetPath = targetPathOf(root, current.venue, current.marketType);

  const copyPath = useCallback((): void => {
    if (targetPath === undefined) return;
    const done = (ok: boolean): void => {
      if (!mounted.current) return;
      setCopyState(ok ? 'copied' : 'failed');
      if (copyTimer.current !== undefined) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => { setCopyState('idle'); }, 1_500);
    };
    if (typeof navigator === 'undefined' || navigator.clipboard === undefined) {
      done(false);
      return;
    }
    void navigator.clipboard.writeText(targetPath).then(() => { done(true); }).catch(() => { done(false); });
  }, [targetPath]);

  const openTarget = useCallback((): void => {
    if (targetPath === undefined || revealPath === undefined) return;
    setOpening(true);
    setOpenError(undefined);
    void revealPath(targetPath).then((ok) => {
      if (!mounted.current) return;
      setOpening(false);
      if (!ok) setOpenError(t('data.download.openFailed'));
    }).catch(() => {
      if (!mounted.current) return;
      setOpening(false);
      setOpenError(t('data.download.openFailed'));
    });
  }, [revealPath, t, targetPath]);

  /*
   * 这个页面只补当前市场的缺口：弹窗虽然能列全部可模拟执行器，但在这里切到别的
   * 市场后，进度、路径和完成后刷新的覆盖率都属于当前页，用户会以为下载没生效。
   */
  const scopedMarkets = useMemo(
    () => markets.filter((market) => market.venue === current.venue && market.marketType === current.marketType),
    [current.marketType, current.venue, markets],
  );
  const scopedExecutors = useMemo(
    () => executors?.filter((executor) => executor.venue === current.venue && executor.marketType === current.marketType),
    [current.marketType, current.venue, executors],
  );

  const status = statusOf(t, current);
  const coveragePct = coverage?.overall.pct ?? current.coveragePct;
  const pct = Math.max(0, Math.min(100, Math.round(coveragePct)));
  const symbols = coverage?.symbols ?? current.symbolsTotal;
  const expected = coverage?.overall.total ?? current.seriesTotal;
  const ready = coverage?.overall.done ?? current.seriesDone;
  const readyState = current.state === 'installed' && pct >= 100;

  const kinds = coverage?.kinds ?? [];
  const tfs = coverage?.timeframes ?? [];
  const cells = coverage?.cells ?? [];
  const gaps = coverage?.gaps ?? [];
  const kindStats = useMemo(() => new Map(kinds.map((kind) => [kind, statOfCells(cells.filter((cell) => cell.kind === kind))])), [kinds, cells]);
  const tfStats = useMemo(() => new Map(tfs.map((tf) => [tf, statOfCells(cells.filter((cell) => cell.tf === tf))])), [tfs, cells]);
  const gapSymbols = useMemo(() => new Set(gaps.map((gap) => `${gap.kind}:${gap.tf}`)).size, [gaps]);
  const gapSegments = gaps.reduce((sum, gap) => sum + gap.segments, 0);
  const gapBytes = gaps.reduce((sum, gap) => sum + gap.bytes, 0);

  const planRows = useMemo(() => ([
    { label: t('data.plan.requirement'), value: expected > 0 ? `${expected.toLocaleString()} ${t('data.stat.series')}` : '—' },
    { label: t('data.plan.current'), value: expected > 0 ? `${ready.toLocaleString()} / ${expected.toLocaleString()}` : '—' },
    { label: t('data.plan.source'), value: current.venue },
    { label: t('data.plan.storage'), value: bytesText(current.bytes) },
    { label: t('data.plan.updated'), value: dayText(current.latestAt ?? current.updatedAt) },
  ]), [current, expected, ready, t]);

  const creating = active?.phase === 'creating';
  const activePct = Math.max(0, Math.min(100, Math.round(active?.intent?.coveragePct ?? 0)));
  const activeError = active === null ? undefined : runErrorText(t, active);
  const activeState = active === null
    ? 'idle'
    : active.error !== undefined
      ? 'failed'
      : active.intent?.state ?? active.phase;
  const activeTitle = active === null ? '' : runTitle(t, active);
  const activeFacts = active?.intent === undefined
    ? undefined
    : [
      t('data.download.series', { done: active.intent.seriesDone.toLocaleString(), total: active.intent.seriesTotal.toLocaleString() }),
      ...(active.intent.attemptsPerMinute === undefined || active.intent.attemptsPerMinute <= 0
        ? []
        : [t('data.download.attempts', { count: active.intent.attemptsPerMinute })]),
    ].join(' · ');

  return (
    <section className="dsh-invest-data-page" data-testid="simulator-data-page" aria-label={t('data.title')}>
      <header className="dsh-invest-data-head">
        <Button size="sm" variant="outline" data-action="back" icon={<ArrowLeft size={12} aria-hidden="true" />} onClick={onBack}>{t('data.back')}</Button>
        <div className="dsh-invest-data-title">
          <h2>{t('data.title')}</h2>
          <p className="dsh-invest-data-meta">
            <span>{current.venue}</span>
            <span>{marketTypeLabel(t, current.marketType)}</span>
            <code>{current.paperExecutorId}</code>
            <span>{symbols > 0 ? symbols.toLocaleString() : '—'} {t('data.stat.symbols')}</span>
          </p>
        </div>
        <Tag tone={status.tone}>{status.label}</Tag>
      </header>

      {readOnly ? <p className="dsh-invest-simulator-readonly" role="status">{t('simulator.readOnly')}</p> : null}
      {error === undefined ? null : (
        <div className="dsh-invest-downloads-error" role="alert">
          <p>{error}</p>
          <Button size="sm" variant="outline" data-action="retry-coverage" onClick={() => { setCoverageNonce((count) => count + 1); }}>
            {t('data.retry')}
          </Button>
        </div>
      )}
      {loading ? <p className="dsh-invest-downloads-placeholder">{t('data.loading')}</p> : null}

      {active === null ? null : (
        <section className="dsh-invest-data-progress" data-testid="download-progress" data-state={activeState} aria-label={t('data.download.title')}>
          <div className="dsh-invest-data-progress-head">
            <h3>{activeTitle}</h3>
            <span className="dsh-invest-data-progress-pct">{active.intent === undefined ? '…' : `${activePct}%`}</span>
            <Button size="sm" variant="outline" data-action="dismiss-progress" onClick={() => { clearStoredRun(current); setActive(null); }}>{t('data.download.dismiss')}</Button>
          </div>
          <p className="dsh-invest-data-progress-request">
            <span className="dsh-invest-data-progress-label">{t('data.download.request')}</span>
            <span data-testid="download-progress-request">{requestText(t, active.request)}</span>
          </p>
          {active.intent === undefined ? (
            active.phase === 'settled' ? null : (
              <div
                className="dsh-invest-data-progress-bar is-indeterminate"
                role="progressbar"
                aria-valuetext={t('data.download.readingProgress')}
                data-testid="download-progress-pending"
              >
                <i />
              </div>
            )
          ) : (
            <div
              className="dsh-invest-data-progress-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={activePct}
              data-testid="download-progress-bar"
            >
              <i style={{ width: `${activePct}%` }} />
            </div>
          )}
          {activeFacts === undefined ? null : <p className="dsh-invest-data-progress-facts" data-testid="download-progress-facts">{activeFacts}</p>}
          {active.indexing === true ? <p className="dsh-invest-data-progress-note">{t('data.download.indexing')}</p> : null}
          {activeError === undefined ? null : (
            <p className="dsh-invest-data-progress-error" role="alert" data-testid="download-progress-error">{activeError}</p>
          )}
          {activeError !== undefined || active.intent?.detail === undefined ? null : (
            <p className="dsh-invest-data-progress-note" data-testid="download-progress-detail">{active.intent.detail}</p>
          )}
        </section>
      )}

      <div className="dsh-invest-data-verdict">
        <div className="dsh-invest-data-ring" data-tone={readyState ? 'ok' : 'warn'} style={{ '--pct': pct } as CSSProperties}>
          <strong>{pct}%</strong>
          <span>{t('data.coverage')}</span>
        </div>
        <div className="dsh-invest-data-verdict-copy">
          <h3>{readyState ? t('data.status.ready') : t('data.remaining', { pp: (100 - coveragePct).toFixed(1) })}</h3>
          <p>{current.symbolsDone.toLocaleString()} / {symbols > 0 ? symbols.toLocaleString() : '—'} {t('data.stat.symbols')} · {ready.toLocaleString()} / {expected > 0 ? expected.toLocaleString() : '—'} {t('data.stat.series')}</p>
        </div>
        <Button size="sm" variant="primary" data-action="install" disabled={readOnly || creating} onClick={() => { setDialog(true); }}>{creating ? t('data.installing') : t('data.install')}</Button>
      </div>

      <div className="dsh-invest-data-path" data-testid="data-path">
        <span className="dsh-invest-data-path-label">{t('data.download.path')}</span>
        <code title={targetPath}>{targetPath ?? '—'}</code>
        <Button size="sm" variant="outline" data-action="copy-path" disabled={targetPath === undefined} icon={<Copy size={11} aria-hidden="true" />} onClick={copyPath}>
          {copyState === 'copied' ? t('data.download.copied') : copyState === 'failed' ? t('data.download.copyFailed') : t('data.download.copy')}
        </Button>
        {revealPath === undefined ? null : (
          <Button size="sm" variant="outline" data-action="open-path" disabled={targetPath === undefined || opening} icon={<FolderOpen size={11} aria-hidden="true" />} onClick={openTarget}>
            {t('data.download.open')}
          </Button>
        )}
        {openError === undefined ? null : <span className="dsh-invest-data-path-error" role="alert">{openError}</span>}
      </div>

      <div className="dsh-invest-data-stats">
        <div><span>{t('data.stat.symbols')}</span><b>{symbols > 0 ? symbols.toLocaleString() : '—'}</b></div>
        <div><span>{t('data.stat.series')}</span><b>{expected > 0 ? `${ready.toLocaleString()} / ${expected.toLocaleString()}` : '—'}</b></div>
        <div data-tone={gaps.length === 0 ? 'ok' : 'warn'}><span>{t('data.stat.gaps')}</span><b>{t('data.gap.count', { count: gaps.length })}</b></div>
        <div data-tone={current.bytes === 0 ? 'ok' : 'warn'}><span>{t('data.stat.bytes')}</span><b>{bytesText(current.bytes)}</b></div>
        <div><span>{t('data.stat.updated')}</span><b>{dayText(current.latestAt ?? current.updatedAt)}</b></div>
      </div>

      <div className="dsh-invest-data-grid">
        <div className="dsh-invest-data-panel">
          <div className="dsh-invest-data-panel-head"><h3>{t('data.matrix.title')}</h3><span>{expected > 0 ? `${ready} / ${expected} · ${pct}%` : '—'}</span></div>
          {kinds.length === 0 || tfs.length === 0 ? (loading ? null : <p className="dsh-invest-data-empty">{t('data.noSeries')}</p>) : (
            <div className="dsh-invest-data-matrix-wrap">
              <div className="dsh-invest-data-matrix" style={{ '--cols': tfs.length } as CSSProperties}>
                <span className="dsh-invest-data-matrix-type">{t('data.matrix.type')}</span>
                {tfs.map((tf) => <span key={tf} className="dsh-invest-data-matrix-cell is-head">{tf}</span>)}
                <span className="dsh-invest-data-matrix-cell is-head">{t('data.matrix.total')}</span>
                {kinds.map((kind) => (
                  <Fragment key={kind}>
                    <span className="dsh-invest-data-matrix-type">{kindLabel(t, kind)}</span>
                    {tfs.map((tf) => {
                      const cell = cells.find((one) => one.kind === kind && one.tf === tf);
                      const value = cell === undefined ? undefined : pctOf(cell.done, cell.total);
                      return <span key={tf} className={`dsh-invest-data-matrix-cell${value === undefined ? ' is-na' : value === 100 ? ' is-ok' : ' is-warn'}`}>{value === undefined ? '—' : `${value}%`}</span>;
                    })}
                    {(() => {
                      const stat = kindStats.get(kind);
                      const value = stat === undefined ? undefined : stat.pct;
                      return <span className={`dsh-invest-data-matrix-cell is-total${value === undefined ? ' is-na' : value === 100 ? ' is-ok' : ' is-warn'}`}>{value === undefined ? '—' : `${value}%`}</span>;
                    })()}
                  </Fragment>
                ))}
                <span className="dsh-invest-data-matrix-type is-foot">{t('data.matrix.freq')}</span>
                {tfs.map((tf) => {
                  const stat = tfStats.get(tf);
                  const value = stat === undefined ? undefined : stat.pct;
                  return <span key={tf} className={`dsh-invest-data-matrix-cell is-foot${value === undefined ? ' is-na' : value === 100 ? ' is-ok' : ' is-warn'}`}>{value === undefined ? '—' : `${value}%`}</span>;
                })}
                <span className={`dsh-invest-data-matrix-cell is-foot is-total${expected === 0 ? ' is-na' : pct === 100 ? ' is-ok' : ' is-warn'}`}>{expected > 0 ? `${pct}%` : '—'}</span>
              </div>
            </div>
          )}
        </div>

        <div className="dsh-invest-data-panel">
          <div className="dsh-invest-data-panel-head"><h3>{t('data.plan.current')}</h3><span>{expected > 0 ? `${pct}%` : '—'}</span></div>
          <dl className="dsh-invest-data-plan">
            {planRows.map((entry) => (
              <div key={entry.label}><dt>{entry.label}</dt><dd>{entry.value}</dd></div>
            ))}
          </dl>
        </div>
      </div>

      {gaps.length === 0 ? null : (
        <section className="dsh-invest-data-panel">
          <div className="dsh-invest-data-panel-head">
            <h3>{t('data.gap.title')}</h3>
            <span>{t('data.gap.summary', {
              gaps: gaps.length,
              cells: gapSymbols,
              segments: gapSegments,
              bytes: bytesText(gapBytes),
            })}</span>
          </div>
          <div className="dsh-invest-data-gap-wrap">
            <table className="dsh-invest-data-gap">
              <thead>
                <tr>
                  <th>{t('data.gap.type')}</th><th>{t('data.gap.freq')}</th><th>{t('data.gap.coverage')}</th>
                  <th>{t('data.gap.symbols')}</th><th>{t('data.gap.segments')}</th><th>{t('data.gap.amount')}</th>
                </tr>
              </thead>
              <tbody>
                {gaps.map((gap) => {
                  const total = symbols;
                  const done = Math.max(0, total - gap.symbols);
                  return (
                    <tr key={`${gap.kind}:${gap.tf}`} data-gap={`${gap.kind}:${gap.tf}`}>
                      <td>{kindLabel(t, gap.kind)}</td>
                      <td>{gap.tf}</td>
                      <td><span className="dsh-invest-data-gap-bar"><i style={{ width: `${pctOf(done, total)}%` }} /><b>{pctOf(done, total)}%</b></span></td>
                      <td>{gap.symbols}</td>
                      <td>{gap.segments}</td>
                      <td>{bytesText(gap.bytes)}</td>
                    </tr>
                  );
                })}
                <tr className="is-total">
                  <td>{t('data.gap.total')}</td><td>{t('data.gap.count', { count: gaps.length })}</td><td>{pct}%</td>
                  <td>{gapSymbols}</td><td>{gapSegments}</td><td>{bytesText(gapBytes)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {dialog ? (
        <NewDownloadDialog
          t={t}
          api={api}
          markets={scopedMarkets}
          executors={scopedExecutors}
          readOnly={readOnly || creating}
          initial={{
            venue: current.venue,
            marketType: current.marketType,
            // 缺口在哪些周期就预选哪些周期；一个都没有时交给弹窗按市场默认。
            ...(gaps.length === 0 ? {} : { tfs: [...new Set(gaps.map((gap) => gap.tf))] }),
          }}
          onCancel={() => { setDialog(false); }}
          onSubmit={submit}
        />
      ) : null}
    </section>
  );
}
