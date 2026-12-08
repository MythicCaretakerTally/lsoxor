// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TrajectoryView } from '../src/TrajectoryView.tsx';
import {
  buildTrajectoryModel,
  buildTrajectoryTimeline,
  filterTrajectoryModel,
} from '../src/trajectory-model.ts';
import { translatorFor } from '../src/i18n.ts';
import { createTrajectoryCopy, eventTitle } from '../src/trajectory-copy.ts';
import { flush, mount, sessionView } from './helpers.ts';

const BASE_TIME = new Date(2026, 10, 21, 14, 3, 20, 120).getTime();

function activityView() {
  const base = sessionView();
  const executorId = base.executors[0]!.executorId;
  const event = (offset: number, seq: number, type: string, data: unknown) => ({
    seq, time: BASE_TIME + offset, type, data,
  });
  return {
    ...base,
    approvals: [],
    asOfSeq: 12,
    activity: [
      event(0, 1, 'session/created', {}),
      event(100, 2, 'session/started', {}),
      event(200, 3, 'scheduler/tick', {
        at: BASE_TIME + 200, scheduledAt: BASE_TIME + 180, cause: 'schedule', evaluated: 2, fired: 1,
      }),
      event(300, 4, 'cycle/start', { turn: 1, cycleId: 'cy_1', stimulus: { kind: 'clock', cause: 'schedule' } }),
      event(500, 6, 'action/call', {
        actionId: 'act-1', name: 'order.place', actor: 'agent', admission: 'next-step',
        target: { kind: 'executor', executorId, accountId: 'a1' },
        args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68420' },
        rationale: '突破后补仓',
      }),
      event(600, 7, 'risk/assess', {
        actionId: 'act-1', verdict: 'ask', policy: 'human-approval', reason: '超过单笔上限',
      }),
      event(700, 8, 'order/ack', {
        executorId, accountId: 'a1', mode: 'paper', clientOrderId: 'c1', status: 'ack', qty: 0.05, price: 68420,
      }),
      event(800, 9, 'fill/fill', {
        fillId: 'f1', orderId: 'c1', executorId, accountId: 'a1', mode: 'paper',
        qty: 0.05, price: 68420, fee: 0.1, source: 'session',
      }),
      event(1000, 11, 'cycle/end', { turn: 1, cycleId: 'cy_1', reason: 'completed' }),
      event(1100, 12, 'error/raised', { code: 'venue_timeout', retryable: true, message: 'venue_timeout' }),
    ],
  };
}

function viewHtml(locale: 'zh' | 'en' = 'zh'): string {
  return renderToStaticMarkup(<TrajectoryView view={activityView()} t={translatorFor(locale)} />);
}

/** React 受控 input 需要走原生 setter，再派发 input 事件。 */
function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('folds turn boundaries into sticky groups and keeps clock ticks with their turn', () => {
  const model = buildTrajectoryModel(activityView(), translatorFor('zh'));
  expect(model.groups.map((group) => group.title)).toEqual(['会话开始', '第 1 轮', '轮间事件']);
  expect(model.groups[1]!.rows.map((row) => row.type)).toContain('scheduler/tick');
  expect(model.groups[1]!.rows).toHaveLength(5);
  expect(model.groups[1]!.reason).toBe('completed');
  expect(model.groups[1]!.trigger).toBe('时钟推进 #3');
  expect(model.groups[2]!.rows.map((row) => row.type)).toEqual(['error/raised']);
  expect(model.rows).toBe(8);
  expect(model.errors).toBe(1);
});

it('turns raw events into compact facts without hiding the diagnostic source', () => {
  const model = buildTrajectoryModel(activityView(), translatorFor('zh'));
  const action = model.groups[1]!.rows.find((row) => row.type === 'action/call')!;
  expect(action.title).toBe('提交订单');
  expect(action.summary).toContain('BTCUSDT');
  expect(action.summary).toContain('买入');
  expect(action.summary).toContain('0.05');
  expect(action.summary).toContain('68420');
  expect(action.body).toBe('突破后补仓');
  const risk = model.groups[1]!.rows.find((row) => row.type === 'risk/assess')!;
  expect(risk.status).toEqual({ label: '待审批', tone: 'warn' });
  expect(risk.summary).toContain('超过单笔上限');
  const fill = model.groups[1]!.rows.find((row) => row.type === 'fill/fill')!;
  expect(fill.status).toEqual({ label: '已成交', tone: 'ok' });
  expect(fill.summary).toContain('68420');
  const error = model.groups[2]!.rows[0]!;
  expect(error.tone).toBe('bad');
  expect(error.status).toEqual({ label: '错误', tone: 'bad' });
});

