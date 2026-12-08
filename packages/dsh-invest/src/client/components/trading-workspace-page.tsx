// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * /strategy 的工作区壳:策略列表 → 策略详情 → Executor Session 状态。
 *
 * 列表/详情/Executor Session 各自是独立组件;Executor Session 页拥有下单、审批、触发器和 journal 行为。
 * 管理工作区只建 Executor Session,策略由列表上的新建向导负责。
 *
 * @module dsh-invest/client/components/trading-workspace-page
 */

import { observePanelVisibility, shouldPollNow } from '../panel-visibility.ts';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import type { InvestDataApi } from '../data-api.ts';
import { SESSION_LIST_DATASET_ID } from '../../shared/invest/session.ts';
import { executorSessionRowsOf } from '../executor-session-binding.ts';
import { DEFAULT_LOCALE, resolveText } from '../../shared/locale.ts';
import type { InvestSettings } from '../../shared/settings.ts';
import type { SettingsApi } from '../settings-api.ts';
import type { Translate } from '../i18n.ts';
import { getShell } from '../shell.ts';
import { reportToHost } from '../diagnostics.ts';
import { loadSources } from '../sources-store.ts';
import { getRequestWorkspace, getSessionId, subscribeSessionId, subscribeWorkspace } from '../session.ts';
import { createDownloadsApi, type DownloadsApi, type InstallationView } from '../downloads-api.ts';
import type { ExecutorPageInfo, ExecutorPageOptions, TradingApi, TradingState } from '../trading-api.ts';
import { useExecutorPager } from '../executor-pager.ts';
import type { InvestPagesApi } from '../invest/pages.ts';
import { EXECUTOR_SESSION_PAGE, executorSessionPageTitle, type ExecutorSessionPageParams } from '../pages/executor-session-page.tsx';
import { listStrategies, mergeSessionRows, resolveView, sessionRowsOfStrategy, type TradingWorkspaceView } from '../trading-workspace.ts';
import { ExecutorSessionLauncher } from './session-launcher.tsx';
import { StrategyManage } from './strategy-manage.tsx';
import { StrategyDetail } from './strategy-detail.tsx';
import { StrategyEditor } from './strategy-editor.tsx';
import { StrategyDisclaimer, disclaimerAcknowledged, rememberDisclaimer } from './strategy-disclaimer.tsx';
import { SettingsDialog, type SettingsDialogTab } from './settings-dialog.tsx';
import { StrategyList } from './strategy-list.tsx';
import { StrategyWizard } from './strategy-wizard.tsx';
import type { SourceMeta } from './strategy-wizard-source-picker.tsx';
import { SimulatorPage } from './simulator-page.tsx';
import { SimulatorDataPage } from './simulator-data-page.tsx';
import { TradingHeader, type TradingHeaderAction } from './trading-header.tsx';

/** 本页路径的 localStorage 前缀;关掉侧栏 tab 再回来不该退回策略列表。 */
const VIEW_KEY_PREFIX = 'dsh-invest:workspace-view:';

/* 会话投影的廉价签名:内容没变就不换引用,列表的 memo 才能真的省下工作。 */
function jsonlKeyOf(rows: readonly ExecutorSessionSummaryView[]): string {
  return rows.map((row) => `${row.executorSessionId}\u0000${row.status}\u0000${row.createdAt}\u0000${row.title ?? ''}`).join('\u0001');
}

/**
 * 本页路径的存储键：**工作区 + agent session**。
 *
 * 策略与执行会话都落在工作区的 `.dsh/invest` 下，把 A 工作区记住的会话页恢复
 * 进 B 工作区只会读到 404（切换 agent session 时右侧栏会复用同一份客户端状态）。
 * 所以键必须同时带上 workspace；只有 session 的旧键不再读。
 * @param sessionId - agent session id。
 * @param workspace - 绝对路径。
 * @returns localStorage 键。
 */
function viewKeyOf(sessionId: string, workspace: string): string {
  return `${VIEW_KEY_PREFIX}${workspace}\u0000${sessionId}`;
}

