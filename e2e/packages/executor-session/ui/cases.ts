// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * executor session chat 的状态用例库。
 *
 * 这里只放「状态 → View/activity」的数据与渲染入口，Playwright 故事在
 * `chat-states.spec.ts`：逐页打开、断言关键事实、截图。
 *
 * 设计稿的 11 个用例从包的 `tests/chat-cases.ts` 复用；边缘状态在本文件补，
 * 每个 case 都从真实的 ExecutorSessionView + activity 事件形状出发。
 */
import type { ApprovalView, ExecutorSessionView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { apply as applyBinanceExecutorUi } from '../../../../integrations/dsh-invest-provider-binance/src/client/index.tsx';
import { registerLongbridgeExecutorUi } from '../../../../integrations/dsh-invest-provider-longbridge/src/client/executor-ui.tsx';
import { ORDER_CARD_CSS } from '../../../../packages/client/dsh-invest-executor-ui/src/order-card-frame-styles.ts';
import { CHAT_CASES, renderCaseDocument as renderPackageCase } from '../../../../packages/client/dsh-invest-executor-session-ui/tests/chat-cases.ts';
import { account, executor, HK, HM, sessionView } from '../../../../packages/client/dsh-invest-executor-session-ui/tests/helpers.ts';
import type { ChatMode } from '../../../../packages/client/dsh-invest-executor-session-ui/src/state.ts';

/*
 * 审批/订单卡走执行器自己的 OrderCard。图册用真实的 Binance / Longbridge
 * provider 注册（与运行期同一条 resolveExecutorUi 路径），不用手写的假卡。
 */
applyBinanceExecutorUi({});
registerLongbridgeExecutorUi({});

export interface UiCase {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly mode?: ChatMode;
  readonly view: ExecutorSessionView;
  readonly expectKind?: string;
  readonly expectText: readonly string[];
  readonly expectNotText?: readonly string[];
  readonly expectCount?: { readonly selector: string; readonly count: number };
}

/* 时间用「刚刚」做锚点：running 行的计时器与日期分档都按真实 now 计算，不能用 1970。 */
const T0 = Date.now() - 15 * 60_000;
const at = (seconds: number): number => T0 + seconds * 1_000;
const ev = (seq: number, type: string, data: Record<string, unknown>, turn = 1) => ({
  seq,
  time: at(seq),
  type,
  data: type === 'cycle/start' ? { stimulus: { cause: 'schedule' }, turn, ...data } : { turn, ...data },
});
const turn = (overrides: Partial<ExecutorTurnView> = {}): ExecutorTurnView => ({
  turn: 1, anchorSeq: 2, turnSeq: 2, tickSeq: null, time: at(2), status: 'open', ...overrides,
});
const closedTurn = (endSeq = 12, reason = 'completed'): ExecutorTurnView => turn({
  endSeq, status: reason === 'error' ? 'error' : reason === 'aborted' || reason === 'interrupted' ? 'interrupted' : 'closed',
  reason,
});

const base = ((): ExecutorSessionView => {
  const seed = sessionView();
  return {
    ...seed,
    executorSessionId: 'es_ui_states',
    executors: [...seed.executors, executor('live:hsbc:stock', 'hsbc', 'hk', 'a4', 'live')],
    accounts: [...seed.accounts, account('a4', 'live:hsbc:stock', 'HKD', '8800')],
  };
})();

function view(overrides: Partial<ExecutorSessionView>): ExecutorSessionView {
  return { ...base, status: 'running', turns: [turn()], activity: [], approvals: [], inbox: [], reconcile: [], injects: [], ...overrides };
}

const approval = (overrides: Partial<ApprovalView> = {}): ApprovalView => ({
  actionId: 'a-appr',
  target: { kind: 'executor', executorId: HK, accountId: 'a3' },
  order: 'BUY 100 0700.HK · limit 380.20',
  /* 审批卡的订单信息由执行器自己的 OrderCard 渲染，不在这里手写一套字段。 */
  orderView: {
    clientOrderId: 'c-appr', executorId: HK, accountId: 'a3', mode: 'live', status: 'intent',
    qty: '100', price: '380.20', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', orderType: 'limit',
  },
  notional: 'HK$38,020',
  reason: '超过本会话单笔上限 HK$30,000',
  remainingMs: 300_000,
  policy: 'human-approval',
  deadline: Date.now() + 300_000,
  ...overrides,
});
const reconcile = (overrides: Partial<ExecutorSessionView['reconcile'][number]> = {}): ExecutorSessionView['reconcile'][number] => ({
  status: 'drift',
  driftId: 'd-1',
  decision: 'halt',
  policyId: 'reconcile-halt',
  executorId: HK,
  accountId: 'a3',
  driftClass: 'external-position',
  instrument: { venue: 'binance', ticker: 'ETHUSDT' },
  diff: [{ field: 'qty', local: '1.20', external: '0.80' }],
  outstanding: true,
  detectedAt: at(2),
  seq: 6,
  ...overrides,
});
const inject = (status: 'prepared' | 'sent' | 'delivered' | 'failed') => ({
  injectionId: 'inj-1',
  subscriptionId: 'sub-1',
  agentSessionId: 'agent-1',
  source: { kind: 'reconcile', key: 'd-1' },
  messageId: 'm-1',
  status,
  agentSeq: 4,
  preparedAt: at(6),
  ...(status === 'failed' ? { reason: 'agent offline' } : {}),
});
const order = (seq: number, status: string, extra: Record<string, unknown> = {}) => ev(seq, `order/${status}`, {
  clientOrderId: 'co-ui-1', executorId: HM, accountId: 'a1', mode: 'paper', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
  side: 'buy', orderType: 'limit', qty: '0.05', price: '68,420.0', ...extra,
});

const EDGE_CASES: readonly UiCase[] = [
  /* ── 会话生命周期 ───────────────────────────────────────────────── */
  {
    id: 'edge-created-only', label: '只有启动卡', group: '会话',
    view: view({ turns: [], activity: [], clock: { ...base.clock, lastTickAt: at(1) } }), expectText: ['执行会话已启动', '已启动'],
  },
  {
    id: 'edge-recovered', label: '宿主恢复会话（详细）', group: '会话', mode: 'detailed',
    view: view({
      turns: [closedTurn()],
      activity: [
        ev(1, 'session/created', { by: 'agent' }),
        ev(2, 'session/recovered', { gapMs: 1200 }),
        ev(3, 'cycle/start', { cycleId: 'cy1', stimulus: { cause: 'restart' } }),
        ev(4, 'cycle/end', { cycleId: 'cy1', reason: 'completed' }),
      ],
    }), expectText: ['恢复', '1200 ms'],
  },
  {
    id: 'edge-session-failed', label: '执行器失败', group: '会话',
    view: view({
      status: 'failed',
      turns: [closedTurn(5, 'error')],
      activity: [
        ev(1, 'session/created', { by: 'agent' }),
        ev(2, 'cycle/start', { cycleId: 'cy1', stimulus: { cause: 'error' } }),
        ev(3, 'session/failed', { code: 'executor-crashed', reason: '执行器连接中断' }),
        ev(4, 'reconcile/failed', { executorId: HK, accountId: 'a3', reason: '仓位可能过期', retryable: false }),
      ],
    }), expectText: ['失败', '执行器连接中断', '仓位可能过期'],
  },

  /* ── 轮次状态 ───────────────────────────────────────────────────── */
  {
    id: 'edge-turn-error', label: '轮次中断错误', group: '轮次',
    view: view({
      turns: [closedTurn(4, 'error')],
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1', stimulus: { cause: 'schedule' } }),
        ev(2, 'error/raised', { code: 'boom', message: '执行器连接中断' }),
        ev(3, 'cycle/end', { cycleId: 'cy1', reason: 'error' }),
      ],
    }), expectText: ['失败', '执行器连接中断'],
  },
  {
    id: 'edge-turn-aborted', label: '轮次中止', group: '轮次',
    view: view({
      turns: [closedTurn(2, 'aborted')],
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1', stimulus: { cause: 'manual' } }),
        ev(2, 'cycle/end', { cycleId: 'cy1', reason: 'aborted' }),
      ],
    }), expectText: ['失败'],
  },
  {
    id: 'edge-turn-interrupted', label: '轮次被打断', group: '轮次',
    view: view({
      turns: [closedTurn(2, 'interrupted')],
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1', stimulus: { cause: 'restore' } }),
        ev(2, 'cycle/end', { cycleId: 'cy1', reason: 'interrupted' }),
      ],
    }), expectText: ['失败'],
  },
  {
    id: 'edge-multi-turn', label: '多轮折叠', group: '轮次',
    view: view({
      turns: [closedTurn(12), turn({ turn: 2, anchorSeq: 20, turnSeq: 20, time: at(20), status: 'open' })],
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1', stimulus: { cause: 'schedule' } }),
        ev(2, 'scheduler/tick', { evaluated: 3, coalescedCount: 0 }),
        ev(3, 'scheduler/tick', { evaluated: 3, coalescedCount: 0 }),
        ev(4, 'cycle/end', { cycleId: 'cy1', reason: 'completed' }),
        ev(20, 'cycle/start', { cycleId: 'cy2', stimulus: { cause: 'bar', barCount: 12 } }, 2),
        ev(21, 'market/watch-degraded', { watchId: 'w1', reason: '行情降级' }, 2),
      ],
    }), expectText: ['进行中', '定时 tick'],
  },

  /* ── 动作 / 订单 / 成交 ─────────────────────────────────────────── */
  {
    id: 'edge-action-pending', label: '动作等待结果', group: '动作',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'action/call', {
        actionId: 'a-pending', name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step',
        target: { kind: 'executor', executorId: HM, accountId: 'a1' },
        args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68,420.0' },
      })],
    }), expectKind: 'agent', expectText: ['等待处理', '提交订单'],
  },
  {
    id: 'edge-action-rejected', label: '动作被风控拒绝', group: '动作',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', {
          actionId: 'a-deny', name: 'order.place', actor: 'loop', admission: 'next-step',
          target: { kind: 'executor', executorId: HM, accountId: 'a1' },
          args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68,420.0' },
        }),
        ev(3, 'risk/assess', { actionId: 'a-deny', verdict: 'deny', scope: 'action', policyVersion: 1, reason: 'symbol-not-allowed: BTCUSDT' }),
        ev(4, 'action/result', { actionId: 'a-deny', status: 'rejected' }),
      ],
    }), expectKind: 'executor', expectText: ['未下单：风控拦截', 'symbol-not-allowed'],
  },
  {
    id: 'edge-action-unknown', label: '动作结果未知', group: '动作',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', {
          actionId: 'a-unknown', name: 'order.place', actor: 'automation', admission: 'next-step',
          target: { kind: 'executor', executorId: HM, accountId: 'a1' },
          args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'sell', type: 'market', qty: '0.01' },
        }),
        ev(3, 'action/result', { actionId: 'a-unknown', status: 'unknown' }),
      ],
    }), expectKind: 'executor', expectText: ['状态未知', '提交订单'],
  },
  {
    id: 'edge-order-partial', label: '订单部分成交', group: '订单',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        order(2, 'ack'), order(3, 'partial', { filledQty: '0.02' }),
      ],
    }), expectKind: 'venue', expectText: ['部分成交', '0.02 / 0.05'],
  },
  {
    id: 'edge-order-canceled', label: '订单撤销', group: '订单',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), order(2, 'ack'), order(3, 'canceled')],
    }), expectKind: 'venue', expectText: ['已撤销'],
  },
  {
    id: 'edge-order-rejected', label: '交易所拒单', group: '订单',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), order(2, 'rejected', { reason: 'POST_ONLY_WOULD_TAKE' })],
    }), expectKind: 'venue', expectText: ['被拒绝', 'POST_ONLY_WOULD_TAKE'],
  },
  {
    id: 'edge-order-unknown', label: '订单状态未知', group: '订单',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), order(2, 'unknown')],
    }), expectKind: 'venue', expectText: ['等待核对'],
  },
  {
    id: 'edge-order-adopted', label: '对账补记订单', group: '订单',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), order(2, 'adopted')],
    }), expectKind: 'venue', expectText: ['对账补记'],
  },
  {
    id: 'edge-fill-external', label: '外部成交已采纳', group: '成交',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-ext', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'adopt', policyId: 'p', outstanding: false }),
        ev(3, 'reconcile/resolved', { driftId: 'd-ext', decision: 'adopt', policyId: 'p', by: 'policy', outstanding: false }),
        ev(4, 'fill/fill', { fillId: 'f-ext', orderId: 'o-ext', executorId: HK, accountId: 'a3', mode: 'live', instrument: { venue: 'binance', ticker: 'ETHUSDT' }, side: 'sell', qty: '0.4', price: '3180', fee: '0', source: 'external' }),
      ],
      reconcile: [reconcile({ driftId: 'd-ext', decision: 'adopt', outstanding: false, status: 'resolved', diff: [{ field: 'qty', local: '1.20', external: '0.80' }] })],
    }), expectText: ['外部成交', '0.4'],
  },
  {
    id: 'edge-fill-reconciled', label: '对账补记成交', group: '成交',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'fill/fill', { fillId: 'f-rec', orderId: 'o-rec', executorId: HK, accountId: 'a3', mode: 'live', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', qty: '100', price: '380.20', fee: '5.09', source: 'reconciled' }),
      ],
    }), expectKind: 'venue', expectText: ['对账补记', '0700.HK'],
  },

  /* ── 审批 ───────────────────────────────────────────────────────── */
  {
    id: 'edge-approval-approved', label: '审批已批准', group: '审批',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', { actionId: 'a-appr', name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step', target: { kind: 'executor', executorId: HK, accountId: 'a3' }, args: { instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', type: 'limit', qty: '100', price: '380.20' } }),
        ev(3, 'approval/request', { approvalId: 'ap-1', actionId: 'a-appr', policyId: 'human-approval', dueAt: at(30) }),
        ev(4, 'approval/decided', { approvalId: 'ap-1', actionId: 'a-appr', outcome: 'approved', by: 'human', policyVersion: 1 }),
      ],
      approvals: [approval({ actionId: 'a-appr', outcome: 'approved', decidedBy: 'human', decisionSource: 'human', remainingMs: 0, deadline: at(4) })],
    }), expectKind: 'user', expectText: ['批准', '已批准', '0700.HK'],
  },
  {
    id: 'edge-approval-rejected', label: '审批被拒绝', group: '审批',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', { actionId: 'a-rej', name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step', target: { kind: 'executor', executorId: HK, accountId: 'a3' }, args: { instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', type: 'limit', qty: '100', price: '380.20' } }),
      ],
      approvals: [approval({ actionId: 'a-rej', outcome: 'rejected', decidedBy: 'human', decisionSource: 'human', remainingMs: 0, deadline: at(4) })],
    }), expectKind: 'user', expectText: ['拒绝', '已拒绝'],
  },
  {
    id: 'edge-approval-timeout', label: '审批超时', group: '审批',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'action/call', { actionId: 'a-timeout', name: 'order.place', actor: 'loop', admission: 'next-step', target: { kind: 'executor', executorId: HK, accountId: 'a3' }, args: { instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', type: 'limit', qty: '100', price: '380.20' } })],
      approvals: [approval({ actionId: 'a-timeout', outcome: 'timeout', decidedBy: 'timeout', decisionSource: 'timeout', remainingMs: 0, deadline: at(4) })],
    }), expectKind: 'executor', expectText: ['审批超时', '自动拒绝', '已超时'],
  },
  {
    id: 'edge-approval-withdrawn', label: '审批撤回', group: '审批',
    view: view({
      status: 'stopped',
      turns: [closedTurn(2)],
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'cycle/end', { cycleId: 'cy1', reason: 'completed' })],
      approvals: [approval({ outcome: 'rejected', decidedBy: 'session', decisionSource: 'withdrawn', remainingMs: 0, deadline: at(4) })],
    }), expectText: ['撤回'],
  },
  {
    id: 'edge-approval-queue', label: '两个待审批', group: '审批',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' })],
      approvals: [approval({ actionId: 'q1', order: 'BUY 100 0700.HK', deadline: Date.now() + 120_000 }), approval({ actionId: 'q2', order: 'SELL 100 0700.HK', deadline: Date.now() + 240_000 })],
    }), expectKind: 'approval', expectText: ['待审批', '0700.HK'],
  },

  /* ── 对账 ───────────────────────────────────────────────────────── */
  {
    id: 'edge-reconcile-adopt', label: '对账自动采纳', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-adopt', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'adopt', policyId: 'p', outstanding: false }),
        ev(3, 'reconcile/resolved', { driftId: 'd-adopt', decision: 'adopt', policyId: 'p', by: 'policy', outstanding: false }),
      ],
      reconcile: [reconcile({ driftId: 'd-adopt', decision: 'adopt', outstanding: false, status: 'resolved', diff: [{ field: 'qty', local: '1.20', external: '0.80' }] })],
    }), expectText: ['对账已解决'],
  },
  {
    id: 'edge-reconcile-ignore', label: '对账忽略差异', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-ignore', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'ignore', policyId: 'p', outstanding: false }),
        ev(3, 'reconcile/resolved', { driftId: 'd-ignore', decision: 'ignore', policyId: 'p', by: 'policy', outstanding: false }),
      ],
      reconcile: [reconcile({ driftId: 'd-ignore', decision: 'ignore', outstanding: false, status: 'resolved' })],
    }), expectText: ['对账已解决'],
  },
  {
    id: 'edge-reconcile-halt', label: '对账拉闸', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-halt', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'halt', policyId: 'p', outstanding: true }),
      ],
      reconcile: [reconcile({ driftId: 'd-halt', decision: 'halt' })],
    }), expectKind: 'reconcile', expectText: ['异常', '拉闸', '平仓'],
  },
  {
    id: 'edge-reconcile-outstanding', label: '对账仍有未决', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', {
          driftId: 'd-open', executorId: HK, accountId: 'a3', class: 'missing-order',
          field: 'open-order', local: 'aos_XuXQzyETz2KJQYtBjspT', venue: 'missing',
          decision: 'escalate', policyId: 'record', severity: 'warn',
        }),
        ev(3, 'reconcile/resolved', { driftId: 'd-open', decision: 'escalate', policyId: 'record', by: 'policy', outstanding: true }),
      ],
      reconcile: [reconcile({
        driftId: 'd-open', decision: 'escalate', policyId: 'record', status: 'resolved', outstanding: true,
        driftClass: 'missing-order', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, resolvedBy: 'policy',
        diff: [{ field: 'open-order', local: 'aos_XuXQzyETz2KJQYtBjspT', external: 'missing' }],
      })],
    }),
    expectKind: 'reconcile',
    expectText: ['需要你处理', '挂单在交易所查不到', 'BTCUSDT', '本地挂单', '交易所挂单', '没有', '决策', '升级待处理', '策略', '仅记录', '未决', '拉闸', '平仓'],
    expectNotText: ['系统重试中'],
  },
  {
    id: 'edge-reconcile-failed-retryable', label: '对账失败可重试', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/failed', { executorId: HK, accountId: 'a3', reason: 'venue timeout', retryable: true }),
      ],
      reconcile: [],
    }), expectKind: 'reconcile', expectText: ['对账失败', 'venue timeout', '系统重试中', '拉闸'],
  },
  {
    id: 'edge-reconcile-agent', label: 'Agent 处理对账', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-agent', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'escalate', policyId: 'p', outstanding: true }),
        ev(3, 'inject/delivered', { injectionId: 'inj-1', subscriptionId: 's', agentSessionId: 'agent-1', source: { kind: 'reconcile', key: 'd-agent' }, messageId: 'm', status: 'delivered', agentSeq: 4, preparedAt: Date.now() - 60_000 }),
      ],
      reconcile: [reconcile({ driftId: 'd-agent', decision: 'escalate' })],
      injects: [{ ...inject('delivered'), source: { kind: 'reconcile', key: 'd-agent' } }],
    }), expectKind: 'reconcile', expectText: ['Agent 处理中', '已处理', '手动接管'],
  },
  {
    id: 'edge-reconcile-agent-offline', label: 'Agent 离线', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-off', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'escalate', policyId: 'p', outstanding: true }),
        ev(3, 'inject/failed', { injectionId: 'inj-1', subscriptionId: 's', agentSessionId: 'agent-1', source: { kind: 'reconcile', key: 'd-off' }, messageId: 'm', status: 'failed', reason: 'agent offline', preparedAt: at(3) }),
      ],
      reconcile: [reconcile({ driftId: 'd-off', decision: 'escalate' })],
      injects: [{ ...inject('failed'), source: { kind: 'reconcile', key: 'd-off' } }],
    }), expectKind: 'reconcile', expectText: ['Agent 离线', '采纳外部', '拉闸'],
  },
  {
    id: 'edge-inject-prepared', label: '投递准备', group: '对账',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'inject/prepared', { injectionId: 'inj-1', subscriptionId: 's', agentSessionId: 'agent-1', source: { kind: 'reconcile', key: 'd' }, messageId: 'm', status: 'prepared', preparedAt: at(2) })],
      injects: [inject('prepared')],
    }), expectText: ['投递'],
  },
  {
    id: 'edge-inject-sent', label: '投递已发送', group: '对账',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'inject/sent', { injectionId: 'inj-1', subscriptionId: 's', agentSessionId: 'agent-1', source: { kind: 'reconcile', key: 'd' }, messageId: 'm', status: 'sent', preparedAt: at(2) })],
      injects: [inject('sent')],
    }), expectText: ['投递'],
  },

  /* ── 风控 / 连接 / 系统 ─────────────────────────────────────────── */
  {
    id: 'edge-risk-warn', label: '风控提醒', group: '风控',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', { actionId: 'a-warn', name: 'order.place', actor: 'loop', admission: 'next-step', target: { kind: 'executor', executorId: HM, accountId: 'a1' }, args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.03', price: '68,500' } }),
        ev(3, 'risk/assess', { actionId: 'a-warn', verdict: 'warn', scope: 'action', policyVersion: 1, reason: '触达单笔上限，转人工审批' }),
      ],
    }), expectKind: 'executor', expectText: ['风控提醒', '触达单笔上限'],
  },
  {
    id: 'edge-risk-kill-switch', label: '风控拉闸', group: '风控',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'risk/kill-switch', { latched: true, reason: '日内回撤超过上限' })],
    }), expectText: ['风控已拉闸', '日内回撤超过上限'],
  },
  {
    id: 'edge-risk-kill-switch-cleared', label: '风控恢复', group: '风控',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'risk/kill-switch', { latched: false, reason: '手动恢复' })],
    }), expectText: ['风控已恢复'],
  },
  {
    id: 'edge-stream-disconnected', label: '实时连接断开', group: '系统',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'stream/disconnected', { reason: 'socket closed' })],
    }), expectText: ['实时连接断开'],
  },
  {
    id: 'edge-market-gap', label: '行情缺口（详细）', group: '系统', mode: 'detailed',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'market/gap', { watchId: 'w1', reason: 'gap 3 bars' })],
    }), expectText: ['行情缺口', 'gap 3 bars'],
  },
  {
    id: 'edge-scheduler-stalled', label: '调度停滞（详细）', group: '系统', mode: 'detailed',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'scheduler/stalled', { lateMs: 4500 })],
    }), expectText: ['时钟停滞', '4500'],
  },
  {
    id: 'edge-log-repaired', label: '日志修复', group: '系统',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'log/repaired', { truncatedToSeq: 1 })],
    }), expectText: ['日志修复', '截断到序号'],
  },
  {
    id: 'edge-agent-turn', label: 'Agent 轮次', group: 'Agent',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'agent/turn', { agentSessionId: 'agent-1', decision: 'proposed' })],
    }), expectText: ['Agent'],
  },
  {
    id: 'edge-unknown-event', label: '未知事件', group: '系统',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'weird/thing', { payload: { a: 1 } })],
    }), expectText: ['weird/thing'],
  },
  {
    id: 'edge-long-rationale', label: '超长决策理由（详细模式）', group: '密度', mode: 'detailed',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', {
          actionId: 'a-long', name: 'order.place', actor: 'loop', admission: 'next-step',
          target: { kind: 'executor', executorId: HM, accountId: 'a1' },
          args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68,420' },
          rationale: '价格回到 68,420，按策略补回 0.05 BTC。'.repeat(12),
        }),
      ],
    }), expectKind: 'executor', expectText: ['BTCUSDT'],
  },

  /* ── 审计补的 P0/P1 状态 ─────────────────────────────────────────── */
  {
    id: 'edge-action-admission-rejected', label: '动作未接纳', group: '动作',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', { actionId: 'a-dup', name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step', target: { kind: 'executor', executorId: HM, accountId: 'a1' }, args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.01', price: '68,000' } }),
        ev(3, 'action/rejected', { actionId: 'a-dup', reason: 'agent-unbound' }),
      ],
    }), expectKind: 'agent', expectText: ['被拒绝', 'agent-unbound'],
  },
  {
    id: 'edge-order-intent', label: '订单待提交', group: '订单',
    view: view({ activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), order(2, 'intent')] }),
    expectKind: 'venue', expectText: ['待提交', 'BTCUSDT'],
  },
  {
    id: 'edge-venue-error', label: '交易所错误', group: '系统',
    view: view({ activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'venue/error', { executorId: HM })] }),
    expectKind: 'venue', expectText: ['交易所返回错误', '失败'],
  },
  {
    id: 'edge-reconcile-reopened', label: '对账解决后再次差异', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-reopen', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'adopt', policyId: 'p', outstanding: false }),
        ev(3, 'reconcile/resolved', { driftId: 'd-reopen', decision: 'adopt', policyId: 'p', by: 'policy', outstanding: false }),
        ev(4, 'reconcile/drift', { driftId: 'd-reopen', executorId: HK, accountId: 'a3', field: 'qty', local: '0.90', venue: '0.80', decision: 'halt', policyId: 'p', outstanding: true }),
      ],
      reconcile: [reconcile({ driftId: 'd-reopen', decision: 'halt', diff: [{ field: 'qty', local: '0.90', external: '0.80' }] })],
    }), expectKind: 'reconcile', expectText: ['外部卖出 0.1', '拉闸'],
  },
  {
    id: 'edge-approval-order-view', label: '审批带拟下单预览', group: '审批',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', { actionId: 'a-ov', name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step', target: { kind: 'executor', executorId: HM, accountId: 'a1' }, args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68,420' } }),
      ],
      approvals: [approval({
        actionId: 'a-ov',
        target: { kind: 'executor', executorId: HM, accountId: 'a1' },
        order: 'BUY 0.05 BTCUSDT · limit 68,420',
        orderView: { clientOrderId: 'c-ov', executorId: HM, accountId: 'a1', mode: 'paper', status: 'intent', qty: '0.05', price: '68420', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', orderType: 'limit' },
      })],
    }), expectKind: 'approval', expectText: ['待审批', 'BTCUSDT'],
  },
  {
    id: 'edge-reconcile-human-adopt', label: '人工采纳差异', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-human', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'escalate', policyId: 'p', outstanding: true }),
        ev(3, 'reconcile/resolved', { driftId: 'd-human', decision: 'adopt', policyId: 'p', by: 'human', outstanding: false }),
      ],
      reconcile: [reconcile({ driftId: 'd-human', decision: 'adopt', outstanding: false, status: 'resolved', resolvedBy: 'human', diff: [{ field: 'qty', local: '1.20', external: '0.80' }] })],
    }),
    expectKind: 'reconcile',
    expectText: ['已处理', '决策', '采纳', '处理人'],
    expectCount: { selector: '[data-chat-followup-action]', count: 0 },
  },
  {
    id: 'edge-reconcile-agent-resolved', label: 'Agent 处理后已解决', group: '对账',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'reconcile/drift', { driftId: 'd-agent-done', executorId: HK, accountId: 'a3', field: 'qty', local: '1.20', venue: '0.80', decision: 'escalate', policyId: 'p', outstanding: true }),
        ev(3, 'inject/delivered', { injectionId: 'inj-1', subscriptionId: 's', agentSessionId: 'agent-1', source: { kind: 'reconcile', key: 'd-agent-done' }, messageId: 'm', status: 'delivered', agentSeq: 4, preparedAt: at(3) }),
        ev(4, 'reconcile/resolved', { driftId: 'd-agent-done', decision: 'adopt', policyId: 'p', by: 'agent', outstanding: false }),
      ],
      reconcile: [reconcile({ driftId: 'd-agent-done', decision: 'adopt', outstanding: false, status: 'resolved', resolvedBy: 'agent' })],
      injects: [{ ...inject('delivered'), source: { kind: 'reconcile', key: 'd-agent-done' } }],
    }),
    expectKind: 'reconcile',
    expectText: ['已处理', '决策', '采纳', '处理人', 'Agent'],
    expectCount: { selector: '[data-chat-agent-open]', count: 0 },
  },
  {
    id: 'edge-error-cleared', label: '错误恢复', group: '系统',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'error/raised', { code: 'boom', message: '执行器连接中断' }),
        ev(3, 'error/cleared', { code: 'boom' }),
      ],
    }), expectText: ['错误已清除'],
  },
  {
    id: 'edge-scheduler-stopped', label: '时钟停止', group: '系统',
    view: view({ activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'scheduler/stopped', { reason: 'manual' })] }),
    expectText: ['时钟已停止'],
  },
  {
    id: 'edge-market-truncated', label: '行情截断（详细）', group: '系统', mode: 'detailed',
    view: view({ activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'market/watch-truncated', { watchId: 'w1', reason: 'truncated 120 bars' })] }),
    expectText: ['行情截断', 'truncated 120 bars'],
  },
  {
    id: 'edge-risk-ask', label: '风控转人工', group: '风控',
    view: view({
      activity: [
        ev(1, 'cycle/start', { cycleId: 'cy1' }),
        ev(2, 'action/call', { actionId: 'a-ask', name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step', target: { kind: 'executor', executorId: HK, accountId: 'a3' }, args: { instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', type: 'limit', qty: '100', price: '380.20' } }),
        ev(3, 'risk/assess', { actionId: 'a-ask', verdict: 'ask', scope: 'action', policyVersion: 1, reason: '触达单笔上限，转人工审批' }),
      ],
      approvals: [approval({ actionId: 'a-ask' })],
    }), expectText: ['待审批', '超过本会话单笔上限'],
  },
  {
    id: 'edge-turn-push', label: '行情推送触发', group: '轮次',
    view: view({
      turns: [turn({ time: at(1) })],
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1', stimulus: { cause: 'push' } })],
    }), expectText: ['行情推送'],
  },
  {
    id: 'edge-real-cycle-start', label: '真实 cycle/start（无 turn 字段）', group: '轮次',
    view: view({
      turns: [{ turn: 1, anchorSeq: 2, turnSeq: 2, tickSeq: 1, time: at(2), status: 'open' }],
      activity: [
        ev(1, 'scheduler/tick', { evaluated: 3, coalescedCount: 0 }),
        ev(2, 'cycle/start', { cycleId: 'cy-real', stimulus: { kind: 'clock', cause: 'push', tickSeq: 1 } }),
      ],
    }), expectText: ['行情推送'],
  },
  {
    id: 'edge-tick-boundary', label: 'tick 与轮次同头', group: '轮次',
    view: view({
      turns: [{ turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, time: at(1), endSeq: 3, status: 'closed', reason: 'completed' }],
      activity: [
        ev(1, 'scheduler/tick', { evaluated: 5, coalescedCount: 0 }),
        ev(2, 'cycle/start', { cycleId: 'cy1' }),
        ev(3, 'cycle/end', { cycleId: 'cy1', reason: 'completed' }),
      ],
    }), expectText: ['定时 tick'], expectCount: { selector: '[data-chat-turn]', count: 1 },
  },
  {
    id: 'edge-stop-expanded', label: '停止与撤单（详细）', group: '会话', mode: 'detailed',
    view: view({
      status: 'stopped',
      turns: [closedTurn(5)],
      activity: [
        ev(1, 'session/created', { by: 'agent' }),
        ev(2, 'cycle/start', { cycleId: 'cy1', stimulus: { cause: 'manual' } }),
        ev(3, 'session/stopped', { reason: 'user' }),
        ev(4, 'order/canceled', { clientOrderId: 'co-stop', executorId: HM, accountId: 'a1', mode: 'paper', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: '0.02', price: '68,420', status: 'canceled' }),
        ev(5, 'reconcile/finished', { driftCount: 0, unresolvedCount: 0 }),
        ev(6, 'fill/fill', { fillId: 'f-late', orderId: 'co-stop', executorId: HM, accountId: 'a1', mode: 'paper', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', qty: '0.01', price: '68,420', fee: '0.34', source: 'external' }),
      ],
      approvals: [approval({ outcome: 'rejected', decidedBy: 'session', decisionSource: 'withdrawn', remainingMs: 0, deadline: at(3) })],
    }), expectText: ['审批撤回', '执行会话已停止', '已撤销', '对账完成 · 无差异'],
  },
  {
    id: 'edge-compact-approval', label: '精简模式待审批', group: '密度', mode: 'compact',
    view: view({
      activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'action/call', { actionId: 'a-compact', name: 'order.place', actor: 'agent', agentSessionId: 'agent-1', admission: 'next-step', target: { kind: 'executor', executorId: HK, accountId: 'a3' }, args: { instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' }, side: 'buy', type: 'limit', qty: '100', price: '380.20' } })],
      approvals: [approval({ actionId: 'a-compact' })],
    }), expectText: ['待审批'],
  },
  {
    id: 'edge-reconcile-snapshot', label: '对账快照', group: '对账',
    view: view({ activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'reconcile/snapshot', { executorId: HK, accountId: 'a3' })] }),
    expectText: ['对账进行中'],
  },
  {
    id: 'edge-stream-connected', label: '实时连接恢复', group: '系统',
    view: view({ activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'stream/connected', {})] }),
    expectText: ['实时连接恢复'],
  },
  {
    id: 'edge-checkpoint-created', label: '检查点', group: '系统',
    view: view({ activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'checkpoint/created', { coversThroughSeq: 1 })] }),
    expectText: ['会话状态更新'],
  },
  {
    id: 'edge-watch-closed', label: '行情关闭', group: '系统',
    view: view({ activity: [ev(1, 'cycle/start', { cycleId: 'cy1' }), ev(2, 'market/watch-closed', { watchId: 'w1' })] }),
    expectText: ['行情关闭'],
  },
];

const DESIGN_CASES: readonly UiCase[] = CHAT_CASES.map((testCase) => ({
  id: `design-${testCase.id}`,
  label: testCase.label,
  group: '设计稿 11 例',
  mode: 'balanced',
  view: testCase.view,
  ...(testCase.expectKind === undefined ? {} : { expectKind: testCase.expectKind }),
  expectText: testCase.expectText,
}));

export const UI_CASES: readonly UiCase[] = [...DESIGN_CASES, ...EDGE_CASES];

export function renderCaseDocument(testCase: UiCase): string {
  /* 静态渲染不跑 OrderCardFrame 的样式注入，这里把执行器订单卡的样式一起带上。 */
  return renderPackageCase({ view: testCase.view }, testCase.mode ?? 'balanced')
    .replace('</head>', `<style>${ORDER_CARD_CSS}</style></head>`);
}