it('filters by AND search, event family and issues', () => {
  const model = buildTrajectoryModel(activityView(), translatorFor('zh'));
  const byPrice = filterTrajectoryModel(model, { query: '68420', category: 'all', onlyIssues: false });
  expect(byPrice.rows).toBe(3);
  const bySymbolAndSide = filterTrajectoryModel(model, { query: 'BTCUSDT 买入', category: 'all', onlyIssues: false });
  expect(bySymbolAndSide.rows).toBe(1);
  const trades = filterTrajectoryModel(model, { query: '', category: 'trade', onlyIssues: false });
  expect(trades.groups.flatMap((group) => group.rows.map((row) => row.type))).toEqual(['order/ack', 'fill/fill']);
  const issues = filterTrajectoryModel(model, { query: '', category: 'all', onlyIssues: true });
  expect(issues.groups.flatMap((group) => group.rows.map((row) => row.type))).toEqual(['error/raised']);
  const none = filterTrajectoryModel(model, { query: '不存在的关键词', category: 'all', onlyIssues: false });
  expect(none.groups).toHaveLength(0);
  expect(none.rows).toBe(0);
});

it('drops everything but the groups when no filter is active, so empty turns stay visible', () => {
  const base = activityView();
  const view = {
    ...base,
    activity: [
      { seq: 1, time: BASE_TIME, type: 'session/created', data: {} },
      { seq: 2, time: BASE_TIME + 100, type: 'cycle/start', data: { turn: 1, trigger: { kind: 'clock', tickSeq: 1 } } },
      { seq: 3, time: BASE_TIME + 100, type: 'cycle/end', data: { turn: 1, reason: 'heartbeat' } },
    ],
  };
  const model = buildTrajectoryModel(view, translatorFor('zh'));
  expect(model.groups).toHaveLength(2);
  expect(model.groups[1]!.rows).toHaveLength(0);
  expect(model.rows).toBe(1);
  const html = renderToStaticMarkup(<TrajectoryView view={view} t={translatorFor('zh')} />);
  expect(html).toContain('第 1 轮');
  expect(html).toContain('空 tick');
  expect((html.match(/data-trajectory-row/g) ?? [])).toHaveLength(1);
});

it('renders a bilingual trajectory with summary, filters and timeline', () => {
  const zh = viewHtml('zh');
  expect(zh).toContain('执行轨迹');
  expect(zh).toContain('已读到 #12');
  expect(zh).toContain('8 条事件');
  expect(zh).toContain('全部折叠');
  expect(zh).toContain('搜索轨迹');
  expect(zh).toContain('活动概览');
  expect(zh).toContain('第 1 轮');
  expect(zh).toContain('时钟推进 #3');
  expect(zh).toContain('data-trajectory-segment');
  expect((zh.match(/data-trajectory-row/g) ?? [])).toHaveLength(8);
  expect(zh).toContain('提交订单');
  expect(zh).toContain('BTCUSDT');

  const en = viewHtml('en');
  expect(en).toContain('Execution trajectory');
  expect(en).toContain('8 events');
  expect(en).toContain('Turn 1');
  expect(en).toContain('Place order');
  expect(en).toContain('Activity overview');
});

