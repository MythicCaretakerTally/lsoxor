import { renderToStaticMarkup } from 'react-dom/server';
import type { ActivityEventView, ExecutorSessionView } from 'dsh-invest-executor-api';
import { expect, it } from 'vitest';
import { ChatView, buildChatRows } from '../src/ChatView.tsx';
import { TradeView } from '../src/TradeView.tsx';
import { RecordsView, filterOrders } from '../src/RecordsView.tsx';
import { TrajectoryView } from '../src/TrajectoryView.tsx';
import { flush, mount, sessionView, withManyActions } from './helpers.ts';
import { act } from 'react-dom/test-utils';

it('keeps every stream row left-aligned, draws human actions as operator cards, and never prints raw names', () => {
  const view = sessionView();
  const rows = buildChatRows(view);
  const html = renderToStaticMarkup(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  expect(html).toContain('data-align="start"');
  expect(html).not.toContain('data-align="end"');
  expect(html).toContain('data-chat-operator');
  expect(html).not.toContain('order.place');
  expect(html).not.toContain('stream/disconnected');
  expect(rows.filter((r) => r.kind === 'approval')).toHaveLength(1);
});

it('an auto-resolved reconcile reports the subject and how the policy handled it, and a clean run reports no difference', () => {
  const base = sessionView();
  const executorId = base.executors[0]!.executorId;
  const accountId = base.accounts[0]!.accountId;
  const activity: ActivityEventView[] = [
    {
      seq: 1, time: 1, type: 'reconcile/drift',
      data: {
        driftId: 'd-auto', class: 'missing-order', policyId: 'auto-review', decision: 'ignore',
        field: 'open-order', local: 'c-auto', venue: 'missing', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, executorId, accountId,
      },
    },
    { seq: 2, time: 2, type: 'reconcile/resolved', data: { driftId: 'd-auto', decision: 'ignore', policyId: 'auto-review', by: 'policy', outstanding: false } },
    { seq: 3, time: 3, type: 'reconcile/finished', data: { driftCount: 0, unresolvedCount: 0, executorId, accountId } },
  ];
  const view: ExecutorSessionView = {
    ...base,
    approvals: [],
    activity,
    reconcile: [{
      status: 'resolved', driftId: 'd-auto', decision: 'ignore', policyId: 'auto-review',
      driftClass: 'missing-order', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
      diff: [{ field: 'open-order', local: 'c-auto', external: 'missing' }],
      outstanding: false, resolvedBy: 'policy', seq: 2,
    }],
  };
  const rows = buildChatRows(view, undefined, [], activity);
  const resolved = rows.find((row) => row.reconcileState === 'resolved');
  expect(resolved?.title).toBe('对账已解决');
  expect(resolved?.body).toBe('BTCUSDT 挂单在交易所查不到 · 已由策略忽略（自动复核）');
  expect(rows.find((row) => row.reconcileState === 'finished')?.body).toBe('无差异');
});

it('renders action, order, fill, and turn facts as cards instead of raw event names', () => {
  const base = sessionView();
  const executorId = base.executors[0]!.executorId;
  const activity = [
    { seq: 1, time: 1, type: 'session/created', data: {} },
    {
      seq: 2, time: 2, type: 'action/call',
      data: {
        actionId: 'act-call', name: 'order.place', actor: 'human', admission: 'next-step',
        target: { kind: 'executor', executorId, accountId: 'a1' },
        args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68420' },
        rationale: '突破后补仓',
      },
    },
    { seq: 8, time: 8, type: 'action/result', data: { actionId: 'act-call', status: 'accepted' } },
    {
      seq: 3, time: 3, type: 'order/ack',
      data: { clientOrderId: 'c1', executorId, accountId: 'a1', status: 'partial', qty: '0.05', price: '68420', filledQty: '0.02', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy' },
    },
    {
      seq: 4, time: 4, type: 'fill/fill',
      data: { fillId: 'f1', executorId, accountId: 'a1', qty: '0.02', price: '68420', fee: '0.1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', source: 'session' },
    },
    { seq: 5, time: 5, type: 'cycle/start', data: { turn: 2, barCount: 3 } },
    { seq: 6, time: 6, type: 'scheduler/tick', data: { barCount: 3, coalescedCount: 0 } },
    { seq: 7, time: 7, type: 'scheduler/coalesced', data: { pendingCount: 2 } },
  ];
  const view = { ...base, approvals: [], activity };
  const html = renderToStaticMarkup(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  expect(html).toContain('data-kind="system"');
  expect(html).toContain('data-chat-notice');
  // 平衡模式不再把详细元信息塞进每张气泡；详细模式才给 meta。
  expect(html).not.toContain('data-chat-meta');
  expect(html).toContain('data-chat-field');
  expect(html).toContain('data-chat-fill');
  expect(html).toContain('data-chat-turn');
  expect(html).toContain('data-chat-operator');
  expect(html).toContain('买入');
  expect(html).toContain('0.02 / 0.05');
  expect(html).toContain('手续费');
  expect(html).toContain('data-chat-fold');
  expect(html).toContain('已折叠');
  expect(html).toContain('已受理');
  expect(html).not.toContain('动作已受理');
  expect(html).not.toContain('order.place');

  const detailed = renderToStaticMarkup(<ChatView view={view} mode="detailed" onMode={() => {}} />);
  expect(detailed).not.toContain('data-chat-fold');
  expect(detailed).toContain('data-chat-meta');

  const compact = renderToStaticMarkup(<ChatView view={view} mode="compact" onMode={() => {}} />);
  expect(compact).not.toContain('data-chat-field');
  expect(compact).not.toContain('data-chat-meta');
  expect(compact).not.toContain('data-chat-fill');
});



it('collapses turn start and end into one divider', () => {
  const base = sessionView();
  const view = {
    ...base,
    approvals: [],
    activity: [
      { seq: 1, time: 1, type: 'cycle/start', data: { turn: 3, cycleId: 'cy_3', stimulus: { cause: 'bar', barCount: 2 } } },
      { seq: 2, time: 2, type: 'cycle/end', data: { turn: 3, cycleId: 'cy_3', reason: 'completed' } },
    ],
  };
  const rows = buildChatRows(view);
  const turns = rows.filter((row) => row.kind === 'turn');
  expect(turns).toHaveLength(1);
  // 折叠控件在开始处：合并行不能被结束事件的时间拉到末尾。
  expect(turns[0]!.time).toBe(1);
  expect(turns[0]!.meta?.join(' ')).toContain('2 根 bar');
  expect(turns[0]!.meta?.join(' ')).toContain('正常完成');
  const html = renderToStaticMarkup(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  expect((html.match(/data-chat-turn(?![\w-])/g) ?? []).length).toBe(1);
  expect(html).not.toContain('第 3 轮结束');
});

it('renders the turn control above the process rows it folds', () => {
  const view = {
    ...sessionView(),
    approvals: [],
    activity: [
      { seq: 1, time: 1, type: 'scheduler/tick', data: { evaluated: 1 } },
      { seq: 2, time: 2, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1' } },
      { seq: 3, time: 3, type: 'scheduler/tick', data: { evaluated: 2 } },
      { seq: 4, time: 4, type: 'scheduler/tick', data: { evaluated: 3 } },
      { seq: 5, time: 5, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'completed' } },
    ],
  };
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  const control = chat.query('[data-chat-turn-control]') as HTMLElement;
  act(() => { (control as HTMLButtonElement).click(); });
  const group = chat.query('[data-chat-fold-header]') as HTMLElement;
  expect(group).not.toBeNull();
  expect(control.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  chat.unmount();
});

it('collapses one order lifecycle into one card and keeps the stage trail in detailed', () => {
  const base = sessionView();
  const executorId = base.executors[0]!.executorId;
  const order = (seq: number, type: string): { seq: number; time: number; type: string; data: Record<string, unknown> } => ({
    seq, time: seq, type,
    data: {
      clientOrderId: 'c-merge', executorId, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy',
      qty: '0.05', price: '68420', filledQty: type === 'order/filled' ? '0.05' : type === 'order/partial' ? '0.02' : '0',
    },
  });
  const view = {
    ...base,
    approvals: [],
    activity: [
      order(1, 'order/ack'), order(2, 'order/partial'), order(3, 'order/filled'),
      { seq: 4, time: 4, type: 'fill/fill', data: { fillId: 'f-merge', clientOrderId: 'c-merge', executorId, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: '0.05', price: '68420', fee: '0.2', source: 'session' } },
    ],
  };
  const rows = buildChatRows(view);
  const merged = rows.filter((row) => row.orderKey === 'c-merge');
  expect(merged).toHaveLength(1);
  expect(merged[0]!.stages).toHaveLength(3);
  expect(merged[0]!.status?.label).toBe('已成交');

  const detailed = renderToStaticMarkup(<ChatView view={view} mode="detailed" onMode={() => {}} />);
  expect(detailed).toContain('data-chat-stages');
  expect(detailed).toContain('已受理 → 部分成交 → 已成交');
  expect(detailed).toContain('手续费 0.2');
  const balanced = renderToStaticMarkup(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  expect(balanced).not.toContain('data-chat-stages');

  // 卡片状态移到 head 右侧；aside 只留 actor/time/event。
  const card = mount(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  expect(card.query('[data-kind="venue"] .dsh-invest-executor-session-chat-head [data-chat-status]')).not.toBeNull();
  expect(card.query('[data-kind="venue"] .dsh-invest-executor-session-chat-aside [data-chat-status]')).toBeNull();
  card.unmount();
});



it('exposes loading, processing, error, more, and start history states', () => {
  const base = {
    activity: [], firstSeq: 10, hasMore: true, totalEvents: 100, loadedEvents: 50, status: 'idle' as const,
    loadOlder: async () => {}, loadThrough: async () => {}, consumeOlder: () => false, retry: async () => {},
  };
  const cases = [
    ['loading', { ...base, status: 'loading' as const }, '正在加载更早…'],
    ['processing', { ...base, status: 'pendingConsumption' as const }, '松开后继续加载更早'],
    ['error', { ...base, status: 'error' as const }, '加载更早失败'],
    ['more', base, '已加载 50 / 100 条事件'],
    ['start', { ...base, hasMore: false, loadedEvents: 100, historyWasPartial: true }, '已到最早'],
  ] as const;
  for (const [state, history, text] of cases) {
    const html = renderToStaticMarkup(<ChatView view={sessionView()} mode="balanced" onMode={() => {}} chatHistory={history} />);
    expect(html).toContain(`data-chat-history="${state}"`);
    expect(html).toContain(text);
  }
});



it('shows a new-events pill while reading up and lands at the tail', async () => {
  const activity = Array.from({ length: 51 }, (_, i) => ({
    seq: i + 1, time: i + 1, type: 'scheduler/tick', data: { barCount: 1, coalescedCount: 0 },
  }));
  const history = {
    activity, firstSeq: 1, hasMore: false, totalEvents: 51, loadedEvents: 51, status: 'idle' as const,
    loadOlder: async () => {}, loadThrough: async () => {}, consumeOlder: () => false, retry: async () => {},
  };
  const chat = mount(<ChatView view={sessionView()} mode="balanced" onMode={() => {}} chatHistory={history} />);
  const scroller = chat.query('[data-chat]') as HTMLElement;
  Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(scroller, 'clientHeight', { value: 500, configurable: true });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
  act(() => {
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  chat.rerender(<ChatView
    view={sessionView()}
    mode="balanced"
    onMode={() => {}}
    chatHistory={{ ...history, activity: [...activity, { seq: 52, time: 52, type: 'scheduler/tick', data: {} }], totalEvents: 52, loadedEvents: 52 }}
  />);
  const pill = chat.query('[data-chat-new-events]') as HTMLButtonElement | null;
  expect(pill).not.toBeNull();
  expect(pill!.querySelector('svg')).not.toBeNull();
  act(() => pill!.click());
  expect(chat.query('[data-chat-new-events]')).toBeNull();
});


it('animates a turn that closes after it was rendered open, then hides its process', async () => {
  const open = {
    ...sessionView(),
    activity: [
      { seq: 1, time: 1, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1', stimulus: { cause: 'schedule' } } },
      { seq: 2, time: 2, type: 'scheduler/tick', data: { barCount: 1, coalescedCount: 0 } },
      { seq: 3, time: 3, type: 'scheduler/tick', data: { barCount: 1, coalescedCount: 0 } },
    ],
  };
  const closed = {
    ...open,
    activity: [...open.activity, { seq: 4, time: 4, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'completed' } }],
  };
  const chat = mount(<ChatView view={open} mode="balanced" onMode={() => {}} />);
  chat.rerender(<ChatView view={closed} mode="balanced" onMode={() => {}} />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(chat.query('[data-chat-turn-closing]')).not.toBeNull();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 260)); });
  expect(chat.query('[data-chat-turn-closing]')).toBeNull();
  expect(chat.query('[data-chat-fold-header]')).toBeNull();
});

it('auto-folds a completed turn and reveals its groups on demand', () => {
  const base = sessionView();
  const view = {
    ...base,
    activity: [
      { seq: 1, time: 1, type: 'session/created', data: {} },
      { seq: 2, time: 2, type: 'scheduler/tick', data: { barCount: 1, coalescedCount: 0 } },
      { seq: 3, time: 3, type: 'scheduler/tick', data: { barCount: 1, coalescedCount: 0 } },
      { seq: 4, time: 4, type: 'cycle/start', data: { turn: 1, cycleId: 'cy_1', stimulus: { cause: 'schedule' } } },
      { seq: 5, time: 5, type: 'scheduler/tick', data: { barCount: 1, coalescedCount: 0 } },
      { seq: 6, time: 6, type: 'scheduler/tick', data: { barCount: 1, coalescedCount: 0 } },
      { seq: 7, time: 7, type: 'cycle/end', data: { turn: 1, cycleId: 'cy_1', reason: 'completed' } },
    ],
  };
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  const control = chat.query('[data-chat-turn-control]') as HTMLButtonElement | null;
  expect(control).not.toBeNull();
  expect(control!.getAttribute('aria-expanded')).toBe('false');
  expect(chat.query('[data-chat-fold-header]')).toBeNull();
  expect(chat.query('[data-approval-thread]')).not.toBeNull();
  act(() => control!.click());
  expect(control!.getAttribute('aria-expanded')).toBe('true');
  const group = chat.query('[data-chat-fold-header]') as HTMLButtonElement | null;
  expect(group).not.toBeNull();
  act(() => group!.click());
  expect(chat.query('[data-chat-fold-open="true"]')).not.toBeNull();
  chat.unmount();
});


it('hides the history control when the whole log was loaded from the start', () => {
  const chat = mount(<ChatView view={sessionView()} mode="balanced" onMode={() => {}} chatHistory={{
    activity: [], firstSeq: 0, hasMore: false, totalEvents: 0, loadedEvents: 0, status: 'idle',
    loadOlder: async () => {}, loadThrough: async () => {}, consumeOlder: () => false, retry: async () => {},
  }} />);
  expect(chat.query('[data-chat-history]')).toBeNull();
});

it('renders the page history window instead of a local eight-row slice', () => {
  const view = sessionView();
  const activity = Array.from({ length: 51 }, (_, i) => ({
    seq: i + 1, time: i + 1, type: 'scheduler/tick', data: { barCount: 1, coalescedCount: 0 },
  }));
  const history = {
    activity, firstSeq: 1, hasMore: false, totalEvents: 51, loadedEvents: 51, status: 'idle' as const,
    loadOlder: async () => {}, loadThrough: async () => {}, consumeOlder: () => false, retry: async () => {},
  };
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} chatHistory={history} />);
  expect(chat.queryAll('[data-chat-row]').length).toBeGreaterThan(50);
});

it('draws the human action as an operator card in every density', () => {
  const view = sessionView();
  for (const mode of ['balanced', 'compact', 'detailed'] as const) {
    const chat = mount(<ChatView view={view} mode={mode} onMode={() => {}} />);
    expect(chat.query('[data-kind="user"]')).not.toBeNull();
    expect(chat.query('[data-kind="user"] [data-chat-operator]')).not.toBeNull();
    chat.unmount();
  }
});

it('renders an approval as one thread instead of duplicating title/status around it', () => {
  const base = sessionView();
  const html = renderToStaticMarkup(<ChatView view={base} mode="balanced" onMode={() => {}} />);
  expect((html.match(/data-approval-thread/g) ?? []).length).toBe(1);
  expect((html.match(/data-kind="approval"/g) ?? []).length).toBe(1);
});

it('resets the newest page when the account filter changes', async () => {
  const view = withManyActions(20, sessionView());
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} selectedAccountIds={[]} />);
  expect(chat.queryAll('[data-chat-row]')).toHaveLength(8);
  await flush(() => { (chat.query('[data-load-earlier]') as HTMLButtonElement).click(); });
  expect(chat.queryAll('[data-chat-row]')).toHaveLength(16);
  chat.rerender(<ChatView view={view} mode="balanced" onMode={() => {}} selectedAccountIds={['a1']} />);
  expect(chat.queryAll('[data-chat-row]')).toHaveLength(8);
});

it('keeps one approval thread and drops the duplicate action bubble for the same action', () => {
  const base = sessionView();
  const executorId = base.executors[0]!.executorId;
  const view = {
    ...base,
    activity: [{
      seq: 1, time: 1, type: 'action/call',
      data: {
        actionId: 'act-2', name: 'order.place', actor: 'agent', admission: 'next-step',
        target: { kind: 'executor', executorId, accountId: 'a1' },
        args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68420' },
      },
    }],
  };
  const rows = buildChatRows(view);
  expect(rows.filter((row) => row.kind === 'approval')).toHaveLength(1);
  expect(rows.filter((row) => row.actionId === 'act-2')).toHaveLength(1);
});


it('auto-loads one older page when scrolled to the top', async () => {
  const view = withManyActions(20, sessionView());
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  expect(chat.queryAll('[data-chat-row]')).toHaveLength(8);
  expect(chat.query('[data-chat-history-sentinel]')).not.toBeNull();
  // 首帧贴底会设置 80ms 的程序性滚动保护，等它过去再模拟用户到顶。
  await new Promise((resolve) => setTimeout(resolve, 120));
  const pane = chat.query('[data-chat]') as HTMLElement;
  await flush(() => {
    pane.scrollTop = 0;
    pane.dispatchEvent(new Event('scroll', { bubbles: true }));
    pane.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  // 同帧两次 scroll 只放一页，避免一次手势跳过两页。
  expect(chat.queryAll('[data-chat-row]')).toHaveLength(16);
});

it('shows eight rows, loads earlier, and resets to the newest page on a mode change', async () => {
  const view = withManyActions(20, sessionView());
  const chat = mount(<ChatView view={view} mode="balanced" onMode={() => {}} />);
  expect(chat.queryAll('[data-chat-row]')).toHaveLength(8);
  await flush(() => { (chat.query('[data-load-earlier]') as HTMLButtonElement).click(); });
  expect(chat.queryAll('[data-chat-row]')).toHaveLength(16);
  chat.rerender(<ChatView view={view} mode="compact" onMode={() => {}} />);
  expect(chat.queryAll('[data-chat-row]')).toHaveLength(8);
});

it('renders exactly four KPIs and no positions/orders', () => {
  const html = renderToStaticMarkup(<TradeView view={sessionView()} />);
  expect(html.match(/data-kpi=/g) ?? []).toHaveLength(4);
  for (const label of ['组合权益', '未实现盈亏', '持仓市值', '挂单 · 审批']) expect(html).toContain(label);
  expect(html).toContain('data-equity-placeholder');
  expect(html).not.toContain('data-position-row');
  expect(html).not.toContain('data-order-row');
});

it('renders flat records with five filters and applies the account filter', () => {
  const view = sessionView();
  const html = renderToStaticMarkup(
    <RecordsView view={view} kind="orders" filters={{}} onFilters={() => {}} visibleAccountIds={[view.accounts[0]!.accountId]} />,
  );
  expect(html.match(/data-filter=/g) ?? []).toHaveLength(5);
  expect(html).toContain('data-record-row');
  expect(html).not.toContain('data-record-card');
  expect(html).not.toContain('<table');
  const filtered = filterOrders(view.orders, {}, [view.accounts[0]!.accountId]);
  expect(filtered.every((o) => o.accountId === view.accounts[0]!.accountId)).toBe(true);
});

it('renders one trajectory row per action with seq/time/status', () => {
  const html = renderToStaticMarkup(<TrajectoryView view={sessionView()} />);
  expect((html.match(/data-trajectory-row/g) ?? []).length).toBe(sessionView().inbox.length);
  expect(html).toContain('data-trajectory-seq');
  expect(html).not.toContain('data-chat-row');
});

it('例行对账开始画成「对账进行中」，只有 drift 才是「发现对账差异」', () => {
  const base = sessionView();
  const executorId = base.executors[0]!.executorId;
  const accountId = base.accounts[0]!.accountId;
  const rowsOf = (activity: ExecutorSessionView['activity']) =>
    buildChatRows({ ...base, activity });
  const started = rowsOf([
    { seq: 1, time: 1, type: 'reconcile/started', data: { executorId, accountId, trigger: 'manual' } },
  ]);
  expect(started[0]).toMatchObject({ kind: 'system', title: '对账进行中', tone: 'info' });
  const drifted = rowsOf([
    {
      seq: 2, time: 2, type: 'reconcile/drift',
      data: { executorId, accountId, diff: [{ field: 'open-order', local: 'c1', external: 'missing' }] },
    },
  ]);
  expect(drifted[0]).toMatchObject({ kind: 'reconcile', title: '发现对账差异', tone: 'warn' });
  const finished = rowsOf([
    { seq: 3, time: 3, type: 'reconcile/finished', data: { executorId, accountId, sourceSeq: 1, count: 0 } },
  ]);
  expect(finished[0]).toMatchObject({ kind: 'system', title: '对账完成', tone: 'ok' });
});

it('会话状态不再画成一行居中通知', () => {
  const base = sessionView();
  const rows = buildChatRows({ ...base, activity: [] });
  expect(rows.some((row) => row.id === 'session-status')).toBe(false);
});
