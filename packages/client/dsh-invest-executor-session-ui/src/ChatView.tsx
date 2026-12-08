// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActivityEventView, ExecutorSessionView } from 'dsh-invest-executor-api';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { buildChatRows, reasonText, turnCauseOf, type ChatRow } from './chat-row-model.ts';
import { buildConversationRowSet } from './conversation-rows.ts';
export { buildChatRows, type ChatField, type ChatFill, type ChatPriority, type ChatRow, type ChatTone } from './chat-row-model.ts';
export type ChatHistoryStatus = 'idle' | 'loading' | 'pendingConsumption' | 'error';

export interface ChatHistoryView {
  readonly activity: readonly ActivityEventView[];
  readonly firstSeq: number;
  readonly hasMore: boolean;
  readonly totalEvents: number;
  readonly loadedEvents: number;
  readonly historyWasPartial?: boolean;
  readonly status: ChatHistoryStatus;
  readonly error?: string;
  loadOlder(options?: { deferConsumption?: boolean }): Promise<void>;
  loadThrough(targetSeq: number): Promise<void>;
  consumeOlder(): boolean;
  retry(): Promise<void>;
}

export interface ChatViewProps {
  readonly t?: Translate;
  readonly view: ExecutorSessionView;
  readonly mode: ChatMode;
  onMode(mode: ChatMode): void;
  readonly pageSize?: number;
  readonly selectedAccountIds?: readonly string[];
  /** Host-backed window; absent only for legacy/local surfaces. */
  readonly chatHistory?: ChatHistoryView;
  /** Conversation-core snapshot; absent only while the page is still booting. */
  readonly conversation?: ExecutorConversationSnapshot;
  /** 完成轮次何时收起；默认一关就收。 */
  readonly collapseTiming?: CollapseTiming;
  onFocusApproval?(): void;
  onOpenDock?(tab: 'order' | 'positions' | 'orders'): void;
  onOpenAgentSession?(sessionId: string): void;
}



/** SSR（测试里的 renderToStaticMarkup）没有 layout 阶段；退回 useEffect 避免警告。 */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
import type { ChatMode, CollapseTiming } from './state.ts';
import { captureChatAnchor, HISTORY_SAMPLE_MS, restoreChatAnchor, shouldPrefetchHistory, type ChatAnchor } from './chat-history-scroll.ts';
import { readChatScrollPosition, saveChatScrollPosition } from './chat-scroll-memory.ts';
import { nextTurnNavIndex, turnNavWindow } from './turn-navigator.ts';
import { buildTurnFolds, foldCategoryOfKind, isGroupOpen, isTurnOpen, reduceFoldState, stableGroupKeys, type ChatFoldCategory, type ChatTurnFold, type ChatProcessGroup, type FoldState } from './chat-fold.ts';
import type { ExecutorChatNode, ExecutorConversationSnapshot, ExecutorNodeStore } from './conversation-core/index.ts';
import { resolveExecutorNodeRenderer } from './conversation-core/index.ts';
import { NodeSeat } from './node-seat.tsx';
import { ChatRowView } from './chat-row-view.tsx';
import { ChatTurnHeader } from './chat-turn-header.tsx';
import { ChatSessionIntro } from './chat-session-intro.tsx';
import { ChatDockActionsProvider } from './chat-dock-actions.tsx';
import { ChatAgentActionsProvider } from './chat-agent-actions.tsx';
import './executor-node-renderers.tsx';

/**
 * 收起轮次里每一行的容器。同一个元素在轮次展开后只是摘掉 hidden，所以浏览器
 * 查找命中的那个节点不会被重挂载；hidden="until-found" 不能写成 React 的
 * hidden prop（它会被规范化成 hidden=""），只能直接写属性。
 */
function ChatRowSlot({ hidden, foldKey, turnKey, groupKey, children }: {
  readonly hidden: boolean;
  /** Disclosure state key (`turn:<n>`)，beforematch 打开轮次时用它。 */
  readonly foldKey: string;
  readonly turnKey: string;
  readonly groupKey: string;
  readonly children: ReactNode;
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useIsomorphicLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    if (hidden) element.setAttribute('hidden', 'until-found');
    else element.removeAttribute('hidden');
  }, [hidden]);
  return (
    <div
      ref={ref}
      className="dsh-invest-executor-session-chat-row-slot"
      data-chat-row-slot
      data-chat-turn-key={foldKey}
      data-chat-row-turn={turnKey}
      data-chat-row-group={groupKey}
      /* SSR/静态截图也要真的收起；挂载后再升级成 hidden="until-found"（可被浏览器查找命中）。 */
      hidden={hidden || undefined}
      tabIndex={-1}
    >{children}</div>
  );
}

function isBubbleRow(row: ChatRow): boolean {
  return row.kind === 'user' || row.kind === 'agent' || row.kind === 'venue' || row.kind === 'reconcile' || row.kind === 'approval';
}

/**
 * 折叠判据照设计稿：平衡只折低优先级和普通系统过程；精简除 high 外全折。
 * turn 与审批线程是导航/审计锚点，任何模式都不折。
 */
function shouldFold(row: ChatRow, mode: ChatMode): boolean {
  if (row.kind === 'turn' || row.kind === 'approval') return false;
  if (mode === 'detailed') return false;
  if (mode === 'compact') return row.priority !== 'high';
  if (row.priority === 'low') return true;
  return !isBubbleRow(row) && row.priority === 'normal';
}

type ChatRowGroup =
  | { readonly kind: 'row'; readonly row: ChatRow }
  | { readonly kind: 'fold'; readonly key: string; readonly rows: readonly ChatRow[] };

function groupRows(rows: readonly ChatRow[], mode: ChatMode): readonly ChatRowGroup[] {
  if (mode === 'detailed') return rows.map((row) => ({ kind: 'row', row }));
  const groups: ChatRowGroup[] = [];
  let pending: ChatRow[] = [];
  const flush = (): void => {
    if (pending.length === 0) return;
    groups.push({ kind: 'fold', key: `fold:${pending[0]!.id}`, rows: pending });
    pending = [];
  };
  for (const row of rows) {
    if (shouldFold(row, mode)) pending.push(row);
    else {
      flush();
      groups.push({ kind: 'row', row });
    }
  }
  flush();
  return groups;
}

/** 折叠控件在轮次开始处，所以归属也从开始往后标注。 */
function annotateTurnKeys(rows: readonly ChatRow[]): ChatRow[] {
  const annotated = [...rows];
  let current: string | undefined;
  for (let index = 0; index < annotated.length; index += 1) {
    const row = annotated[index]!;
    if (row.kind === 'turn' && row.turnKey !== undefined) {
      current = row.turnKey;
      continue;
    }
    if (current !== undefined && row.turnKey === undefined) annotated[index] = { ...row, turnKey: current };
  }
  return annotated;
}