/** 读回上次停的页面;工作区未知或形状不对一律当没有。 */
function restoreView(sessionId: string | undefined, workspace: string | undefined): TradingWorkspaceView | undefined {
  if (sessionId === undefined || workspace === undefined) return undefined;
  try {
    const key = viewKeyOf(sessionId, workspace);
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
    if (raw === null) return undefined;
    const value = JSON.parse(raw) as Partial<TradingWorkspaceView>;
    if (value.kind === 'list') return { kind: 'list' };
    if (value.kind === 'strategy' && typeof value.strategyId === 'string') return { kind: 'strategy', strategyId: value.strategyId };
    if (value.kind === 'session' && typeof value.strategyId === 'string' && typeof value.executorSessionId === 'string') {
      return { kind: 'session', strategyId: value.strategyId, executorSessionId: value.executorSessionId };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** 记住本页停在哪个策略/Executor Session;按工作区与 agent session 隔离。 */
function persistView(sessionId: string | undefined, workspace: string | undefined, view: TradingWorkspaceView): void {
  if (sessionId === undefined || workspace === undefined) return;
  try {
    const key = viewKeyOf(sessionId, workspace);
    const store = typeof localStorage === 'undefined' ? sessionStorage : localStorage;
    store.setItem(key, JSON.stringify(view));
  } catch {
    // 配额满/隐私模式:记不住路径不该影响页面。
  }
}

/** 页面入参。 */
export interface TradingWorkspacePageProps {
  readonly t: Translate;
  readonly api?: TradingApi;
  /** 页面语言标签;它只影响日期这类格式化,不改变文案(t 已定语言)。 */
  readonly locale?: string;
  /**
   * 设置客户端;缺省取壳上的那个。
   *
   * 显式入参是**测试注入**与「交易页单独挂载」的接缝:设置对话框和向导第 3 步的
   * 「添加账户/数据源」都要它,而壳在单元测试里没有。
   */
  readonly settingsApi?: SettingsApi;
  /**
   * 行情湖客户端;测试注入下载页的假 API。
   *
   * 壳阶段下载页不读数据,所以缺省时不创建真实客户端;面板接入后由这里接上
   * 壳的客户端或测试替身。
   */
  readonly downloadsApi?: DownloadsApi;
  /**
   * 宿主页面栈；有它时 Executor Session 压栈成整页，没有时退回本页的局部视图。
   *
   * 显式入参而不是读 `currentInvestService()`：单测里的工作区常常单独挂载，
   * 模块单例可能是上一个用例留下的。接线在 `client/index.ts` 的导航注册处。
   */
  readonly pages?: InvestPagesApi;
  /**
   * 页面级数据面；会话列表走它的 `dsh-invest:executor-sessions` 推送，
   * 不再由页面 5 秒轮询。缺省时退回一次 HTTP 读取。
   */
  readonly data?: InvestDataApi;
  /**
   * 在系统文件管理器里打开一个宿主目录。
   *
   * 缺省表示宿主没有这个能力（网页端/旧宿主）：数据页仍画路径与复制，但不画
   * 「打开目录」，而不是画一个按下去必然失败的按钮。
   */
  readonly revealPath?: (path: string) => Promise<boolean>;
}

/**
 * 这条 `display` 通知是否该让本页重读。
 *
 * 名单按**这一页实际画了什么**来定,而不是按「动作改没改状态」:
 * - `session.` / `trade.` / `protective.` / `trigger.` —— Executor Session 详情里的事实
 * - `strategy.` —— 左侧策略列表与目录
 * - `account.` —— 账户段
 * - `approval.` —— 面包屑上的待处理徽标
 *
 * 刻意**不含** `chart.`(图表页自己订阅同一个事件)、`allocation.`(本页不画)、
 * `signal.`(本页不画)。多认一个前缀的代价是每次动作白读一遍本页状态。
 * @param action - 动作名,例如 `session.start`。
 * @returns 是否属于本页关心的一类。
 */
export function refreshesTradingPage(action: string): boolean {
  return [
    'session.', 'trade.', 'protective.', 'trigger.', 'strategy.', 'account.', 'approval.',
  ].some((prefix) => action.startsWith(prefix));
}

/**
 * 交易工作区。
 * @param props - 见 {@link TradingWorkspacePageProps}。
 * @returns 工作区页面。
 */
export function TradingWorkspacePage({ t, api, locale, settingsApi: injectedSettings, downloadsApi, pages, data, revealPath }: TradingWorkspacePageProps): ReactElement {
  const client = api ?? getShell()?.trading;
  /** `/sources` 的双语字段按界面语言选；语言变了要重读那一次投影。 */
  const sourceLocale = t.locale ?? DEFAULT_LOCALE;
  /*
   * 会话 id 可能晚于 tab 正文到达。第一次 load 若不带会话头,Host 会回退到默认
   * 工作区,读出一份空策略列表;之后 id 到了,页面却不知道该重读。订阅它,并把
   * 它放进 load 的依赖里。
   */
  const sessionId = useSyncExternalStore(subscribeSessionId, getSessionId, getSessionId);
  const workspace = useSyncExternalStore(subscribeWorkspace, getRequestWorkspace, getRequestWorkspace);
  /* 设置面:图表页与这里共用同一个壳客户端;没有它就不画「去设置添加」按钮。 */
  const settingsApi = injectedSettings ?? getShell()?.settings;
  /* 行情湖客户端：生产路径自己造；测试/单独挂载可注入。 */
  const simulatorApi = useMemo(
    () => downloadsApi ?? createDownloadsApi((input, init) => globalThis.fetch(input, init)),
    [downloadsApi],
  );
  const [state, setState] = useState<TradingState | undefined>(undefined);
  const [jsonlSessions, setJsonlSessions] = useState<readonly ExecutorSessionSummaryView[]>([]);
  /** 推送帧的内容签名；只有行真的变了才重读状态（tick 只改 lastSeq，不算变）。 */
  const jsonlFrameKey = useRef<string | undefined>(undefined);
  /* 会话行读没读过：读到之前，保存的 session 路径不能因为「列表里没有」就被否掉。 */
  const [jsonlLoaded, setJsonlLoaded] = useState(false);
  const [view, setView] = useState<TradingWorkspaceView>(() => restoreView(sessionId, workspace) ?? { kind: 'list' });
  /*
   * 本页是不是真的在屏幕上。`shouldPollNow` 只看文档；侧栏收起或页签切走时文档仍然
   * 可见，身份检查与 focus 重读却都该停。三块视图各有自己的根元素，ref 换节点时
   * 重建观察器。
   */
  const pageVisible = useRef(true);
  const [pageRoot, setPageRoot] = useState<HTMLDivElement | null>(null);
  const attachPageRoot = useCallback((node: HTMLDivElement | null): void => {
    // 视图切换会先把旧根置空、再挂新根；只认新根，别让顺序决定观察谁。
    if (node !== null) setPageRoot(node);
  }, []);
  useEffect(() => {
    if (pageRoot === null) return undefined;
    const visibility = observePanelVisibility(() => pageRoot);
    const off = visibility.subscribe((visible) => { pageVisible.current = visible; });
    return () => { off(); visibility.dispose(); };
  }, [pageRoot]);
  const pollNow = useCallback((): boolean => pageVisible.current && shouldPollNow(), []);
  const skipPersist = useRef(false);
  /*
   * 页面栈相关的最新值。`baseView` 是整页退栈后要回到的那一层（列表 / 策略详情）；
   * `openPage` 是我们压进去的 entry id，用来判断「页面是被用户退掉的」还是被我们
   * 换掉的。都放在 ref 里：页面导航发生在整页里，闭包必须读当下挂载的实例。
   */
  const baseView = useRef<TradingWorkspaceView>({ kind: 'list' });
  const openPage = useRef<string | undefined>(undefined);
  const pagesRef = useRef<InvestPagesApi | undefined>(pages);
  pagesRef.current = pages;
  const [legacy, setLegacy] = useState(false);
  /*
   * 模拟交易是**同一 tab 正文里的局部视图**,不是 shell 路由:投资策略页是固定 page,
   * 切路由就没有「回到策略」的入口。manager 与单执行器台账共用这一层开关。
   */
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simulatorRow, setSimulatorRow] = useState<InstallationView | undefined>(undefined);
  const [availableInstallations, setAvailableInstallations] = useState<readonly InstallationView[] | undefined>(undefined);
  /** 插件声明的全部本地模拟执行器；管理页用它补「从未下载过」的空行。 */
  /*
   * 模拟交易管理页的执行器清单：游标分页 + 空闲预取。它可能有 200+ 行，且每行都带
   * 湖覆盖；一次拉全量会把首帧和滚动都变重。策略页本身不读它（enabled 只在管理页打开）。
   * 只取 paper：管理页的台账只服务本地模拟执行器，live/testnet 会把真正要看的行
   * 挤出第一页，取回来也会被页面丢掉。pageSize 200 让当前 130 个模拟执行器一页装下，
   * 汇总数第一帧就是全量；超过 200 仍按「更多」分页。
   */
  const executorPageFetcher = useCallback(async (request: ExecutorPageOptions): Promise<ExecutorPageInfo> => {
    if (client === undefined) return { executors: [], hasNext: false };
    if (typeof client.listExecutorsPage === 'function') return client.listExecutorsPage(request);
    // 旧 host 没有分页字段：退回全量，hasNext=false，页面自然只画一页。
    return { executors: await client.listExecutors(), hasNext: false };
  }, [client]);
  const executorPager = useExecutorPager(executorPageFetcher, { enabled: simulatorOpen, pageSize: 200, mode: 'paper' });
  const [wizard, setWizard] = useState(false);
  /*
   * 免责提示是创建流程的**门**:同一会话只问一次(输入 35)。已确认就直接进向导,
   * 没确认就先弹提示 —— 取消等于结束整个流程,不打开向导、不留草稿。
   */
  const [disclaimer, setDisclaimer] = useState(false);
  /*
   * 向导的第 2 步要能独立选数据源:来源是**设置里启用的数据源**,不是账户的副产物。
   * 没有设置客户端(测试注入 / 旧宿主)时退回「账户声明的源」,至少不是空的。
   */
  const [configuredSources, setConfiguredSources] = useState<readonly string[]>([]);
  /** `/sources` 里的插件源(公开行情);微内核之后它们不在 `InvestSettings` 里。 */
  const [pluginSources, setPluginSources] = useState<ReadonlyArray<{ id: string; label: string; market?: string }>>([]);
  /** 数据源 id → 设置里的名字;缺失时界面退回 id(旧账户没有 label)。 */
  const [configuredSourceLabels, setConfiguredSourceLabels] = useState<Readonly<Record<string, string>>>({});
  /** 设置里录入了交易所连接的源:交易所/市场/模式三项让第 2 步能分组与过滤。 */
  const [configuredSourceMeta, setConfiguredSourceMeta] = useState<Readonly<Record<string, SourceMeta>>>({});
  /** 设置对话框停在哪一页;undefined = 关着。 */
  const [settingsTab, setSettingsTab] = useState<SettingsDialogTab | undefined>(undefined);
  /** 每次 +1 重读设置(在设置里加/删数据源之后)。 */
  const [settingsReload, setSettingsReload] = useState(0);
  const [backtest, setBacktest] = useState<string | undefined>(undefined);

  /* 打开运行弹窗时读一次已安装执行器；undefined = 还在读，弹窗不做过滤。 */
  useEffect(() => {
    if (backtest === undefined) {
      setAvailableInstallations(undefined);
      return undefined;
    }
    let cancelled = false;
    void simulatorApi.listInstallations().then((list) => {
      if (!cancelled) setAvailableInstallations(list.installations.filter((item) => item.state === 'installed'));
    }).catch(() => {
      if (!cancelled) setAvailableInstallations([]);
    });
    return () => { cancelled = true; };
  }, [backtest, simulatorApi]);
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [documentNonce, setDocumentNonce] = useState(0);
  const [error, setError] = useState<string | undefined>(undefined);
  /*
   * 下载入口的引用:从下载页返回后把焦点还给它。Header 在下载页里也一直挂着,
   * 所以这里是同步 focus,不需要等卸载后的下一帧。
   */
  const downloadsButton = useRef<HTMLButtonElement | null>(null);
  /** 从下载页返回时，等 Header 重新挂载后再还焦点。 */
  const restoreDownloadsFocus = useRef(false);
  /*
   * 是否已经有过一次「可信」的加载。重启之后 host 的策略投影可能还没把 Executor Session
   * 装进 strategies，此时用 `resolveView` 判「这个 Executor Session 不存在」会把它降级成
   * 列表 —— 而紧接着的 persist 会把列表写回 localStorage，用户记住的路径就
   * 被永久抹掉了。首次加载不据此降级，之后的加载才按事实纠正。
   */
  const resolvedOnce = useRef(false);

  /*
   * 会话 id / 工作区晚到时恢复该身份的路径;换会话或换工作区则退回列表,不能把
   * 上一个身份的 Executor Session 详情带过来 —— 执行会话只属于一个工作区，跨过去
   * 读侧只剩 404。恢复这一帧的 setView 不应再写回存储。
   */
  useEffect(() => {
    const saved = restoreView(sessionId, workspace);
    const next = saved ?? { kind: 'list' as const };
    /*
     * 整页退栈要回到哪一层：恢复的是 Executor Session 时退回它所属的策略详情
     * （那是这次打开的来处里最具体的一层）；否则就是恢复出来的底页本身。
     */
    baseView.current = next.kind === 'session' ? { kind: 'strategy', strategyId: next.strategyId } : next;
    skipPersist.current = true;
    setView(next);
  }, [sessionId, workspace]);

  // 底页变化时记下来给整页的返回用；session 视图不覆盖它（否则退栈会回到自己）。
  useEffect(() => {
    if (view.kind !== 'session') baseView.current = view;
  }, [view]);

  // 每次导航后记住路径;恢复的那一帧跳过。
  useEffect(() => {
    if (skipPersist.current) {
      skipPersist.current = false;
      return;
    }
    persistView(sessionId, workspace, view);
  }, [sessionId, workspace, view]);

  /** 「新建策略」:先过会话级免责门,再打开向导。 */
  const openWizard = useCallback((): void => {
    if (disclaimerAcknowledged()) setWizard(true);
    else setDisclaimer(true);
  }, []);

  const loadSeq = useRef(0);
  const inFlight = useRef<{ key: string; promise: Promise<TradingState | undefined> } | null>(null);
  const emptyRetries = useRef(0);
  /* 空投影重试的总预算起点；2s 到了就停，不能把 18s 退避白烧在一次打开上。 */
  const emptyRetryStarted = useRef(0);
  const emptyRetryTimer = useRef<number | undefined>(undefined);
  /** 空投影重试期间暂时退回列表;拿到真实数据后把原来的详情页恢复回来。 */
  const pendingView = useRef<TradingWorkspaceView | undefined>(undefined);
  const loadKey = `${sessionId ?? ''}|${workspace ?? ''}`;
  const load = useCallback(async (options?: { readonly force?: boolean }): Promise<TradingState | undefined> => {
    // 请求真正带的会话/工作区必须以模块持有者为准(调用时读),不能只看 React state:
    // tab 正文可能还没收到新 props,而模块已经被当前可见的 tab 设成正确值。
    const requestKey = `${getSessionId() ?? ''}|${getRequestWorkspace() ?? ''}`;
    /*
     * 合并在途请求是对的:两处同时要同一份状态时只该打一枪。
     *
     * 但**推送通知不能合并**。agent 刚 `session.start`，若此刻正好有一轮读取在飞，
     * 直接复用它的 promise 拿到的是**动作之前**的状态 —— 界面于是原地不动，看上去
     * 和「通知没送到」一模一样（2026-11-01 实测：日志证明处理器跑了，页面却没变）。
     * 所以通知走 `force`：新开一轮，靠 `loadSeq` 让那一轮旧的自然作废。
     */
    if (options?.force !== true && inFlight.current?.key === requestKey) return inFlight.current.promise;
    const seq = ++loadSeq.current;
    const run = async (): Promise<TradingState | undefined> => {
      if (client === undefined) {
        if (seq === loadSeq.current) setError(t('trading.unavailable'));
        return undefined;
      }
      try {
        const next = await client.readState();
        // 会话/工作区在请求途中变了:旧响应不能盖掉新会话的状态,立刻补一轮。
        if (seq !== loadSeq.current) return undefined;
        const currentKey = `${getSessionId() ?? ''}|${getRequestWorkspace() ?? ''}`;
        if (requestKey !== currentKey) {
          window.setTimeout(() => { void load(); }, 0);
          return undefined;
        }
        /*
         * 会话 id 集合随状态一起更新：`/trading/state` 已经带上每条策略的会话摘要，
         * 新建会话在 create 返回前就写进了 `strategies.json`，所以这条路径不需要
         * 再读一次 `/executor-sessions`。dataset 推送的 id 也并进来（旧 host 只有推送）。
         */
        if (next.sessionSummaries !== undefined) {
          knownSessionIdsRef.current = new Set([
            ...next.sessionSummaries.map((row) => row.executorSessionId),
            ...knownSessionIdsRef.current,
          ]);
          setJsonlLoaded(true);
        }
        /*
         * 空列表先不落成「没有策略」:切 session/工作区的那一帧,host 可能还没把
         * 新会话的列表投影出来。自动退避重试几次,效果等同于用户立刻点刷新。
         */
        if (next.strategies.items.length === 0 && emptyRetries.current < 20) {
          const started = emptyRetryStarted.current === 0 ? Date.now() : emptyRetryStarted.current;
          emptyRetryStarted.current = started;
          if (Date.now() - started < 2_000) {
            emptyRetries.current += 1;
            /*
             * 先落一个可交互的空列表(工具条/「更多」/刷新都在),同时保存原来的
             * 详情页。重试拿到非空数据后恢复详情,不让路径在空投影里丢掉。
             */
            setView((current) => {
              if (current.kind !== 'list') pendingView.current = current;
              return { kind: 'list' };
            });
            setState(next);
            setError(undefined);
            if (emptyRetryTimer.current !== undefined) window.clearTimeout(emptyRetryTimer.current);
            const delay = Math.min(150 * 2 ** (emptyRetries.current - 1), 1_000);
            emptyRetryTimer.current = window.setTimeout(() => {
              emptyRetryTimer.current = undefined;
              if (!pollNow()) return;
              void load();
            }, delay);
            return next;
          }
        }
        emptyRetries.current = 0;
        emptyRetryStarted.current = 0;
        const saved = pendingView.current;
        pendingView.current = undefined;
        setState(next);
        if (resolvedOnce.current) {
          setView((current) => {
            const target = saved ?? current;
            /*
             * 会话视图由压栈 effect 判：它和 `jsonlLoaded`/会话 id 集合在同一次渲染里，
             * 不会读到刚被替换掉的旧列表。这里只纠正列表/策略这两种底页。
             */
            if (target.kind === 'session') return target;
            return resolveView(next, target, knownSessionIdsRef.current);
          });
        } else {
          resolvedOnce.current = true;
          // 首次：只把「因空投影而暂存的路径」放回来，不因为没找到 Executor Session 就降级。
          if (saved !== undefined) setView(saved);
        }
        setError(undefined);
        return next;
      } catch (caught) {
        if (seq === loadSeq.current) setError(caught instanceof Error ? caught.message : String(caught));
        return undefined;
      }
    };
    const promise = run();
    inFlight.current = { key: requestKey, promise };
    try {
      return await promise;
    } finally {
      if (inFlight.current?.promise === promise) inFlight.current = null;
    }
  }, [client, loadKey, t, pollNow]);

  /*
   * agent 通过 `invest_action` 改了 Executor Session 的状态(启动/暂停/总闸/恢复/下单)时,
   * host 会向本会话的页面推一条 `display` 通知。不接住它,用户眼前这一页就会
   * 一直停在「interrupted」:agent 已经 session.start 成功,屏幕上却还是旧的,
   * 要等下一次列表推送或手动刷新。
   *
   * 只认交易类的动作前缀:图表类动作由图表页自己订阅同一个事件,不该让这里
   * 多一次无意义的重读。
   */
  useEffect(() => {
    const shell = getShell();
    if (shell === undefined) return undefined;
    reportToHost('trading.subscribed', {});
    return shell.onDisplayApplied((action) => {
      reportToHost('trading.display', { action, refresh: refreshesTradingPage(action) });
      if (!refreshesTradingPage(action)) return;
      /*
       * 整页在栈顶时底页被盖住，状态由整页自己订阅；这里再读一遍只是浪费一次
       * 请求。退栈时 subscribe 会补一次 force 重读，不会留下过期列表。
       */
      if (openPage.current !== undefined) return;
      // 必须 force：复用一轮在途轮询就会把「动作之前」的状态画回来。
      void load({ force: true });
    });
  }, [load]);

  /*
   * 切换 agent session/工作区时先把上一份状态收起:否则新会话的首屏会短暂
   * 显示上一个会话的策略列表(看起来像「空/错数据」),等新请求回来才换。
   */
  useEffect(() => {
    emptyRetries.current = 0;
    emptyRetryStarted.current = 0;
    pendingView.current = undefined;
    if (emptyRetryTimer.current !== undefined) {
      window.clearTimeout(emptyRetryTimer.current);
      emptyRetryTimer.current = undefined;
    }
    setState(undefined);
    setError(undefined);
  }, [loadKey]);

  useEffect(() => { void load(); }, [load]);

  /*
   * 工作区换了：上一份会话列表属于另一个工作区，先收起。工作区晚到的那些帧里，
   * 旧列表还在手上，而恢复路径刚把整页打开 —— 拿旧列表判「这条会话不存在」会
   * 立刻把它退掉（一开一关）。新订阅的第一帧回来之前，列表就是「还没读到」。
   */
  useEffect(() => {
    // 工作区从「不知道」变成已知时才需要收起；反过来的 undefined 帧不能抹掉 HTTP 读到的列表。
    if (workspace === undefined) return;
    jsonlFrameKey.current = undefined;
    setJsonlSessions((previous) => (previous.length === 0 ? previous : []));
    setJsonlLoaded(false);
  }, [workspace]);

  /*
   * 会话行由宿主推送(dataset)刷新状态；页面自己不再读 `/executor-sessions`。
   * 首屏的行已经随 `/trading/state.sessionSummaries` 到了，推送只把运行中的
   * 状态与标题更新上来。没有 dataset(旧宿主/工作区未解析)时保留状态里的行。
   */
  useEffect(() => {
    /*
     * 工作区还没解析出来时不订 dataset：mux 的连接工作区可能是上一次的/进程 cwd，
     * 宿主会照那个目录回一帧空列表。等工作区到了（effect 重跑）再订。
     */
    if (data === undefined || workspace === undefined) return undefined;
    let alive = true;
    // 换会话/工作区会重订：新的第一帧同样只落列表，状态由 loadKey 的 effect 负责。
    jsonlFrameKey.current = undefined;
    const off = data.subscribe(
      SESSION_LIST_DATASET_ID,
      // 把工作区随订阅带上：切会话后 mux 连接还是旧 hello，不能只靠服务端解析。
      { workspace },
      (frame) => {
        if (!alive) return;
        const rows = executorSessionRowsOf(frame.data);
        if (rows === undefined) return;
        const nextKey = jsonlKeyOf(rows);
        const firstFrame = jsonlFrameKey.current === undefined;
        if (!firstFrame && nextKey === jsonlFrameKey.current) return;
        jsonlFrameKey.current = nextKey;
        setJsonlSessions(rows);
        setJsonlLoaded(true);
        /*
         * 首帧只落列表：挂载时的 load() 已经读过状态，首帧再强制读一遍是白读。
         * 之后的每一帧都说明会话行变了，状态跟着重读。
         */
        if (firstFrame) return;
        // 整页在栈顶时底页被盖住，状态由整页自己订阅；不为它多读一次。
        if (pollNow() && openPage.current === undefined) void load({ force: true });
      },
    );
    return () => { alive = false; off(); };
  }, [data, load, pollNow, workspace]);

  useEffect(() => () => {
    if (emptyRetryTimer.current !== undefined) window.clearTimeout(emptyRetryTimer.current);
  }, []);

  /*
   * 模块里的会话/工作区可能被另一个 tab 正文改写,而 React 的 session/workspace
   * 订阅晚一帧才到。每 250ms 对一次身份:变了就立刻 load,不靠下一次推送兜底。
   */
  useEffect(() => {
    let seen = `${getSessionId() ?? ''}|${getRequestWorkspace() ?? ''}`;
    const timer = window.setInterval(() => {
      if (!pollNow()) return;
      const key = `${getSessionId() ?? ''}|${getRequestWorkspace() ?? ''}`;
      if (key === seen) return;
      seen = key;
      emptyRetries.current = 0;
      emptyRetryStarted.current = 0;
      setState(undefined);
      setError(undefined);
      void load();
    }, 250);
    return () => { window.clearInterval(timer); };
  }, [load, pollNow]);

  /*
   * tab 从后台切回/窗口重新聚焦时立刻重读,不等下一次推送;同一身份
   * 的并发 load 由 inFlight 合并,不会重复打两枪。
   */
  useEffect(() => {
    const wake = (): void => {
      if (!pollNow() || openPage.current !== undefined) return;
      void load();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
    };
  }, [load]);


  /** 把一份设置投影成向导第 2 步的数据源列表、名字与元信息。 */
  const applySettings = useCallback((value: InvestSettings): void => {
    // 交易所 Key 派生的源也是可绑定的 venue —— 它们只在这里(settings.exchangeSources),
    // 不在插件注册表里。
    const providers = [
      ...value.builtins.filter((provider) => provider.enabled),
      ...value.custom.filter((provider) => provider.enabled),
      ...value.exchangeSources.filter((source) => source.enabled),
    ];
    setConfiguredSources([...new Set(providers.map((provider) => provider.id))]);
    setConfiguredSourceLabels(Object.fromEntries(providers.map((provider) => [provider.id, provider.label.trim() === '' ? provider.id : provider.label])));
    /*
     * 交易所派生的源把连接上的模式、适配器的交易所名与市场带出来。名字可能重复
     * (同一个连接名建了实盘与测试网),这三项是第 2 步区分它们、分组与过滤的依据。
     */
    const connections = new Map(value.exchanges.map((connection) => [connection.id, connection]));
    const meta: Record<string, SourceMeta> = {};
    for (const provider of [...value.builtins, ...value.custom]) {
      if (!provider.enabled) continue;
      meta[provider.id] = { kind: 'public' };
    }
    for (const source of value.exchangeSources) {
      if (!source.enabled) continue;
      const connection = connections.get(source.connectionId);
      meta[source.id] = {
        kind: 'exchange',
        exchangeId: source.exchangeId,
        ...(connection?.exchangeLabel === undefined ? {} : { exchangeLabel: connection.exchangeLabel }),
        market: source.market,
        ...(connection?.mode === undefined ? {} : { mode: connection.mode }),
      };
    }
    setConfiguredSourceMeta(meta);
  }, []);

  useEffect(() => {
    if (settingsApi === undefined) return undefined;
    let cancelled = false;
    void settingsApi.read().then((value) => {
      if (!cancelled) applySettings(value);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [applySettings, settingsApi, settingsReload]);

  /*
   * 插件源(binance / tencent / ccxt 的公开行情)不在 `InvestSettings` 里 —— 微内核之后
   * 设置只存用户可编辑的 builtins/custom 与交易所派生源。向导第 3 步要能把插件源也
   * 列出来,所以读共享的 `/sources` 投影(请求/缓存都在 sources-store);读不到就只
   * 显示设置里的源,不阻塞建策略。
   */
  useEffect(() => {
    let cancelled = false;
    void loadSources()
      .then((loaded) => {
        if (cancelled) return;
        // 只收**能取数**的插件源:metadata-only 的目录条目没有 venue,绑给策略也取不到行情。
        setPluginSources((loaded?.sources ?? []).flatMap((source) => (
          source.venue === undefined ? [] : [{
            id: source.id,
            label: resolveText(source.label, sourceLocale) || source.id,
            ...(source.marketType === undefined ? {} : { market: source.marketType }),
          }]
        )));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [settingsReload, sourceLocale]);

  /** 第 3 步的「添加数据源 / 添加交易账户」:打开同一份设置对话框。 */
  const openSettings = useCallback((tab: SettingsDialogTab): void => { setSettingsTab(tab); }, []);

  /**
   * 关闭设置后重读两侧状态:账户来自工作区账本,数据源来自 settings.json。
   * 不重读就会拿着打开对话框之前的那份列表 —— 用户刚加的账户看不见。
   */
  const closeSettings = useCallback((): void => {
    setSettingsTab(undefined);
    void load();
    setSettingsReload((count) => count + 1);
  }, [load]);

  /*
   * 策略的会话行：`/trading/state` 已经把每条策略的会话摘要一起下发（归属来自
   * `strategies.json`），dataset 推送的同一批行更新。两份按 id 合并，推送覆盖状态。
   */
  const sessionRows = useMemo(
    () => mergeSessionRows(state?.sessionSummaries, jsonlSessions),
    [state?.sessionSummaries, jsonlSessions],
  );
  const strategies = useMemo(
    () => (state === undefined ? [] : listStrategies(state, sessionRows)),
    [state, sessionRows],
  );
  const knownSessionIds = useMemo(
    () => new Set(sessionRows.map((row) => row.executorSessionId)),
    [sessionRows],
  );
  /*
   * 主 load 的 effect 只跑一次，但 `resolveView` 必须知道有哪些会话，否则新建的
   * 会话会在下一次轮询时被当成「不存在」退回列表。
   */
  const knownSessionIdsRef = useRef(knownSessionIds);
  knownSessionIdsRef.current = knownSessionIds;
  // 可绑定源 = 设置里的 builtins/custom/exchangeSources + 插件 venue；账户不再携带数据源（18 §2.5）。
  const sources = [...new Set([
    ...configuredSources,
    ...pluginSources.map((one) => one.id),
  ])];
  const sourceLabels: Readonly<Record<string, string>> = {
    ...Object.fromEntries(pluginSources.map((one) => [one.id, one.label])),
    ...configuredSourceLabels,
  };
  /*
   * 插件源没有连接模式,统一归到公开行情;交易所派生的源用设置里连接的模式/交易所名。
   * 同名源(同一个连接名建了实盘与测试网)靠这份元信息在向导里仍能分辨。
   */
  const sourceMeta: Readonly<Record<string, SourceMeta>> = {
    ...Object.fromEntries(pluginSources.map((one) => [one.id, {
      kind: 'public' as const,
      ...(one.market === undefined ? {} : { market: one.market }),
    }])),
    ...configuredSourceMeta,
  };
  /*
   * Executor Session 的落点：有页面栈且宿主认识这条会话 ⇒ 压栈成整页，底页回到进入前那一层。
   * 没有页面栈（旧宿主/测试）时退回列表；旧记录没有详情页。
   */
  /** 保存的会话在宿主下发的摘要里的那一行；状态/标题以它为准。 */
  const sessionRow = view.kind === 'session'
    ? sessionRows.find((row) => row.executorSessionId === view.executorSessionId)
    : undefined;
  const targetKnown = sessionRow !== undefined || (view.kind === 'session' && knownSessionIds.has(view.executorSessionId));
  const sessionsLoaded = state?.sessionSummaries !== undefined || jsonlLoaded;
  const pageSession = view.kind === 'session'
    && pages !== undefined
    /*
     * 会话行还没读到（或宿主只回了 id）时不能先判「不存在」，否则保存的路径会在
     * 第一帧把整页退掉（表现：自动打开失败 / 一开一关）。
     */
    && (targetKnown || !sessionsLoaded);
  /** 底页的策略在整页打开期间被删掉时，不要拿一个不存在的 id 去画详情。 */
  const base = baseView.current;
  const baseStale = pageSession
    && base.kind === 'strategy'
    && state !== undefined
    && strategies.find((entry) => entry.id === base.strategyId) === undefined;
  const displayView: TradingWorkspaceView = pageSession
    ? (base.kind === 'session' || baseStale ? { kind: 'list' } : base)
    : view.kind === 'session' ? { kind: 'list' } : view;
  const strategy = displayView.kind === 'list' ? undefined : strategies.find((entry) => entry.id === displayView.strategyId);
  /* 详情页只在策略真的存在时画；state 未到 / 策略已删时退回列表，不能拿 strategy! 硬渲染。 */
  const detailStrategy = displayView.kind === 'strategy' ? strategy : undefined;
  /*
   * 详情页与列表页共用这一份会话清单:父页面已经从状态与推送两面拿着它,详情页再
   * 读一次就是同一条数据两次。按策略归属过滤后传下去,详情页不再自己轮询。
   */
  const detailSessions = useMemo(
    () => (detailStrategy === undefined
      ? []
      : sessionRowsOfStrategy(detailStrategy.strategy, sessionRows)),
    [detailStrategy, sessionRows],
  );
  /** 压栈目标；也是 Open effect 的依赖键（对象每次重建，字符串稳定）。 */
  const sessionTarget = view.kind === 'session' ? `${view.strategyId}\u0000${view.executorSessionId}` : '';

  /*
   * 压栈 / 复用已有的整页。
   *
   * `state` 从 loading 到 ready 会让这个 effect 再跑一次：同一目标只记住 entry id，
   * 不重复 open。回测或目标消失时退掉我们压的那一页；用户手动退栈由下面的
   * subscribe 负责。
   */
  useEffect(() => {
    const stackPages = pagesRef.current;
    if (stackPages === undefined || view.kind !== 'session') return;
    const target = view;
    const targetKnown = knownSessionIds.has(target.executorSessionId);
    const existing = stackPages.stack().find((entry) => entry.kind === EXECUTOR_SESSION_PAGE);
    const closeOpened = (): void => {
      const opened = openPage.current;
      openPage.current = undefined;
      if (opened !== undefined && stackPages.top()?.id === opened) stackPages.back();
    };
    // 宿主下发的列表里没有这条会话：没有可显示的主体，退回列表。
    if (!targetKnown && sessionsLoaded) {
      closeOpened();
      setView({ kind: 'list' });
      return;
    }
    if (existing !== undefined) {
      const params = existing.params as Partial<ExecutorSessionPageParams> | undefined;
      if (params?.executorSessionId === target.executorSessionId) {
        openPage.current = existing.id;
        return;
      }
      // 换了一条：先退旧页，下面再压新的；否则 back 会回到上一条而不是底页。
      openPage.current = undefined;
      if (stackPages.top()?.id === existing.id) stackPages.back();
    }
    const name = sessionRow?.title;
    const params: ExecutorSessionPageParams = {
      executorSessionId: target.executorSessionId,
      ...(name === undefined ? {} : { name }),
      ...(client === undefined ? {} : { api: client }),
    };
    openPage.current = stackPages.open({
      kind: EXECUTOR_SESSION_PAGE,
      params,
      title: executorSessionPageTitle(params),
    });
  }, [pages, sessionTarget, client, sessionsLoaded, knownSessionIds, sessionRow]);

  /*
   * 用户退了整页（返回键 / Esc）：底页回到进入前那一层，并补一次重读 ——
   * 整页在栈顶时底页的轮询是停的。
   */
  useEffect(() => {
    if (pages === undefined) return undefined;
    return pages.subscribe(() => {
      const opened = openPage.current;
      if (opened === undefined) return;
      if (pages.stack().some((entry) => entry.id === opened)) return;
      openPage.current = undefined;
      const back = baseView.current.kind === 'session' ? { kind: 'list' as const } : baseView.current;
      setView(back);
      void load({ force: true });
    });
  }, [pages, load]);

  /*
   * 视图已不是 Executor Session（数据刷新把失效的路径退回列表、或回测走了局部
   * 视图）：把我们压的那一页一起收掉。程序化退栈先清 `openPage`，避免上面的
   * subscribe 把这一帧的 setView 覆盖回底页。
   */
  useEffect(() => {
    if (view.kind === 'session') return;
    const stackPages = pagesRef.current;
    const opened = openPage.current;
    if (opened === undefined) return;
    openPage.current = undefined;
    if (stackPages !== undefined && stackPages.top()?.id === opened) stackPages.back();
  }, [view.kind]);

  useEffect(() => {
    if (simulatorOpen || !restoreDownloadsFocus.current) return;
    restoreDownloadsFocus.current = false;
    downloadsButton.current?.focus();
  }, [simulatorOpen]);

  /*
   * Header 的动作集中解释一次:策略列表/详情/Executor Session/下载页共用同一个 Header,动作语义
   * 只有一份。从下载页点「新建策略」这类动作先退回策略页 —— 否则按钮只改一个看不见
   * 的状态;反过来从任何一页点下载,都先让下载页在。
   */
  const onHeaderAction = (action: TradingHeaderAction): void => {
    if (action === 'downloads') {
      setSimulatorRow(undefined);
      setSimulatorOpen(true);
      return;
    }
    setSimulatorOpen(false);
    setSimulatorRow(undefined);
    if (action === 'session-strategy') setBacktest(strategy?.id);
    if (action === 'edit-strategy') setEditing(strategy?.id);
    if (action === 'new-strategy') openWizard();
  };

  /*
   * 从底页打开一条 Executor Session：记下进入前那一层（退栈要回到它），再把
   * 视图切到 session。有页面栈时由上面的 effect 压栈；没有页面栈时留在列表。
   */
  const openExecutorSession = (strategyId: string, executorSessionId: string): void => {
    baseView.current = displayView;
    setView({ kind: 'session', strategyId, executorSessionId });
  };
  /*
   * 只切换视图，由上面的压栈 effect 决定是否打开整页（它认识 seat、名字来源与
   * 会话行）。这里直接压栈会绕过那三条判据，表现是标题只剩裸 id、底页也回不到来处。
   */
  const openJsonlExecutorSession = (executorSessionId: string, _title?: string, strategyId?: string): void => {
    const targetStrategy = strategyId
      ?? (view.kind === 'session'
        ? view.strategyId
        : displayView.kind === 'strategy' ? displayView.strategyId : undefined);
    if (targetStrategy === undefined) return;
    baseView.current = displayView;
    setView({ kind: 'session', strategyId: targetStrategy, executorSessionId });
  };

  /** 四个视图共用同一个 Header(面包屑 + 工作区动作),只换正文。 */
  const header = (
    <TradingHeader
      t={t}
      view={displayView}
      strategies={strategies}
      {...(strategy === undefined ? {} : { strategy })}
      downloadsButtonRef={downloadsButton}
      onNavigate={(next) => {
        setSimulatorOpen(false);
        setSimulatorRow(undefined);
        const resolved = state === undefined ? next : resolveView(state, next);
        if (resolved.kind !== 'session') baseView.current = resolved;
        setView(resolved);
      }}
      onAction={onHeaderAction}
    />
  );

  if (legacy) {
    return (
      <>
      <div className="dsh-invest-workspace-legacy" ref={attachPageRoot}>
        <StrategyManage
          t={t}
          api={client}
          onBack={() => { setLegacy(false); void load(); }}
          onOpenExecutorSession={(executorSessionId, strategyId) => {
            void load().then((next) => {
              if (next === undefined) return;
              setLegacy(false);
              openJsonlExecutorSession(executorSessionId, undefined, strategyId);
            });
          }}
          {...(client === undefined ? {} : { onNewStrategy: () => { setLegacy(false); openWizard(); } })}
        />
      </div>
      </>
    );
  }

  if (simulatorOpen) {
    return (
      <>
      <div className="dsh-invest-workspace-page dsh-invest-trade-root" ref={attachPageRoot}>
        {/* 管理页/台账有自己的返回与标题；不要再套策略面包屑。 */}
        {simulatorRow === undefined ? (
          <SimulatorPage
            t={t}
            api={simulatorApi}
            executors={executorPager.executors}
            executorsHasNext={executorPager.hasNext}
            executorsLoading={executorPager.loading}
            {...(executorPager.error === undefined ? {} : { executorsError: executorPager.error })}
            onLoadMoreExecutors={executorPager.loadMore}
            onBack={() => {
              restoreDownloadsFocus.current = true;
              setSimulatorOpen(false);
            }}
            onOpenData={(row) => { setSimulatorRow(row); }}
          />
        ) : (
          <SimulatorDataPage
            t={t}
            executors={executorPager.executors}
            api={simulatorApi}
            row={simulatorRow}
            onBack={() => { setSimulatorRow(undefined); }}
            {...(revealPath === undefined ? {} : { revealPath })}
          />
        )}
      </div>
      </>
    );
  }

  return (
    <>
    <div className="dsh-invest-trade-root dsh-invest-workspace-page" ref={attachPageRoot}>
      {header}
      {error === undefined ? null : (
        <div className="dsh-invest-workspace-error">
          <p className="dsh-invest-trade-error" role="alert">{error}</p>
          {/* 读失败自带重试:刷新整页会丢掉当前这一页的选择。 */}
          <button type="button" data-testid="workspace-retry" onClick={() => { void load(); }}>{t('trading.files.retry')}</button>
        </div>
      )}
      {state === undefined ? (error === undefined ? (
        <div
          className="dsh-invest-board-skeleton"
          data-testid="trading-skeleton"
          role="status"
          aria-busy="true"
          aria-label={t('trading.loading')}
        >
          {/* 骨架条在浅色主题里几乎看不见，补一行文字，别让首屏看起来是空页。 */}
          <div className="dsh-invest-board-skeleton-label">{t('trading.loading')}</div>
          {[0, 1, 2, 3, 4, 5].map((row) => <div key={row} className="dsh-invest-board-skeleton-row" />)}
        </div>
      ) : null) : detailStrategy === undefined ? (
        <StrategyList
          t={t}
          strategies={strategies}
          sourceLabels={sourceLabels}
          {...(locale === undefined ? {} : { locale })}
          onOpenStrategy={(strategyId) => { setView({ kind: 'strategy', strategyId }); }}
          onOpenExecutorSession={(strategyId, executorSessionId) => { openExecutorSession(strategyId, executorSessionId); }}
          // 列表页没有「当前策略」:必须用行自己的 id,不能碰 strategy!。
          onRunStrategy={(strategyId) => { setBacktest(strategyId); }}
          onNewStrategy={openWizard}
          onManage={() => { setLegacy(true); }}
          onRefresh={() => { void load(); }}
        />
      ) : (
        <StrategyDetail
          key={`${detailStrategy.id}-${documentNonce}`}
          t={t}
          strategy={detailStrategy}
          sourceLabels={sourceLabels}
          {...(locale === undefined ? {} : { locale })}
          {...(client === undefined ? {} : { api: client })}
          onOpenExecutorSession={(executorSessionId) => { openExecutorSession(detailStrategy.id, executorSessionId); }}
          onOpenJsonlExecutorSession={(executorSessionId, title) => { openJsonlExecutorSession(executorSessionId, title, detailStrategy.id); }}
          sessions={detailSessions}
          onRunStrategy={() => { setBacktest(detailStrategy.id); }}
          onBack={() => { setView({ kind: 'list' }); }}
          onRefresh={() => { void load(); }}
          onManage={() => { setLegacy(true); }}
        />
      )}
      <StrategyDisclaimer
        t={t}
        open={disclaimer}
        onCancel={() => { setDisclaimer(false); }}
        onConfirm={() => { rememberDisclaimer(); setDisclaimer(false); setWizard(true); }}
      />
      {wizard && client !== undefined ? (
        <StrategyWizard
          t={t}
          api={client}
          sources={sources}
          sourceLabels={sourceLabels}
          sourceMeta={sourceMeta}
          templates={strategies}
          {...(settingsApi === undefined ? {} : { onOpenSettings: openSettings })}
          onClose={() => { setWizard(false); }}
          onCreated={() => {
            setWizard(false);
            // 新建的 Strategy 还不在这一帧的 state 里:读完再回列表,列表才是真的。
            void load().then(() => { setView({ kind: 'list' }); });
          }}
        />
      ) : null}
      {/* 设置对话框挂在页面这一层:向导只发「打开哪一页」,不实现设置面。 */}
      {settingsTab === undefined ? null : (
        <SettingsDialog
          t={t}
          initialTab={settingsTab}
          {...(settingsApi === undefined ? {} : { api: settingsApi })}
          {...(client === undefined ? {} : { trading: client })}
          onSaved={applySettings}
          onClose={closeSettings}
        />
      )}
      {editing === undefined || client === undefined ? null : <StrategyEditor t={t} api={client} strategyId={editing} onClose={() => { setEditing(undefined); }} onSaved={() => { setDocumentNonce((value) => value + 1); }} />}
      {backtest === undefined || client === undefined || state === undefined ? null : (() => {
        const chosen = strategies.find((entry) => entry.id === backtest);
        return chosen === undefined ? null : (
          <ExecutorSessionLauncher
            t={t}
            api={client}
            strategy={chosen}
            accounts={state.accounts.items}
            sourceLabels={sourceLabels}
            availableExecutors={availableInstallations}
            {...(pages === undefined ? {} : { pages })}
            onOpenSimulator={() => { setBacktest(undefined); setSimulatorRow(undefined); setSimulatorOpen(true); }}
            // 默认停在「实时 / 模拟盘」;回测是用户的显式选择(输入 66)。
            mode="live"
            onClose={() => { setBacktest(undefined); }}
            onStarted={(executorSessionId) => {
              setBacktest(undefined);
              // 新会话在 create 返回前就写进了 strategies.json:重读状态再打开,别拿旧列表判存在。
              void load({ force: true }).then(() => { openJsonlExecutorSession(executorSessionId, undefined, chosen.id); });
            }}
          />
        );
      })()}
    </div>
    </>
  );
}