it('opens the inspector, filters from the toolbar, and folds every group', async () => {
  const page = mount(<TrajectoryView view={activityView()} t={translatorFor('zh')} />);
  const rows = page.queryAll('[data-trajectory-row]');
  expect(rows).toHaveLength(8);

  const actionRow = rows.find((row) => row.textContent?.includes('提交订单'))!;
  await flush(() => { (actionRow.querySelector('button') as HTMLButtonElement).click(); });
  const panel = page.query('[data-trajectory-detail-panel]');
  expect(panel).not.toBeNull();
  expect(panel!.textContent).toContain('动作 id');
  expect(panel!.textContent).toContain('原始 JSON');
  expect(panel!.textContent).toContain('突破后补仓');

  await flush(() => { (page.query('[data-trajectory-filter="trade"]') as HTMLButtonElement).click(); });
  expect(page.queryAll('[data-trajectory-row]')).toHaveLength(2);
  expect(page.text()).toContain('匹配 2 / 8 条');
  await flush(() => { (page.query('[data-trajectory-clear]') as HTMLButtonElement).click(); });
  expect(page.queryAll('[data-trajectory-row]')).toHaveLength(8);

  await flush(() => { (page.query('[data-trajectory-collapse-all]') as HTMLButtonElement).click(); });
  expect(page.queryAll('[data-trajectory-row]')).toHaveLength(0);
  expect(page.queryAll('[data-trajectory-group-head]')).toHaveLength(3);
  await flush(() => { (page.query('[data-trajectory-collapse-all]') as HTMLButtonElement).click(); });
  expect(page.queryAll('[data-trajectory-row]')).toHaveLength(8);

  typeInto(page.query('[data-trajectory-search]') as HTMLInputElement, '68420');
  await Promise.resolve();
  expect(page.text()).toContain('匹配 3 / 8 条');
  expect(page.queryAll('[data-trajectory-row]')).toHaveLength(3);
  typeInto(page.query('[data-trajectory-search]') as HTMLInputElement, '');
  await Promise.resolve();
  expect(page.queryAll('[data-trajectory-row]')).toHaveLength(8);
});

it('falls back to the request inbox when the live event stream is empty', () => {
  const base = sessionView();
  const model = buildTrajectoryModel(base, translatorFor('zh'));
  expect(model.fromActivity).toBe(false);
  expect(model.groups).toHaveLength(1);
  expect(model.groups[0]!.title).toBe('请求收件箱');
  expect(model.groups[0]!.fallback).toBe(true);
  expect(model.rows).toBe(base.inbox.length);
  const html = renderToStaticMarkup(<TrajectoryView view={base} t={translatorFor('zh')} />);
  expect(html).toContain('请求收件箱');
  expect(html).toContain('实时事件流尚未到达');
  expect((html.match(/data-trajectory-row/g) ?? [])).toHaveLength(base.inbox.length);
});

it('shows a searchable empty state instead of a blank pane', () => {
  const base = sessionView();
  const view = { ...base, inbox: [], activity: [] };
  const html = renderToStaticMarkup(<TrajectoryView view={view} t={translatorFor('zh')} />);
  expect(html).toContain('还没有轨迹事件');
  expect(html).toContain('data-trajectory-empty');
  expect(html).not.toContain('data-trajectory-timeline');
});

it('keeps timeline segments at one per row and degrades only for very long logs', () => {
  const model = buildTrajectoryModel(activityView(), translatorFor('zh'));
  const timeline = buildTrajectoryTimeline(model.groups);
  expect(timeline.filter((item) => item.kind === 'row')).toHaveLength(8);
  const many = {
    ...activityView(),
    activity: Array.from({ length: 400 }, (_, index) => ({
      seq: index + 1,
      time: BASE_TIME + index,
      type: index % 20 === 0 ? 'error/raised' : 'scheduler/tick',
      data: { cause: 'schedule', coalescedCount: 0, barCount: index },
    })),
  };
  const longModel = buildTrajectoryModel(many, translatorFor('zh'));
  const longTimeline = buildTrajectoryTimeline(longModel.groups);
  expect(longTimeline.every((item) => item.kind === 'group')).toBe(true);
});

it('names forced liquidation in the trajectory vocabulary', () => {
  const copy = createTrajectoryCopy(translatorFor('zh'));
  expect(eventTitle(copy, 'risk/liquidation')).toBe('强制平仓');
  expect(copy.orderKind['liquidation']).toBe('强平');
});


it('轨迹事件用可读事件名称展示，不把内部事件 id 摊给用户', () => {
  const html = viewHtml('zh');
  expect(html).toContain('data-trajectory-event-type');
  expect(html).toContain('订单受理');
  expect(html).not.toContain('>order/ack<');
});


it('action/result 的行摘要用动作名称，不显示 actionId', () => {
  const view = activityView();
  view.activity = [...view.activity, {
    seq: 20, time: BASE_TIME + 2_000, type: 'action/result', data: { actionId: 'act-1', status: 'accepted' },
  }];
  const model = buildTrajectoryModel(view, translatorFor('zh'));
  const row = model.groups.flatMap((group) => group.rows).find((entry) => entry.type === 'action/result')!;
  expect(row.summary).toBe('提交订单');
  expect(row.summary).not.toContain('act-1');
});