const FOLD_CATEGORY_KEY: Readonly<Record<string, string>> = {
  market: 'executor.chat.foldCategory.market',
  order: 'executor.chat.foldCategory.order',
  fill: 'executor.chat.foldCategory.fill',
  account: 'executor.chat.foldCategory.account',
  agent: 'executor.chat.foldCategory.agent',
  system: 'executor.chat.foldCategory.system',
  executor: 'executor.chat.foldCategory.executor',
  error: 'executor.chat.foldCategory.error',
  reconcile: 'executor.chat.foldCategory.reconcile',
  risk: 'executor.chat.foldCategory.risk',
};

function ChatHistoryControl({ t, history, onMore, edgeRef, held }: {
  readonly t: Translate;
  readonly history: ChatHistoryView;
  onMore(): void;
  edgeRef?: RefObject<HTMLDivElement | null>;
  held: boolean;
}): ReactElement {
  const state = history.status === 'loading' ? 'loading'
    : history.status === 'pendingConsumption' ? (held ? 'more' : 'processing')
      : history.status === 'error' ? 'error'
        : history.hasMore ? 'more' : 'start';
  const label = state === 'loading' ? t('executor.chat.history.loading')
    : state === 'processing' ? t('executor.chat.history.processing')
      : state === 'error' ? t('executor.chat.history.error')
        : state === 'start' ? t('executor.chat.history.start', { total: history.totalEvents })
          : t('executor.chat.history.more', { loaded: history.loadedEvents, total: history.totalEvents });
  return (
    <div ref={edgeRef} className="dsh-invest-executor-session-chat-history" data-chat-history={state}>
      <button
        type="button"
        disabled={state === 'start' || state === 'loading'}
        onClick={() => {
          if (state === 'error') void history.retry();
          else if (state === 'processing') history.consumeOlder();
          else if (state === 'more') onMore();
        }}
      >
        {state === 'loading' ? <span className="dsh-invest-executor-session-load-dot is-spinning" aria-hidden="true" /> : null}
        <span>{label}</span>
      </button>
    </div>
  );
}

/** 进行中轮次的计时行；1s 定时器只挂在这一行，不重绘整片对话。 */
function formatRunningTimer(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1_000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function ChatRunningRow({ t, startTime }: {
  readonly t: Translate;
  readonly startTime: number;
}): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); }, 1_000);
    return () => { window.clearInterval(timer); };
  }, []);
  return (
    <div className="dsh-invest-executor-session-chat-running" data-chat-running>
      <span className="dsh-invest-executor-session-chat-running-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 3a9 9 0 1 0 9 9" /><path d="M12 3a9 9 0 0 1 9 9" opacity=".28" /></svg>
      </span>
      <span>{t('executor.chat.live.running')}</span>
      <span className="dsh-invest-executor-session-chat-running-timer">{formatRunningTimer(Math.max(0, now - startTime))}</span>
    </div>
  );
}

