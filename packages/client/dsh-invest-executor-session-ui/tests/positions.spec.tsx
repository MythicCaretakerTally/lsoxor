// free signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { buildDockViews } from '../src/views.tsx';
import { createSessionUiState, reduceSessionUi } from '../src/state.ts';
import { flush, HM, mount, sessionView, ticketFormFor } from './helpers.ts';

function positionsHtml(view = sessionView(), executorIds = view.executors.map((entry) => entry.executorId)): string {
  const ui = reduceSessionUi(createSessionUiState({ executorIds }), { type: 'select-all-executors' });
  return renderToStaticMarkup(
    <>{buildDockViews({ loadOrderForm: ticketFormFor, view, ui, onSubmitTicket: () => {} }).positions}</>,
  );
}

it('draws the account strip and the per-position facts grid', () => {
  const html = positionsHtml();
  expect(html).toContain('持仓账本');
  expect(html).toContain('永续 · 模拟 · USDT');
  expect(html).toContain('a1');
  for (const label of ['权益', '持仓市值', '总市值', '未实现盈亏', '敞口', '持仓占比', '开仓价格', '标记价格', '市值', '盈亏', '持仓数量', '成本']) {
    expect(html).toContain(label);
  }
  expect(html).toContain('data-pos-row');
  // 港股是「持有」，不是多空。
  expect(html).toContain('data-pos-side="flat"');
  expect(html).toContain('持有');
});

it('uses the executor kind for the side badge and the account equity for the ratio', () => {
  const base = sessionView();
  const view = {
    ...base,
    accounts: base.accounts.map((account) => account.accountId === 'a1' ? { ...account, equity: '10842.20' } : account),
    positions: [{
      executorId: HM, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'paper' as const,
      qty: '0.05', avg: '68418', mark: '68420.5', unrealizedPnl: '0.13', notional: '3421.03',
    }],
  };
  const long = positionsHtml(view, [HM]);
  expect(long).toContain('data-pos-side="long"');
  expect(long).toContain('多头');
  // 3421.03 / 10842.20 = 31.6%。
  expect(long).toContain('31.6%');
  expect(long).toContain('+0.13');

  const short = positionsHtml({ ...view, positions: [{ ...view.positions[0]!, qty: '-0.05' }] }, [HM]);
  expect(short).toContain('data-pos-side="short"');
  expect(short).toContain('空头');
});

it('keeps missing position fields as em dashes instead of inventing numbers', () => {
  const view = {
    ...sessionView(),
    positions: [{
      executorId: HM, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'paper' as const,
      qty: '0.05', avg: '68418',
    }],
  };
  const html = positionsHtml(view, [HM]);
  expect(html).toContain('—');
  expect(html).not.toContain('NaN');
  expect(html).not.toContain('undefined');
});

it('turns a position action into a seeded order ticket', async () => {
  const base = sessionView();
  const view = {
    ...base,
    accounts: base.accounts.map((account) => account.accountId === 'a1' ? { ...account, equity: '10842.20' } : account),
    positions: [{
      executorId: HM, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'paper' as const,
      qty: '0.05', avg: '68418', mark: '68420.5', unrealizedPnl: '0.13', notional: '3421.03',
    }],
  };
  const ui = createSessionUiState({ executorIds: [HM] });
  const actions: string[] = [];
  const views = buildDockViews({ loadOrderForm: ticketFormFor,
    view,
    ui,
    onSubmitTicket: () => {},
    onPositionAction: (position, action) => actions.push(`${position.instrument.ticker}:${action}`),
  });
  const shell = mount(<>{views.positions}</>);
  await flush(() => { (shell.query('[data-pos-action="close"]') as HTMLButtonElement).click(); });
  expect(actions).toEqual(['BTCUSDT:close']);

  const seeded = buildDockViews({ loadOrderForm: ticketFormFor,
    view: { ...view, approvals: [] },
    ui: reduceSessionUi(ui, { type: 'select-tab', tab: 'order' }),
    onSubmitTicket: () => {},
    ticketSeed: {
      executorId: HM, instrument: 'BTCUSDT', side: 'sell', type: 'market',
      qty: '0.05', reduceOnly: true, nonce: 1,
    },
  });
  const tree = mount(<>{seeded.order}</>);
  await flush(() => {});
  const html = tree.container.innerHTML;
  expect(html).toContain('data-side="sell"');
  expect(html).toContain('卖出 / 做空 BTCUSDT');
  expect(html).toContain('data-ticket-position');
  tree.unmount();
})

it('盈亏方向挂在涨跌类上,为 0 或缺席时不上色', () => {
  const base = sessionView();
  const rowOf = (unrealizedPnl?: string) => ({
    ...base,
    positions: [{
      executorId: HM, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'paper' as const,
      qty: '0.05', avg: '68418', mark: '68420.5', notional: '3421.03',
      ...(unrealizedPnl === undefined ? {} : { unrealizedPnl }),
    }],
  });
  expect(positionsHtml(rowOf('0.13'), [HM])).toContain('dsh-invest-executor-session-pos-up');
  expect(positionsHtml(rowOf('-0.13'), [HM])).toContain('dsh-invest-executor-session-pos-down');
  const zero = positionsHtml(rowOf('0'), [HM]);
  expect(zero).not.toContain('dsh-invest-executor-session-pos-up');
  expect(zero).not.toContain('dsh-invest-executor-session-pos-down');
  const missing = positionsHtml(rowOf(), [HM]);
  expect(missing).not.toContain('dsh-invest-executor-session-pos-up');
  expect(missing).not.toContain('dsh-invest-executor-session-pos-down');
});

it('does not divide an inverse position USD notional by BTC equity', () => {
  const base = sessionView();
  const view = {
    ...base,
    portfolio: { ...base.portfolio, byAccount: [{ ...base.portfolio.byAccount[0]!, currency: 'BTC', exposure: '0.01052632' }] },
    executors: base.executors.map((entry) => entry.executorId === HM ? { ...entry, marketType: 'inverse-btc' } : entry),
    accounts: base.accounts.map((entry) => entry.accountId === 'a1' ? { ...entry, currency: 'BTC', equity: '1.5' } : entry),
    positions: [{
      executorId: HM, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSD_PERP' }, mode: 'paper' as const,
      qty: '10', avg: '90000', mark: '95000', unrealizedPnl: '0.0005', notional: '1000',
      leverage: 20, liquidationPrice: '80000',
    }],
  };
  const html = positionsHtml(view, [HM]);
  expect(html).toContain('BTCUSD_PERP');
  expect(html).toContain('保证金 (BTC)');
  expect(html).toContain('强平价格 (USD)');
  expect(html).toContain('+0.0005');
  expect(html).toContain('0.7%');
  // 名义 USD ÷ 权益 BTC 无意义；不画 100% 的假持仓占比。
  expect(html).not.toContain('100.0%');
});
