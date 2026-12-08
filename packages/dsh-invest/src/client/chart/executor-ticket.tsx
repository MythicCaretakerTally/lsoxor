/**
 * 图表里的执行器下单面板。
 *
 * 入参是图表文档里的**结构化**标的（venue + 市场键 + ticker），不是一串需要再拆的
 * ticker：现货与 USDⓈ-M 同名，按字符串判市场会把单子送进错账户。这里按 venue 与
 * 市场键找到 executor，确保有一条 JSONL 执行会话，再把 `buildDockViews` 解析出的
 * provider ticket 画出来。提交走 `order.place` 的 ActionCall，和 Executor Session
 * 页面是同一条路。
 *
 * ticket 下面不再另画一套下单按钮：executor 的票据已经带提交按钮。底部改成
 * Executor Session dock 同款横向账户条，切换账户等于换一条执行会话。
 *
 * @module dsh-invest/client/chart/executor-ticket
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import type { AccountView, ActionCall, ExecutorSessionView } from 'dsh-invest-executor-api';
import type { ExecutorSessionCreateInput } from 'dsh-invest-executor-api';
import { ensureActionUiStyles, type ApprovalPolicy } from 'dsh-invest-executor-action-ui';
import { ensureTicketStyles } from 'dsh-invest-executor-ticket';
import {
  AccountStrip,
  buildDockViews,
  createSessionUiState,
  ensureSessionUiStyles,
  executorLabel,
  pendingApprovalOf,
  SessionApprovalComposer,
  translatorFor,
  type Translate,
} from 'dsh-invest-executor-session-ui';
import { createExecutorSession, decideExecutorSessionApproval, previewExecutorOrder, readExecutorOrderForm, readExecutorSessionView, setExecutorSessionApprovalPolicy, submitExecutorSessionAction } from '../executor-session-api.ts';
import type { TradingApi } from '../trading-api.ts';
import { getRequestWorkspace, getSessionId, subscribeSessionId, subscribeWorkspace } from '../session.ts';
import { LIVE_EXECUTOR_SESSION_ID } from '../../shared/session.ts';
import { executorMarketOf, matchingExecutors, type ExecutorMatch } from './executor-match.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import { marketOfKey } from '../../shared/invest/identity.ts';
import { createBookFeed } from '../executor-depth.ts';
import { sharedMarketStream } from './market-stream.ts';

/** 稳定复用：同一个 executor/账户在**同一个 agent session、同一个工作区**里只建一条手动会话。 */
const STORE_PREFIX = 'dsh-invest:chart-executor-session:';
const memoryStore = new Map<string, string>();

/**
 * 存储键：agent session + 工作区根 + executor/账户。
 *
 * 执行会话是工作区文件（`.dsh/invest/executor-sessions/...`），工作区 A 里记下的
 * 会话 id 在 B 的工作区根下不存在。只按 executor/账户做全局键时，切到 B 会拿 A
 * 的 id 去读，读侧只剩 404。会话 id 定身份、工作区根定文件位置，两者一起才是
 * 「这条手动会话在哪里」。
 * @param match - 图表上匹配到的执行器/账户。
 * @param sessionId - 当前 agent session id。
 * @param workspace - 当前 agent session 的工作区绝对路径。
 * @returns localStorage / 内存桶键。
 */
function storeKey(
  match: ExecutorMatch,
  sessionId: string | undefined,
  workspace: string | undefined,
): string {
  return `${STORE_PREFIX}${sessionId ?? ''}\u0000${workspace ?? ''}\u0000${match.executor.id}:${match.account?.id ?? 'paper'}`;
}

/**
 * 票据挂在哪段身份上：agent session + 工作区。
 *
 * 订阅它而不是只在挂载 effect 里读一次：图表页在切会话时可能原地复用，不重跑
 * 「取执行会话」就会把 A 的手动会话留在 B 的屏上。
 * @returns 可直接当 React 依赖键的字符串。
 */
function ticketIdentity(): string {
  return `${getSessionId() ?? ''}\u0000${getRequestWorkspace() ?? ''}`;
}

/** 会话 id 与工作区两个持有者合成一个订阅（选择器身份必须稳定）。 */
function subscribeTicketIdentity(listener: () => void): () => void {
  const offSession = subscribeSessionId(listener);
  const offWorkspace = subscribeWorkspace(listener);
  return () => {
    offSession();
    offWorkspace();
  };
}