export function ChatView({ t = LOCAL_TRANSLATE, view, mode, pageSize = 8, selectedAccountIds = [], chatHistory, conversation, collapseTiming = 'completion', onFocusApproval, onOpenDock, onOpenAgentSession }: ChatViewProps): ReactElement {
  const remote = chatHistory !== undefined;
  const conversationRows = conversation === undefined ? undefined : buildConversationRowSet({ view, t, selectedAccountIds, activity: chatHistory?.activity ?? view.activity, conversation });
  const rawRows = conversationRows?.rows ?? buildChatRows(view, t, selectedAccountIds, chatHistory?.activity ?? view.activity);
  const introTitles = new Set([
    t('executor.chat.session.created'),
    t('executor.chat.session.running'),
    t('executor.chat.clock.started'),
    t('executor.chat.status.running'),
  ]);
  /*
   * 审批行按投影时间落在某一轮里；给它补 turnKey，收起该轮时它才不会单独留在
   * 正文里（设计稿的 stop 只有轮次头，撤回回执随轮次一起收）。
   */
  const turnEndTime = new Map<number, number>();
  for (const turn of view.turns ?? []) {
    const end = turn.endSeq === undefined ? undefined : (chatHistory?.activity ?? view.activity ?? []).find((entry) => entry.seq === turn.endSeq);
    if (end !== undefined) turnEndTime.set(turn.turn, end.time);
  }
  const rows = rawRows
    .filter((row) => !introTitles.has(row.title))
    .map((row) => {
      if (row.kind !== 'approval') return row;
      /*
       * 人工裁决发生在决策之前：操作者卡排在对应的动作/决策卡前面，
       * 与设计稿的「批准 → 执行器下单」顺序一致。超时/撤回仍落在决策之后。
       */
      const approvalView = row.actionId === undefined ? undefined : view.approvals.find((entry) => entry.actionId === row.actionId);
      const decidedByHuman = approvalView?.outcome === 'approved'
        || (approvalView?.outcome === 'rejected' && approvalView.decisionSource !== 'timeout' && approvalView.decisionSource !== 'withdrawn');
      const actionRow = decidedByHuman && row.actionId !== undefined
        ? rawRows.find((entry) => entry.actionId === row.actionId && entry.id !== row.id && (entry.kind === 'agent' || entry.kind === 'executor'))
        : undefined;
      const stamped = actionRow === undefined ? row : { ...row, time: actionRow.time - 1 };
      if (stamped.turnKey !== undefined) return stamped;
      const turn = (conversation?.turns ?? view.turns ?? []).find((entry) => stamped.time >= entry.time && stamped.time <= (turnEndTime.get(entry.turn) ?? Number.POSITIVE_INFINITY));
      return turn === undefined ? stamped : { ...stamped, turnKey: String(turn.turn) };
    })
    /* 时间被改写后重排，操作者卡才会真的落在决策卡上面。 */
    .sort((left, right) => left.time - right.time || left.id.localeCompare(right.id));
  const nodeRows = conversationRows?.nodeRows ?? new Map<string, ChatRow>();
  const rowNodeKey = conversationRows?.rowNodeKey ?? new Map<string, string>();
  const [unread, setUnread] = useState(0);
  const pointerHeld = useRef(false);
  const historyTimer = useRef<number | null>(null);
  const anchor = useRef<ChatAnchor | null>(null);
  const previousLastSeq = useRef(chatHistory?.activity.at(-1)?.seq ?? 0);
  const previousFirstSeq = useRef(chatHistory?.firstSeq ?? 0);
  const didInitialScroll = useRef(false);
  const [following, setFollowing] = useState(true);
  const [historyHeld, setHistoryHeld] = useState(false);
  const [activeTurn, setActiveTurn] = useState<number | null>(null);
  const [jumpingTurn, setJumpingTurn] = useState<number | null>(null);
  const [previewTurn, setPreviewTurn] = useState<number | null>(null);
  const historyEdge = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const scroll = useRef<HTMLElement>(null);
  /** 用户停在底部时跟新;翻历史时不要把他拽回去。 */
  const stickToBottom = useRef(true);
  /** 加载更早时记住 (scrollHeight, scrollTop)，渲染后把锚点放回同一处。 */
  const pendingAnchor = useRef<{ readonly height: number; readonly top: number } | null>(null);
  /** 程序性滚动（贴底 / 恢复锚点）落地前不触发「到顶加载」。 */
  const skipScrollUntil = useRef(0);
  /** 一次只放一页：IntersectionObserver 与 scroll 事件可能同帧触发。 */
  const loadingEarlier = useRef(false);
  const topSentinel = useRef<HTMLDivElement>(null);
  const loadEarlierRef = useRef<() => void>(() => {});
  const accountKey = selectedAccountIds.join('\u0000');
  useEffect(() => {
    if (remote) return;
    pendingAnchor.current = null;
    setVisibleCount(pageSize);
    stickToBottom.current = true;
  }, [mode, pageSize, accountKey, remote]);
  const visible = remote ? rows : rows.slice(-visibleCount);
  /* 播报只报错误行：整轮结束由折叠 effect 负责，running/计时一律不播。 */
  const badRowSignature = rows.filter((row) => row.priority === 'high' && row.tone === 'bad').map((row) => row.id).join('|');
  useEffect(() => {
    const bad = new Set(badRowSignature === '' ? [] : badRowSignature.split('|'));
    const fresh = [...bad].some((id) => !previousBadRows.current.has(id));
    previousBadRows.current = bad;
    if (fresh) setAnnouncement(t('executor.chat.announce.error'));
  }, [badRowSignature]);
  const lastVisibleId = visible.at(-1)?.id;
  const turnOutline = conversation?.turns ?? view.turns ?? [];
  const jumpToTurn = async (turn: number, anchorSeq: number): Promise<void> => {
    const node = scroll.current;
    if (node === null) return;
    const find = (): HTMLElement | null => node.querySelector<HTMLElement>(`[data-chat-turn-key="${turn}"]`);
    let row = find();
    if (row === null && chatHistory !== undefined) {
      setJumpingTurn(turn);
      await chatHistory.loadThrough(anchorSeq);
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { resolve(); });
        else window.setTimeout(resolve, 0);
      });
      row = find();
    }
    if (row !== null) {
      skipScrollUntil.current = Date.now() + 80;
      stickToBottom.current = false;
      setFollowing(false);
      setUnread(0);
      node.scrollTop = Math.max(0, node.scrollTop + row.getBoundingClientRect().top - node.getBoundingClientRect().top - 24);
      setActiveTurn(turn);
    }
    setJumpingTurn(null);
  };
  const loadEarlier = (defer = false): void => {
    if (remote) {
      const node = scroll.current;
      anchor.current = node === null ? null : captureChatAnchor(node);
      void chatHistory.loadOlder({ deferConsumption: defer && pointerHeld.current });
      return;
    }
    if (loadingEarlier.current || visibleCount >= rows.length) return;
    loadingEarlier.current = true;
    const node = scroll.current;
    if (node !== null) pendingAnchor.current = { height: node.scrollHeight, top: node.scrollTop };
    setVisibleCount((count) => Math.min(rows.length, count + pageSize));
  };
  loadEarlierRef.current = loadEarlier;
  useIsomorphicLayoutEffect(() => {
    const node = scroll.current;
    const anchor = pendingAnchor.current;
    if (node === null || anchor === null) {
      loadingEarlier.current = false;
      return;
    }
    pendingAnchor.current = null;
    skipScrollUntil.current = Date.now() + 80;
    node.scrollTop = node.scrollHeight - anchor.height + anchor.top;
    loadingEarlier.current = false;
  }, [visibleCount]);
  useEffect(() => {
    const node = scroll.current;
    if (node !== null && stickToBottom.current) {
      skipScrollUntil.current = Date.now() + 80;
      node.scrollTop = node.scrollHeight;
    }
  }, [lastVisibleId, visibleCount, mode, accountKey]);
  /*
   * 向上翻的预加载：顶部哨兵进入滚动口 160px 就放一页。scroll 事件是
   * 不支持 IntersectionObserver 时的后备；两者共用 loadingEarlier 单飞。
   */
  useEffect(() => {
    if (remote) return undefined;
    const root = scroll.current;
    const target = topSentinel.current;
    if (root === null || target === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadEarlierRef.current();
    }, { root, rootMargin: '160px 0px 0px 0px', threshold: 0 });
    observer.observe(target);
    return () => { observer.disconnect(); };
  }, [remote]);
  /*
   * 首屏不足一屏时没有滚动可触发；补到刚好溢出，别把用户留在
   * 「按钮在、但滚不动」的状态。jsdom 没有布局（clientHeight=0），跳过。
   */
  useEffect(() => {
    if (remote) return undefined;
    const node = scroll.current;
    if (node === null || node.clientHeight === 0) return undefined;
    if (visibleCount >= rows.length || node.scrollHeight > node.clientHeight + 1) return undefined;
    const timer = window.setTimeout(() => { loadEarlierRef.current(); }, 16);
    return () => { window.clearTimeout(timer); };
  }, [visibleCount, rows.length, remote]);
  useEffect(() => {
    if (!remote) return undefined;
    const down = (): void => { pointerHeld.current = true; setHistoryHeld(true); };
    const up = (): void => {
      pointerHeld.current = false;
      setHistoryHeld(false);
    };
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('touchstart', down, { passive: true });
    window.addEventListener('touchend', up, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('touchstart', down);
      window.removeEventListener('touchend', up);
    };
  }, [remote, chatHistory]);
  useEffect(() => {
    if (!remote || chatHistory === undefined || chatHistory.status !== 'pendingConsumption' || historyHeld) return;
    const frame = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => { if (!pointerHeld.current) chatHistory.consumeOlder(); })
      : window.setTimeout(() => { if (!pointerHeld.current) chatHistory.consumeOlder(); }, 0);
    return () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      else window.clearTimeout(frame);
    };
  }, [remote, chatHistory?.status, chatHistory, historyHeld]);
  useEffect(() => {
    const node = scroll.current;
    if (remote && chatHistory !== undefined && node !== null && anchor.current !== null && chatHistory.firstSeq !== previousFirstSeq.current) {
      restoreChatAnchor(node, anchor.current);
      anchor.current = null;
    }
    previousFirstSeq.current = chatHistory?.firstSeq ?? 0;
  }, [remote, chatHistory?.firstSeq, chatHistory]);
  useEffect(() => {
    const last = chatHistory?.activity.at(-1)?.seq ?? 0;
    const previous = previousLastSeq.current;
    previousLastSeq.current = last;
    if (!remote || last <= previous) return;
    const delta = Math.max(1, last - previous);
    if (stickToBottom.current) { setUnread(0); return; }
    setUnread((count) => count + delta);
  }, [remote, chatHistory?.activity]);
  const [foldState, setFoldState] = useState<FoldState>({ turns: {}, groups: {} });
  const [closingTurns, setClosingTurns] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState('');
  /** `next-input`：已结束但还展开着的轮次（fold key）；下一轮开始时才收起。 */
  const [deferredClosures, setDeferredClosures] = useState<ReadonlySet<string>>(new Set());
  const previousBadRows = useRef<ReadonlySet<string>>(new Set());
  const lastFocused = useRef<Element | null>(null);
  const annotated = conversation !== undefined ? [...visible] : annotateTurnKeys(visible);
  const turnStatus = new Map((conversation?.turns ?? []).map((turn) => [turn.turn, turn.status]));
  const turnOutcome = new Map<number, 'stopped' | 'failed' | 'reconcile'>();
  for (const event of [...(chatHistory?.activity ?? []), ...(view.activity ?? [])]) {
    if (event.type !== 'session/stopped' && event.type !== 'session/failed') continue;
    const raw = (event.data as Record<string, unknown>)['turn'];
    const turn = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isInteger(turn) && turn > 0) turnOutcome.set(turn, event.type === 'session/stopped' ? 'stopped' : 'failed');
  }
  const lastTurn = conversation?.turns.at(-1)?.turn ?? view.turns?.at(-1)?.turn;
  if (lastTurn !== undefined) {
    if ((view.status === 'stopped' || view.status === 'failed') && !turnOutcome.has(lastTurn)) turnOutcome.set(lastTurn, view.status);
    else if (view.reconcile.some((entry) => entry.status === 'drift') && !turnOutcome.has(lastTurn)) turnOutcome.set(lastTurn, 'reconcile');
  }
  const fallbackOutcome = [...turnOutcome.values()].at(-1);
  const pending = {
    approvals: view.approvals.filter((entry) => entry.outcome === undefined).length,
    reconciles: view.reconcile.filter((entry) => entry.status === 'drift').length,
  };
  /*
   * 设计稿把已完成的轮次再分两档：只有例行对账/成交的收起来，读一遍才能放心的
   * （有下单、审批、风控、对账差异）保持展开。这比只看 open/closed 更接近
   * 「用户是否需要看这一轮」，`attention` 由轮次区间里的事件类型决定。
   */
  const attentionTurns = new Set<number>();
  if (conversation !== undefined) {
    const entries = chatHistory?.activity ?? view.activity ?? [];
    for (const turn of conversation.turns) {
      const end = turn.endSeq ?? Number.MAX_SAFE_INTEGER;
      const needs = entries.some((entry) => {
        if (entry.seq < turn.turnSeq || entry.seq > end) return false;
        if (entry.type === 'action/call' || entry.type.startsWith('order/') || entry.type.startsWith('approval/') || entry.type === 'risk/assess') return true;
        if (entry.type !== 'reconcile/drift') return false;
        const data = entry.data !== null && typeof entry.data === 'object' && !Array.isArray(entry.data)
          ? entry.data as Record<string, unknown>
          : {};
        return data['decision'] === 'halt' || data['decision'] === 'escalate';
      });
      if (needs) attentionTurns.add(turn.turn);
    }
  }
  const lastConversationTurn = conversation?.turns.at(-1)?.turn;
  const conversationFolds: ChatTurnFold[] = conversation === undefined ? [] : conversation.groups.turns.flatMap((turn) => {
    const controlKey = turn.controlKey;
    const control = controlKey === null ? undefined : nodeRows.get(controlKey);
    if (control === undefined) return [];
    /* 只有进行中与正常完成的轮次可折；失败/中断留全文（ui-chat 的 turnProcessAlwaysOpen）。 */
    const collapsible = mode !== 'detailed'
      && (turnStatus.get(turn.turn) === 'open' || turnStatus.get(turn.turn) === 'closed');
    const attention = attentionTurns.has(turn.turn) && !(view.status === 'stopped' && turn.turn === lastConversationTurn);
    const groups: ChatProcessGroup[] = turn.groups.map((group) => ({
      key: group.key,
      rows: group.members.flatMap((key) => { const row = nodeRows.get(key); return row === undefined ? [] : [row]; }),
      nodeKeys: group.members,
      categories: (() => {
        const counts = new Map<ChatFoldCategory, number>();
        for (const member of group.members) {
          const node = conversation.nodes.get(member);
          if (node === undefined || !nodeRows.has(member)) continue;
          const category = foldCategoryOfKind(node.kind);
          counts.set(category, (counts.get(category) ?? 0) + 1);
        }
        return [...counts.entries()].map(([category, count]) => ({ category, count }));
      })(),
    })).filter((group) => group.rows.length > 0);
    return [{
      key: `turn:${turn.turn}`,
      turnKey: String(turn.turn),
      turn: turn.turn,
      control,
      closed: collapsible && turn.closed && !attention,
      collapsible,
      groups,
    }];
  });
  const folds = conversation !== undefined ? conversationFolds : buildTurnFolds(annotated, mode);
  const foldSignature = folds.map((fold) => `${fold.turnKey}:${fold.closed ? 'closed' : 'open'}:${fold.groups.map((group) => group.rows.map((row) => row.id).join(',')).join('|')}`).join(';');
  /** 展示上是否算打开：`next-input` 把已结束的轮次继续当打开的。 */
  const foldIsOpen = (fold: ChatTurnFold): boolean => deferredClosures.has(fold.key) || isTurnOpen(foldState, fold.key, fold.closed);
  const previousFolds = useRef<readonly ChatTurnFold[]>([]);
  useEffect(() => {
    const aliases = stableGroupKeys(previousFolds.current, folds);
    if (aliases.size > 0) {
      setFoldState((state) => {
        const groups = { ...state.groups };
        for (const [next, previous] of aliases) {
          if (groups[previous] !== undefined && groups[next] === undefined) groups[next] = groups[previous]!;
        }
        return { ...state, groups };
      });
    }
    previousFolds.current = folds;
  }, [foldSignature]);
  /*
   * 完成只认轮次控制行的 `turnClosed` false→true：用「当前是否打开」会把用户
   * 手动收起的进行中轮次误判成刚完成（next-input 下还会把它重新弹开）。
   */
  const turnCompletion = rows
    .filter((row) => row.kind === 'turn' && row.turnKey !== undefined && row.turnHeader !== true)
    .map((row) => [row.turnKey!, row.turnClosed === true ? row.turnReason ?? 'closed' : 'open'] as const);
  const turnCompletionSignature = turnCompletion.map(([key, status]) => `${key}:${status}`).join(';');
  const previousTurnCompletion = useRef<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    const current = new Map(turnCompletion);
    const previous = previousTurnCompletion.current;
    previousTurnCompletion.current = current;
    if (previous === null) return undefined;
    const done = [...current.entries()]
      .filter(([key, status]) => status !== 'open' && previous.get(key) === 'open'
        && status !== 'error' && status !== 'failed' && status !== 'aborted' && status !== 'interrupted')
      .map(([key]) => key);
    if (done.length === 0) return undefined;
    const foldOf = (key: string): ChatTurnFold | undefined => folds.find((fold) => fold.turnKey === key);
    const focusedGroup = lastFocused.current?.closest?.('[data-chat-fold]');
    const focusedKey = focusedGroup?.getAttribute('data-chat-anchor-key');
    const focusedFold = focusedKey === undefined ? undefined
      : folds.find((fold) => fold.groups.some((group) => `fold:${group.key}` === focusedKey));
    if (focusedFold !== undefined && done.includes(focusedFold.turnKey)) {
      setFoldState((state) => ({ ...state, turns: { ...state.turns, [focusedFold.key]: true } }));
      return undefined;
    }
    const firstFold = foldOf(done[0]!);
    const firstTurn = firstFold?.turn
      ?? rows.find((row) => row.kind === 'turn' && row.turnKey === done[0] && row.turnHeader !== true)?.turnNumber
      ?? 0;
    setAnnouncement(t('executor.chat.announce.turnDone', { turn: firstTurn }));
    /* 用户已经手动收起的轮次不再参与自动收起，否则 next-input 会把它重新展开。 */
    const toClose = done
      .filter((key) => foldOf(key)?.collapsible === true && foldState.turns[foldOf(key)!.key] !== false)
      .map((key) => foldOf(key)!.key);
    if (toClose.length === 0) return undefined;
    if (collapseTiming === 'next-input') {
      setDeferredClosures((previous) => new Set([...previous, ...toClose]));
      return undefined;
    }
    setClosingTurns(new Set(toClose));
    const timer = window.setTimeout(() => { setClosingTurns(new Set()); }, 210);
    return () => { window.clearTimeout(timer); };
  }, [foldSignature, foldState.turns, turnCompletionSignature]);
  /* `next-input`：一旦新一轮出现，把等着的已完成轮次按普通动画收起。 */
  const previousOpenFolds = useRef<ReadonlySet<string> | null>(null);
  const deferredTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (deferredTimer.current !== null) window.clearTimeout(deferredTimer.current);
  }, []);
  useEffect(() => {
    const openKeys = new Set(folds.filter((fold) => !fold.closed).map((fold) => fold.key));
    const previous = previousOpenFolds.current;
    previousOpenFolds.current = openKeys;
    if (previous === null || deferredClosures.size === 0) return;
    if (![...openKeys].some((key) => !previous.has(key))) return;
    const keys = [...deferredClosures];
    setDeferredClosures(new Set());
    setClosingTurns(new Set(keys));
    /* 这个 effect 自己会因 deferredClosures 变化重跑，所以定时器不能挂在它的 cleanup 上。 */
    if (deferredTimer.current !== null) window.clearTimeout(deferredTimer.current);
    deferredTimer.current = window.setTimeout(() => {
      deferredTimer.current = null;
      setClosingTurns(new Set());
    }, 210);
  }, [foldSignature, deferredClosures]);
  /*
   * 收起轮次的行带 hidden="until-found"：浏览器查找命中它时派发 beforematch，
   * 我们把命中行所在的轮次与分组打开，再把它滚进视口并聚焦。只打开这两个——
   * 整轮展开会把用户丢进一屏内容里。
   */
  useEffect(() => {
    const node = scroll.current;
    if (node === null) return undefined;
    const onBeforeMatch = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const slot = target.closest('[data-chat-row-slot]');
      if (!(slot instanceof HTMLElement)) return;
      const turnKey = slot.getAttribute('data-chat-turn-key') ?? '';
      const groupKey = slot.getAttribute('data-chat-row-group') ?? '';
      if (turnKey === '') return;
      stickToBottom.current = false;
      setFollowing(false);
      setFoldState((state) => reduceFoldState(state, groupKey === ''
        ? { type: 'open', turnKey }
        : { type: 'open', turnKey, groupKey }));
      if (typeof requestAnimationFrame !== 'function') return;
      requestAnimationFrame(() => {
        if (!slot.isConnected) return;
        slot.focus({ preventScroll: true });
        if (typeof slot.scrollIntoView === 'function') slot.scrollIntoView({ block: 'center' });
      });
    };
    node.addEventListener('beforematch', onBeforeMatch, true);
    return () => { node.removeEventListener('beforematch', onBeforeMatch, true); };
  }, []);
  const foldByTurn = new Map(folds.map((fold) => [fold.turnKey, fold]));
  const groupByRow = new Map<string, { readonly fold: ChatTurnFold; readonly group: ChatProcessGroup }>();
  for (const fold of folds) {
    for (const group of fold.groups) {
      for (const row of group.rows) groupByRow.set(row.id, { fold, group });
    }
  }
  const renderGroup = (fold: ChatTurnFold, group: ChatProcessGroup, closing: boolean, rowsHidden: boolean): ReactElement => {
    /* 组默认收起只看轮次是否「历史」：跑着的轮次与 next-input 等收的轮次都展开。 */
    const turnLive = turnStatus.get(fold.turn) === 'open';
    const open = closing || isGroupOpen(foldState, group.key, !turnLive || (fold.closed && !deferredClosures.has(fold.key)));
    /*
     * 设计稿的轮次正文有自己的顺序：操作者/决策/审批/对账卡在折叠之外，
     * 关键服务事实（对账失败、终局对账……）以 log-event 行留在正文里，
     * 只有例行系统过程才进折叠。别把所有 system 行一股脑塞进 fold。
     */
    const actors = group.rows.filter((row) => row.kind !== 'system');
    const serviceRows = group.rows.filter((row) => row.kind === 'system' && row.service === true);
    /* 会话启动行已经在 intro 卡里，不再进系统过程的计数与列表。 */
    const processRows = group.rows.filter((row) => row.kind === 'system' && row.service !== true
      && row.rawType !== 'session/created' && row.rawType !== 'session/started');
    const categoryOf = (row: ChatRow): string => {
      const raw = row.rawType ?? '';
      if (raw.startsWith('reconcile/')) return 'reconcile';
      if (raw.startsWith('policy/') || raw === 'risk/assess' || raw === 'risk/kill-switch') return 'risk';
      if (raw.startsWith('inject/') || raw === 'agent/turn') return 'inject';
      if (raw.startsWith('market/')) return 'market';
      if (raw.startsWith('scheduler/')) return 'clock';
      if (raw.startsWith('order/')) return 'order';
      if (raw === 'fill/fill') return 'fill';
      if (row.tone === 'bad') return 'error';
      return 'system';
    };
    const countedRows = processRows.length > 0 ? processRows : serviceRows;
    const showFold = processRows.length > 0 || (!turnLive && serviceRows.length > 0);
    const counts = countedRows.length > 0
      ? [...countedRows.reduce((map, row) => {
        const key = categoryOf(row);
        map.set(key, (map.get(key) ?? 0) + 1);
        return map;
      }, new Map<string, number>()).entries()]
        .map(([category, count]) => t('executor.chat.system.count', { name: t(FOLD_CATEGORY_KEY[category] ?? 'executor.chat.foldCategory.system'), count }))
        .join(' · ')
      : group.categories.map((entry) => t('executor.chat.system.count', { name: t(FOLD_CATEGORY_KEY[entry.category] ?? 'executor.chat.foldCategory.system'), count: entry.count })).join(' · ');
    return (
      <Fragment key={group.key}>
        {actors.map((row) => (
          <ChatRowSlot key={row.id} hidden={rowsHidden} foldKey={fold.key} turnKey={fold.turnKey} groupKey={group.key}>
            <ChatRowView row={row} view={view} t={t} mode={mode} />
          </ChatRowSlot>
        ))}
        {serviceRows.map((row) => (
          <ChatRowSlot key={row.id} hidden={rowsHidden} foldKey={fold.key} turnKey={fold.turnKey} groupKey={group.key}>
            <ChatRowView row={row} view={view} t={t} mode={mode} />
          </ChatRowSlot>
        ))}
        {!showFold ? null : (
          <div key={group.key} className="dsh-invest-executor-session-chat-fold" data-chat-fold data-chat-anchor-key={`fold:${group.key}`} data-chat-turn-closing={closing || undefined} data-chat-fold-hidden={rowsHidden || undefined}>
            {rowsHidden ? null : <button
              type="button"
              className="dsh-invest-executor-session-chat-fold-header"
              data-chat-fold-header
              aria-expanded={open}
              onClick={(event) => {
                event.currentTarget.focus();
                setFoldState((state) => reduceFoldState(state, { type: 'set-group', key: group.key, open: !open }));
              }}
            >
              <span className="dsh-invest-executor-session-chat-fold-chevron" data-open={open} aria-hidden="true">›</span>
              <span className="dsh-invest-executor-session-chat-fold-label">{t('executor.chat.system.label')}</span>
              <span className="dsh-invest-executor-session-chat-fold-categories">
                {counts}
              </span>
            </button>}
            {/* key 固定：收起轮次的 group 没有 header，展开时插入 header 不能重挂 body 里的行。 */}
            <div key="body" className="dsh-invest-executor-session-chat-fold-collapse" data-chat-fold-open={open}>
              <div className="dsh-invest-executor-session-chat-fold-inner">{processRows.map((row) => (
                <ChatRowSlot key={row.id} hidden={rowsHidden} foldKey={fold.key} turnKey={fold.turnKey} groupKey={group.key}>
                  <ChatRowView row={row} view={view} t={t} mode={mode} />
                </ChatRowSlot>
              ))}</div>
            </div>
          </div>
        )}
      </Fragment>
    );
  };
  const renderTurnControl = (row: ChatRow, fold: ChatTurnFold, empty: boolean): ReactElement => {
    const open = foldIsOpen(fold);
    const status = turnStatus.get(fold.turn) ?? (row.turnClosed === true ? 'closed' : 'open');
    /* 会话失败/停止的轮次没有 cycle/end；结束时间取 turn.endSeq 指向的那条事件。 */
    const turnRecord = view.turns?.find((entry) => entry.turn === fold.turn);
    const endEvent = turnRecord?.endSeq === undefined ? undefined : (view.activity ?? []).find((entry) => entry.seq === turnRecord.endSeq);
    const headerRow = row.turnEndTime === undefined && status !== 'open' && endEvent !== undefined
      ? { ...row, turnEndTime: endEvent.time, turnClosed: true }
      : row;
    const onToggle = (): void => {
      setDeferredClosures((previous) => (previous.has(fold.key) ? new Set([...previous].filter((key) => key !== fold.key)) : previous));
      setFoldState((state) => (open
        ? reduceFoldState(state, { type: 'reset-turn', key: fold.key, groups: fold.groups.map((group) => group.key) })
        : reduceFoldState(state, { type: 'toggle-turn', key: fold.key })));
    };
    return (
      <ChatTurnHeader
        key={row.id}
        t={t}
        row={headerRow}
        status={status}
        outcome={turnOutcome.get(fold.turn) ?? fallbackOutcome}
        open={open}
        collapsible={!empty && fold.collapsible}
        mode={mode}
        pending={pending}
        anchorKey={`row:${row.id}`}
        onToggle={onToggle}
      />
    );
  };
  const renderTurnRows = (): readonly ReactElement[] => {
    const renderedGroups = new Set<string>();
    /* 真实投影会同时给 clock-tick 和 turn-process；一轮只留一个轮次头。 */
    const controlTurnKeys = new Set(rows.filter((entry) => entry.kind === 'turn' && entry.turnHeader !== true && entry.turnKey !== undefined).map((entry) => entry.turnKey!));
    const elements: ReactElement[] = [];
    for (const row of annotated) {
      if (row.turnHeader === true) {
        if (row.turnKey !== undefined && controlTurnKeys.has(row.turnKey)) continue;
        const cause = turnCauseOf(view, row.turnNumber ?? view.turns?.at(-1)?.turn) ?? row.turnCause;
        const header = (
          <ChatTurnHeader
            key={row.id}
            t={t}
            row={cause === undefined ? row : { ...row, turnCause: cause }}
            status={row.turnClosed === true ? 'closed' : 'open'}
            outcome={row.turnNumber === undefined ? fallbackOutcome : turnOutcome.get(row.turnNumber)}
            open
            collapsible={false}
            mode={mode}
            pending={pending}
            anchorKey={`row:${row.id}`}
            tick
          />
        );
        const nodeKey = rowNodeKey.get(row.id);
        elements.push(nodeKey !== undefined && conversation !== undefined
          ? <NodeSeat key={row.id} store={conversation.nodes} nodeKey={nodeKey} render={(node) => renderNode(node, row)} />
          : <div key={row.id}>{header}</div>);
        continue;
      }
      /*
       * 组在「第一条还活着的成员」处整体出现。不能只认 group.rows[0]：那一条
       * 可能被上方的 intro 去重过滤掉（session/created），整组的操作者卡就会被
       * 一起吞掉。
       */
      const grouped = groupByRow.get(row.id);
      if (grouped !== undefined) {
        if (renderedGroups.has(grouped.group.key)) continue;
        renderedGroups.add(grouped.group.key);
        const closing = closingTurns.has(grouped.fold.key);
        const turnOpen = foldIsOpen(grouped.fold);
        elements.push(renderGroup(grouped.fold, grouped.group, closing, !turnOpen && !closing));
        continue;
      }
      /* 组外的行（错误、已裁决的审批）也要随轮次收起来；待审批永远不能消失。 */
      const rowFold = row.turnKey === undefined ? undefined : foldByTurn.get(row.turnKey);
      const approvalPending = row.kind === 'approval' && row.actionId !== undefined
        && view.approvals.some((entry) => entry.actionId === row.actionId && entry.outcome === undefined);
      if (row.kind !== 'turn' && !approvalPending && rowFold !== undefined && !foldIsOpen(rowFold)) continue;
      const fold = row.turnKey === undefined ? undefined : foldByTurn.get(row.turnKey);
      if (row.kind === 'turn' && fold !== undefined) {
        const controlNodeKey = rowNodeKey.get(row.id);
        const controlOpen = foldIsOpen(fold);
        const empty = fold.groups.length === 0;
        const renderer = resolveExecutorNodeRenderer('turn-process');
        const onToggle = (): void => {
          setDeferredClosures((previous) => (previous.has(fold.key) ? new Set([...previous].filter((key) => key !== fold.key)) : previous));
          setFoldState((state) => (controlOpen
            ? reduceFoldState(state, { type: 'reset-turn', key: fold.key, groups: fold.groups.map((group) => group.key) })
            : reduceFoldState(state, { type: 'toggle-turn', key: fold.key })));
        };
        elements.push(controlNodeKey !== undefined && conversation !== undefined
          ? <NodeSeat key={row.id} store={conversation.nodes} nodeKey={controlNodeKey} render={(node) => renderer === undefined
            ? renderTurnControl(row, fold, empty)
            : renderer({ node, row, view, t, mode, open: controlOpen, onToggle, empty, canCollapse: fold.collapsible })} />
          : renderTurnControl(row, fold, empty));
        continue;
      }
      const nodeKey = rowNodeKey.get(row.id);
      elements.push(nodeKey !== undefined && conversation !== undefined
        ? <NodeSeat key={row.id} store={conversation.nodes} nodeKey={nodeKey} render={(node) => renderNode(node, row)} />
        : <ChatRowView key={row.id} row={row} view={view} t={t} mode={mode} />);
    }
    /* 进行中的轮次在末尾补一行计时；status 一旦不再是 running 就整行消失。 */
    const openTurn = [...folds].reverse().find((fold) => fold.collapsible && turnStatus.get(fold.turn) === 'open'
      && isTurnOpen(foldState, fold.key, fold.closed));
    if (view.status === 'running' && openTurn !== undefined) {
      elements.push(<ChatRunningRow key="chat-running" t={t} startTime={openTurn.control.time} />);
    }
    return elements;
  };

  const scrollMemoryKey = `dsh-invest:chat-scroll:${view.executorSessionId}`;
  const rememberScroll = (): void => {
    if (!remote) return;
    const node = scroll.current;
    if (node === null) return;
    const captured = captureChatAnchor(node);
    saveChatScrollPosition(view.executorSessionId, {
      ...(captured === null ? {} : { anchorKey: captured.key, anchorOffset: captured.offset }),
      scrollTop: node.scrollTop,
      following: stickToBottom.current,
      at: Date.now(),
    });
    try {
      sessionStorage.setItem(scrollMemoryKey, JSON.stringify({
        ...(captured === null ? {} : { key: captured.key, offset: captured.offset }),
        scrollTop: node.scrollTop,
      }));
    } catch { /* storage disabled */ }
  };
  useIsomorphicLayoutEffect(() => {
    if (!remote) return;
    if (didInitialScroll.current) return;
    const node = scroll.current;
    if (node === null) return;
    didInitialScroll.current = true;
    if (historyTimer.current !== null) { window.clearTimeout(historyTimer.current); historyTimer.current = null; }
    let saved: { key?: string; offset?: number; scrollTop?: number } | null = null;
    const owned = readChatScrollPosition(view.executorSessionId);
    if (owned?.anchorKey !== undefined) saved = { key: owned.anchorKey, offset: owned.anchorOffset, scrollTop: owned.scrollTop };
    if (saved === null) {
      try {
        const raw = sessionStorage.getItem(scrollMemoryKey);
        if (raw !== null) saved = JSON.parse(raw) as { key?: string; offset?: number; scrollTop?: number };
      } catch { /* storage disabled */ }
    }
    const restored = saved?.key !== undefined && saved.offset !== undefined
      ? restoreChatAnchor(node, { key: saved.key, offset: saved.offset })
      : false;
    if (!restored && saved?.scrollTop !== undefined && Number.isFinite(saved.scrollTop) && saved.scrollTop >= 0) {
      node.scrollTop = saved.scrollTop;
    } else if (!restored) {
      node.scrollTop = node.scrollHeight;
    }
    stickToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
    setFollowing(stickToBottom.current);
    setActiveTurn(turnOutline.at(-1)?.turn ?? null);
  }, [remote, scrollMemoryKey]);
  useEffect(() => () => { rememberScroll(); }, [remote, scrollMemoryKey]);

  /**
   * 单一分派点：Node kind → 注册表 → 该 kind 的 renderer。没有注册时退到通用行，
   * 并留下 `data-chat-unknown-surface` 作为可观测证据（不静默丢内容）。
   */
  const renderNode = (node: ExecutorChatNode, row: ChatRow): ReactElement | null => {
    const renderer = resolveExecutorNodeRenderer(node.kind);
    if (renderer === undefined) {
      return (
        <div data-chat-unknown-surface={node.kind} key={row.id}>
          <ChatRowView row={row} view={view} t={t} mode={mode} />
        </div>
      );
    }
    return renderer({ node, row, view, t, mode });
  };
  const legacyGroups = groupRows(visible, mode);
  return (
    <ChatAgentActionsProvider value={onOpenAgentSession === undefined ? {} : { onOpenAgentSession }}>
    <ChatDockActionsProvider value={{ ...(onFocusApproval === undefined ? {} : { onFocusApproval }), ...(onOpenDock === undefined ? {} : { onOpenDock }) }}>
    <div className="dsh-invest-executor-session-chat-shell">
    <span className="dsh-invest-executor-session-sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
    <section
      ref={scroll}
      className="dsh-invest-executor-session-pane dsh-invest-executor-session-chat"
      data-chat
      data-mode={mode}
      data-chat-parity-issues={conversation === undefined ? undefined : String(conversation.parityIssues.length)}
      onFocusCapture={(event) => { lastFocused.current = event.target as Element; }}
      onScroll={() => {
        const node = scroll.current;
        if (node === null) return;
        if (Date.now() < skipScrollUntil.current) return;
        const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
        stickToBottom.current = atBottom;
        setFollowing(atBottom);
        if (atBottom) setUnread(0);
        if (remote) {
          rememberScroll();
          const outline = view.turns ?? [];
          const rootTop = node.getBoundingClientRect().top;
          let nextActive = outline[0]?.turn ?? null;
          for (const turn of outline) {
            const row = node.querySelector<HTMLElement>(`[data-chat-turn-key="${turn.turn}"]`);
            if (row !== null && row.getBoundingClientRect().top <= rootTop + 48) nextActive = turn.turn;
          }
          if (nextActive !== activeTurn) setActiveTurn(nextActive);
          const edge = historyEdge.current;
          if (edge === null) return;
          if (historyTimer.current !== null) { window.clearTimeout(historyTimer.current); historyTimer.current = null; }
          const rootRect = node.getBoundingClientRect();
          const edgeRect = edge.getBoundingClientRect();
          const distance = edgeRect.bottom >= rootRect.top ? edgeRect.bottom - rootRect.top : Number.POSITIVE_INFINITY;
          if (chatHistory.status === 'idle' && chatHistory.hasMore && shouldPrefetchHistory(distance, node.clientHeight)) {
            historyTimer.current = window.setTimeout(() => {
              historyTimer.current = null;
              loadEarlier(true);
            }, HISTORY_SAMPLE_MS);
          }
          return;
        }
        if (node.scrollTop < 96 && visibleCount < rows.length) loadEarlier();
      }}
    >
      <div ref={topSentinel} className="dsh-invest-executor-session-chat-history-sentinel" data-chat-history-sentinel aria-hidden="true" />
      {remote && (chatHistory.hasMore || chatHistory.historyWasPartial === true)
        ? <ChatHistoryControl t={t} history={chatHistory} onMore={() => loadEarlier(false)} edgeRef={historyEdge} held={historyHeld} />
        : null}
      {!remote && visibleCount < rows.length ? (
        <button className="dsh-invest-executor-session-load-earlier" type="button" data-load-earlier onClick={() => loadEarlier()}>
          <span className="dsh-invest-executor-session-load-dot" aria-hidden="true" />
          {t('executor.chat.loadEarlier')}
        </button>
      ) : null}
      <div className="dsh-invest-executor-session-chat-rows">
        <div className="dsh-invest-executor-session-chat-day" data-chat-day><span>{t('executor.chat.day.today')}</span></div>
        <ChatSessionIntro t={t} view={view} />
        {folds.length > 0 ? renderTurnRows() : legacyGroups.map((group) => group.kind === 'fold' ? (
          <details key={group.key} className="dsh-invest-executor-session-chat-fold" data-chat-fold data-chat-anchor-key={`fold:${group.key}`}>
            <summary>
              <span className="dsh-invest-executor-session-chat-fold-chevron" aria-hidden="true">›</span>
              {t('executor.chat.folded', { count: group.rows.length })}
            </summary>
            <div className="dsh-invest-executor-session-chat-fold-body">{group.rows.map((row) => <ChatRowView key={row.id} row={row} view={view} t={t} mode={mode} />)}</div>
          </details>
        ) : <ChatRowView key={group.row.id} row={group.row} view={view} t={t} mode={mode} />)}
      </div>
      {remote && turnOutline.length > 1 ? (() => { const navWindow = turnNavWindow(turnOutline, activeTurn); return (
        <nav
          className="dsh-invest-executor-session-chat-turn-nav"
          data-chat-turn-nav
          aria-label={t('executor.chat.turnNav.aria')}
          onPointerLeave={() => { setPreviewTurn(null); }}
        >
          <div className="dsh-invest-executor-session-chat-turn-nav-rail">
            {navWindow.turns.map((turn, navIndex) => (
              <button
                key={turn.turn}
                type="button"
                data-chat-turn-nav-item
                data-turn={turn.turn}
                data-status={turn.status}
                data-active={turn.turn === activeTurn || undefined}
                data-busy={turn.turn === jumpingTurn || undefined}
                disabled={jumpingTurn !== null}
                aria-current={turn.turn === activeTurn ? 'true' : undefined}
                aria-busy={turn.turn === jumpingTurn || undefined}
                aria-label={t('executor.chat.turnNav.jump', { turn: turn.turn })}
                onPointerEnter={() => { setPreviewTurn(turn.turn); }}
                onFocus={() => { setPreviewTurn(turn.turn); }}
                onBlur={() => { setPreviewTurn(null); }}
                aria-posinset={navWindow.start + navIndex + 1}
                aria-setsize={navWindow.total}
                onKeyDown={(event) => {
                  const next = nextTurnNavIndex(navIndex, event.key, navWindow.turns.length);
                  if (next === null) return;
                  event.preventDefault();
                  const buttons = event.currentTarget.closest('[data-chat-turn-nav]')?.querySelectorAll<HTMLElement>('[data-chat-turn-nav-item]');
                  buttons?.[next]?.focus();
                }}
                onClick={() => void jumpToTurn(turn.turn, turn.anchorSeq)}
              />
            ))}
          </div>
          {previewTurn !== null && (() => {
            const preview = turnOutline.find((turn) => turn.turn === previewTurn);
            if (preview === undefined) return null;
            return (
              <div className="dsh-invest-executor-session-chat-turn-preview" role="tooltip">
                <strong>{t('executor.chat.turnNav.turn', { turn: preview.turn })}</strong>
                <span>{preview.status === 'open' ? t('executor.chat.turnNav.open')
                  : preview.status === 'error' ? t('executor.chat.turnNav.failed')
                    : preview.reason === undefined ? t('executor.chat.turnNav.closed') : reasonText(t, preview.reason)}</span>
              </div>
            );
          })()}
        </nav>
      ); })() : null}
    </section>
      {remote && (!following || unread > 0) ? (
        <button
          className="dsh-invest-executor-session-chat-new-events"
          type="button"
          data-chat-new-events
          data-chat-to-bottom
          aria-label={unread > 0 ? t('executor.chat.newEvents', { count: unread }) : t('executor.chat.toBottom')}
          onClick={() => {
            const node = scroll.current;
            stickToBottom.current = true;
            setFollowing(true);
            setUnread(0);
            if (node !== null) node.scrollTop = node.scrollHeight;
          }}
        >
          <span className="dsh-invest-executor-session-chat-new-events-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
          </span>
          <span>{unread > 0 ? t('executor.chat.newEvents', { count: unread }) : t('executor.chat.toBottom')}</span>
        </button>
      ) : null}
    </div>
    </ChatDockActionsProvider>
    </ChatAgentActionsProvider>
  );
}