/** 账户条里的选中键：executor 与 account 一起才唯一。 */
function accountKeyOf(match: ExecutorMatch): string {
  return `${match.executor.id}#${match.account?.id ?? 'paper'}`;
}

function pluginIdOf(match: ExecutorMatch): string {
  // 没有 venue 的只有裸 id（host 不给推导）；用整条 id 当展示名，别让标签只剩品种词。
  return match.executor.venue ?? match.executor.id;
}

function modeOf(match: ExecutorMatch): AccountView['mode'] {
  return match.account?.mode ?? match.executor.mode ?? match.executor.modes[0] ?? 'paper';
}

function venueOf(match: ExecutorMatch): string {
  return (match.executor.venue ?? '').trim().toLowerCase();
}

/**
 * 账户条只列图表同一市场的账户。
 *
 * `matchingExecutors` 的市场维度只排序不硬过滤（provider 可能只有一个执行器，
 * 硬过滤会让面板空着），但账户条是可点的：把反向合约混进现货图，用户点中就
 * 会拿错市场下单。先按图表声明的市场键精确收窄，再退到现货/衍生品同族；
 * 两者都匹配不到时保留原清单（旧行为）。
 *
 * 图表没有市场轴（单市场 venue）时不收窄 —— 那时没有「同一市场」可比，
 * 按形状猜一个反而会把对的那个账户藏起来。
 */
function matchesForChart(candidates: readonly ExecutorMatch[], market: string | undefined): readonly ExecutorMatch[] {
  if (candidates.length === 0 || market === undefined || market.trim() === '') return candidates;
  const exact = candidates.filter((entry) => entry.executor.marketType === market);
  if (exact.length > 0) return exact;
  const family = marketOfKey(market)?.family;
  if (family === undefined) return candidates;
  const hint = family === 'perp' || family === 'future' || family === 'option' ? 'perp' : 'spot';
  const same = candidates.filter((entry) => executorMarketOf(entry.executor) === hint);
  return same.length > 0 ? same : candidates;
}

function readStored(key: string): string | undefined {
  try {
    return globalThis.localStorage?.getItem(key) ?? memoryStore.get(key);
  } catch {
    return memoryStore.get(key);
  }
}

function writeStored(key: string, executorSessionId: string): void {
  memoryStore.set(key, executorSessionId);
  try {
    globalThis.localStorage?.setItem(key, executorSessionId);
  } catch {
    // 隐私模式：内存里复用即可。
  }
}

function newSessionId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `es_${uuid === undefined ? Math.random().toString(36).slice(2, 14) : uuid.replaceAll('-', '').slice(0, 12)}`;
}

function createInputOf(match: ExecutorMatch, executorSessionId: string): ExecutorSessionCreateInput {
  const executor = match.executor;
  const pluginId = executor.venue ?? '';
  const kind = executor.kind ?? executor.market ?? 'spot';
  const account = match.account;
  const mode = account === undefined ? 'paper' : (account.mode === 'testnet' ? 'testnet' : 'live');
  return {
    sessionId: executorSessionId,
    by: 'human',
    accounts: [{
      executorId: executor.id,
      pluginId,
      kind,
      mode,
      accountId: account?.id ?? `paper:${executorSessionId}:${executor.id.replaceAll(':', '-')}`,
      venue: pluginId,
      accountRef: account?.id ?? `paper:${executorSessionId}:${executor.id}`,
      ...(account === undefined ? { initialCash: 10_000 } : {}),
    }],
    scheduler: { kind: 'every', everyMs: 60_000 },
    riskMode: mode === 'paper' ? 'full-access' : 'human-approval',
  };
}

/**
 * 实盘账户的唯一落点：工作区的实盘会话（id `live`）。
 *
 * 实盘会话由资产页启动与接管；宿主拒绝带 live 账户的新会话，图表面板另建一条只会
 * 换来一句 HTTP 400。读不到/没在跑时给一条能照着做的说明，账户条仍可切到模拟账户。
 */
async function liveSessionFor(
  match: ExecutorMatch,
  text: (zh: string, en: string) => string,
): Promise<ExecutorSessionView> {
  let view: ExecutorSessionView;
  try {
    view = await readExecutorSessionView(LIVE_EXECUTOR_SESSION_ID);
  } catch {
    throw new Error(text(
      '实盘账户归实盘会话管理；先在资产页启动实盘会话，或改用模拟账户。',
      'Live accounts belong to the live session; start it from the asset page or switch to a paper account.',
    ));
  }
  if (!view.executors.some((entry) => entry.executorId === match.executor.id)) {
    throw new Error(text(
      '实盘会话里还没有这个账户；先在资产页重启实盘会话。',
      'The live session does not hold this account yet; restart it from the asset page.',
    ));
  }
  if (view.status !== 'running') {
    throw new Error(text(
      '实盘会话当前没有运行；先在资产页启动它。',
      'The live session is not running; start it from the asset page.',
    ));
  }
  return view;
}

/**
 * 找一条能渲染的会话：先读上次记下的 id；缺失/已停止就新建。
 *
 * @param match - 已匹配的 executor/账户。
 * @param text - 当前语言的两句短文案（错误说明用）。
 * @returns 新会话视图。
 */
async function ensureSession(
  match: ExecutorMatch,
  text: (zh: string, en: string) => string,
): Promise<ExecutorSessionView> {
  if (modeOf(match) === 'live') return liveSessionFor(match, text);
  // 在**调用时**读身份：会话 id/工作区可能晚于票据挂载到达，切会话后也会变。
  const key = storeKey(match, getSessionId(), getRequestWorkspace());
  const known = readStored(key);
  if (known !== undefined) {
    try {
      const view = await readExecutorSessionView(known);
      if (view.status !== 'stopped' && view.executors.some((entry) => entry.executorId === match.executor.id)) return view;
    } catch {
      // 旧 id 不在这个工作区/已被删；下面重建。
    }
  }
  const executorSessionId = newSessionId();
  const created = await createExecutorSession(createInputOf(match, executorSessionId));
  writeStored(key, created.executorSessionId);
  return created;
}

export interface ChartExecutorTicketProps {
  /** 图表（Vela）语言下的本地短句；chart 面板已有自己的文案函数。 */
  readonly text: (zh: string, en: string) => string;
  readonly api: TradingApi;
  readonly locale: 'zh' | 'en';
  /** 图表标的的结构化身份；面板只按它匹配执行器与填默认标的。 */
  readonly instrument: ChartInstrument;
  /** 账户条挂到面板底部（滚动区外）；为 undefined 时退回 ticket 内部。 */
  readonly accountsHost?: HTMLElement;
  /** ticket 是否接管了面板；false 时调用方保留旧表单。 */
  onActive?(active: boolean): void;
  onError?(message: string | undefined): void;
}

export function ChartExecutorTicket({ text, api, locale, instrument, accountsHost, onActive, onError }: ChartExecutorTicketProps): ReactElement {
  const { venue, market, ticker } = instrument;
  /** 本票据属于哪段 agent session/工作区；变了要重新取那一段自己的执行会话。 */
  const identity = useSyncExternalStore(subscribeTicketIdentity, ticketIdentity, ticketIdentity);
  const [matches, setMatches] = useState<readonly ExecutorMatch[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const [view, setView] = useState<ExecutorSessionView | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalError, setApprovalError] = useState<{ actionId: string; message: string } | undefined>(undefined);
  const [approvalPolicy, setApprovalPolicy] = useState<ApprovalPolicy>('auto-reject');
  const alive = useRef(true);
  const t: Translate = useMemo(() => translatorFor(locale), [locale]);

  useEffect(() => {
    ensureSessionUiStyles();
    ensureActionUiStyles();
    /* 图表没有会话页的那次注入；少了它票据只剩裸表单和一段纯文本盘口。 */
    ensureTicketStyles();
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  /*
   * 一次把这张图上能交易的 executor/账户都列出来，账户条才有得选；选中项决定
   * 用哪条会话。切换账户会新建/复用那一条，而不是在会话内部改账号。
   */
  useEffect(() => {
    let cancelled = false;
    setMatches([]);
    setSelectedKey(undefined);
    setView(undefined);
    setError(undefined);
    onActive?.(false);
    void (async () => {
      try {
        const [executors, state] = await Promise.all([api.listExecutors(), api.readState()]);
        if (cancelled) return;
        const candidates = matchesForChart(matchingExecutors(executors, state.accounts.items, { venue, ...(market === undefined ? {} : { market }) }), market);
        if (candidates.length === 0) {
          setError(text('这张图没有匹配的执行器', 'No executor matches this chart'));
          onError?.(text('这张图没有匹配的执行器', 'No executor matches this chart'));
          return;
        }
        setMatches(candidates);
        setSelectedKey(accountKeyOf(candidates[0]!));
        onError?.(undefined);
      } catch (caught) {
        if (cancelled) return;
        const message = caught instanceof Error ? caught.message : String(caught);
        setError(message);
        onError?.(message);
      }
    })();
    return () => { cancelled = true; };
  }, [api, venue, market, text]);

  const match = useMemo(
    () => selectedKey === undefined ? undefined : matches.find((entry) => accountKeyOf(entry) === selectedKey),
    [matches, selectedKey],
  );

  useEffect(() => {
    if (match === undefined) return undefined;
    let cancelled = false;
    setView(undefined);
    setError(undefined);
    setBusy(false);
    setApprovalBusy(false);
    setApprovalError(undefined);
    void ensureSession(match, text)
      .then((ensured) => {
        if (cancelled) return;
        setView(ensured);
        onError?.(undefined);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        const message = caught instanceof Error ? caught.message : String(caught);
        setError(message);
        onError?.(message);
      });
    return () => { cancelled = true; };
  }, [match, identity, text]);

  const viewId = view?.executorSessionId;
  useEffect(() => {
    if (viewId === undefined) return undefined;
    const timer = setInterval(() => {
      void readExecutorSessionView(viewId).then((next) => {
        if (!alive.current) return;
        /*
         * 3 秒一次只是兜底轮询:快照没前进时保留上一份引用,票据(含输入框与
         * 开平仓表格)就不用每个周期重渲染一次。
         */
        setView((previous) => previous !== undefined && previous.asOfSeq === next.asOfSeq && previous.status === next.status
          ? previous
          : next);
      }).catch(() => { /* 保留上一帧 */ });
    }, 3_000);
    return () => { clearInterval(timer); };
  }, [viewId]);

  /* 首屏快照与推送共用同一条查询（与执行会话页同一个实现）。 */
  const bookFeed = useMemo(() => createBookFeed(sharedMarketStream()), []);
  const seed = useMemo(() => {
    if (match === undefined) return undefined;
    return {
      executorId: match.executor.id,
      /*
       * 交易面默认标的用图表自己的 ticker，**不**在这里拼 base/quote：执行器认哪种
       * 写法由它自己的 instrument 清单回答（`buildDockViews` 会按清单归一匹配）。
       */
      instrument: ticker,
      side: 'buy' as const,
      type: 'limit' as const,
      qty: '',
      nonce: Date.now(),
    };
  }, [ticker, match?.executor.id]);

  const refresh = async (): Promise<void> => {
    if (viewId === undefined) return;
    try {
      const next = await readExecutorSessionView(viewId);
      if (alive.current) setView(next);
    } catch {
      // 保留上一帧；下一轮轮询再试。
    }
  };

  const submit = (call: ActionCall): void => {
    if (viewId === undefined || busy) return;
    setBusy(true);
    setError(undefined);
    void submitExecutorSessionAction(viewId, call)
      .then(() => refresh())
      .catch((caught: unknown) => {
        const message = caught instanceof Error ? caught.message : String(caught);
        if (alive.current) { setError(message); onError?.(message); }
      })
      .finally(() => { if (alive.current) setBusy(false); });
  };

  const ui = view !== undefined && match !== undefined
    ? {
      ...createSessionUiState({
        executorIds: [match.executor.id],
        ...(match.account === undefined ? {} : { accountIds: [match.account.id] }),
      }),
      collapsed: false,
    }
    : undefined;
  const pending = view !== undefined && ui !== undefined ? pendingApprovalOf(view, ui) : [];
  const surfaceView = view;
  const dock = surfaceView !== undefined && ui !== undefined && seed !== undefined
    ? buildDockViews({
      t,
      view: surfaceView,
      ui,
      onSubmitTicket: submit,
      ticketSeed: seed,
      /* 图表里的下单面板和会话页一样有盘口；少了这一对，ticket 的盘口整块不出现。 */
      loadBook: bookFeed.loadBook,
      subscribeBook: bookFeed.subscribeBook,
      loadOrderForm: (accountId, ticker) => viewId === undefined
        ? Promise.resolve(null)
        : readExecutorOrderForm(viewId, { accountId, ticker }).then((read) => read.form),
      loadOrderPreview: (request) => viewId === undefined
        ? Promise.resolve(null)
        : previewExecutorOrder(viewId, request).then((read) => read.preview),
    })
    : undefined;
  const decide = (actionId: string, outcome: 'approved' | 'rejected'): void => {
    if (viewId === undefined) return;
    setApprovalError(undefined);
    setApprovalBusy(true);
    void decideExecutorSessionApproval(viewId, actionId, outcome).then(() => refresh()).catch((caught: unknown) => {
      const message = caught instanceof Error ? caught.message : String(caught);
      /* 决定失败留在卡里重试；不要换成整张图表的错误页。 */
      if (alive.current) setApprovalError({ actionId, message });
    }).finally(() => { if (alive.current) setApprovalBusy(false); });
  };
  const changePolicy = (actionId: string, next: ApprovalPolicy): void => {
    if (viewId === undefined) return;
    setApprovalError(undefined);
    void setExecutorSessionApprovalPolicy(viewId, actionId, next).then(() => {
      if (!alive.current) return;
      setApprovalPolicy(next);
      return refresh();
    }).catch((caught: unknown) => {
      const message = caught instanceof Error ? caught.message : String(caught);
      if (alive.current) setApprovalError({ actionId, message });
    });
  };

  /*
   * 切换账户要立刻把上一份 view 摘掉：否则 dock 会拿旧会话的能力去配新 executor，
   * 中间闪一帧「没有票据」的旧表单。
   */
  const selectAccount = (id: string): void => {
    if (id === selectedKey) return;
    setView(undefined);
    setError(undefined);
    setSelectedKey(id);
  };

  const accounts = useMemo<readonly AccountView[]>(() => {
    const sessionAccount = view?.accounts[0];
    return matches.map((entry) => {
      const selected = accountKeyOf(entry) === selectedKey;
      return {
        accountId: accountKeyOf(entry),
        executorId: entry.executor.id,
        label: entry.account?.label ?? executorLabel(t, {
          pluginId: pluginIdOf(entry),
          kind: entry.executor.kind ?? entry.executor.market ?? 'spot',
        }),
        mode: modeOf(entry),
        venue: venueOf(entry),
        equity: selected ? sessionAccount?.equity ?? null : null,
        currency: selected ? sessionAccount?.currency ?? null : null,
      };
    });
  }, [matches, selectedKey, view, t]);

  const active = matches.length > 0
    && (view === undefined || pending.length > 0 || dock?.orderKind === 'ticket');
  useEffect(() => {
    onActive?.(active);
  }, [active, onActive]);

  const accountsStrip = accounts.length === 0 ? null : (
    <div className="dsh-invest-chart-executor-accounts" data-chart-executor-accounts>
      <AccountStrip
        t={t}
        accounts={accounts}
        mode="single"
        label={t('executor.dock.accountOrder')}
        selected={selectedKey === undefined ? [] : [selectedKey]}
        onSelect={selectAccount}
      />
    </div>
  );

  return (
    <div className="dsh-invest-chart-executor-ticket" data-chart-executor-ticket data-executor-id={match?.executor.id}>
      {error === undefined ? null : <p className="dsh-invest-chart-executor-ticket-error" role="alert">{error}</p>}
      {pending.length > 0 ? (
        <SessionApprovalComposer
          t={t}
          approvals={pending}
          view={view}
          busy={approvalBusy}
          {...(approvalError === undefined ? {} : { error: approvalError })}
          policy={approvalPolicy}
          onDecide={decide}
          onPolicyChange={changePolicy}
        />
      ) : dock === undefined ? (
        error === undefined ? <p className="dsh-invest-chart-executor-ticket-status" role="status">{text('正在准备执行器…', 'Preparing executor…')}</p> : null
      ) : dock.order}
      {accountsStrip === null ? null : accountsHost === undefined ? accountsStrip : createPortal(accountsStrip, accountsHost)}
    </div>
  );
}
