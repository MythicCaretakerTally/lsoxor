// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { translatorFor } from '../src/i18n.ts';
import { TradeView } from '../src/TradeView.tsx';
import { sessionView } from './helpers.ts';

it('uses host account summaries for the cards and keeps a slot for the Vela curve', () => {
  const html = renderToStaticMarkup(
    <TradeView
      t={translatorFor('zh')}
      view={sessionView()}
      selectedAccountIds={['a1']}
      tradeStats={{ a1: { equity: 1200, pnl: 12.34, dayPnl: -3.21, positionsValue: 200, cash: 800, startingEquity: 1187.66 } }}
      equityCard={<div data-testid="host-equity">vela</div>}
    />,
  );
  expect(html).toContain('未实现盈亏');
  expect(html).toContain('1,200.00');
  expect(html).toContain('+12.34');
  expect(html).toContain('持仓市值');
  expect(html).toContain('16.67%');
  expect(html).toContain('现金');
  expect(html).toContain('800.00');
  expect(html).toContain('挂单 · 审批');
  expect(html).toContain('data-testid="host-equity"');
  expect(html).not.toContain('data-equity-placeholder');
});

it('可用资金与购买力来自账户快照，缺省时不渲染这两格', () => {
  const withMetrics = renderToStaticMarkup(
    <TradeView t={translatorFor('zh')} view={sessionView()} selectedAccountIds={['a1']}
      tradeStats={{ a1: { equity: 1200, pnl: 12, positionsValue: 200, cash: 800, availableCash: 650, buyingPower: 1300 } }} />,
  );
  expect(withMetrics).toContain('data-account-available');
  expect(withMetrics).toContain('可用资金');
  expect(withMetrics).toContain('650.00');
  expect(withMetrics).toContain('data-account-buying-power');
  expect(withMetrics).toContain('购买力');
  expect(withMetrics).toContain('1,300.00');

  const withoutMetrics = renderToStaticMarkup(
    <TradeView t={translatorFor('zh')} view={sessionView()} selectedAccountIds={['a1']}
      tradeStats={{ a1: { equity: 1200, pnl: 12, positionsValue: 200, cash: 800 } }} />,
  );
  expect(withoutMetrics).not.toContain('data-account-available');
  expect(withoutMetrics).not.toContain('data-account-buying-power');
});

it('冻结资金、当日/已实现盈亏、保证金与风险率按快照字段渲染，缺省时不出现', () => {
  const withMetrics = renderToStaticMarkup(
    <TradeView t={translatorFor('zh')} view={sessionView()} selectedAccountIds={['a1']}
      tradeStats={{ a1: {
        equity: 1200, pnl: 12, positionsValue: 200, cash: 800,
        frozenCash: 150, dayPnl: -3.5, realizedPnl: 25, margin: 300, maintenanceMargin: 120, riskRatio: 0.25,
      } }} />,
  );
  expect(withMetrics).toContain('data-account-frozen');
  expect(withMetrics).toContain('冻结资金');
  expect(withMetrics).toContain('150.00');
  expect(withMetrics).toContain('data-account-day-pnl');
  expect(withMetrics).toContain('当日盈亏');
  expect(withMetrics).toContain('-3.50');
  expect(withMetrics).toContain('data-account-realized');
  expect(withMetrics).toContain('已实现盈亏');
  expect(withMetrics).toContain('+25.00');
  expect(withMetrics).toContain('data-account-margin');
  expect(withMetrics).toContain('保证金');
  expect(withMetrics).toContain('300.00');
  expect(withMetrics).toContain('data-account-maintenance');
  expect(withMetrics).toContain('维持保证金');
  expect(withMetrics).toContain('120.00');
  expect(withMetrics).toContain('data-account-risk-ratio');
  expect(withMetrics).toContain('风险率');
  expect(withMetrics).toContain('0.25');

  const withoutMetrics = renderToStaticMarkup(
    <TradeView t={translatorFor('zh')} view={sessionView()} selectedAccountIds={['a1']}
      tradeStats={{ a1: { equity: 1200, pnl: 12, positionsValue: 200, cash: 800 } }} />,
  );
  for (const key of ['frozen', 'day-pnl', 'realized', 'margin', 'maintenance', 'risk-ratio']) {
    expect(withoutMetrics).not.toContain(`data-account-${key}`);
  }
});

it('falls back to the view projection and the placeholder without host data', () => {
  const html = renderToStaticMarkup(<TradeView t={translatorFor('zh')} view={sessionView()} />);
  expect(html).toContain('data-equity-placeholder');
  expect(html).toContain('data-kpi="equity"');
});

it('renders the two CSV download actions when the host provides them', () => {
  const html = renderToStaticMarkup(
    <TradeView t={translatorFor('zh')} view={sessionView()} onDownloadTransactions={() => {}} onDownloadPositions={() => {}} />,
  );
  expect(html).toContain('data-trade-download="transactions"');
  expect(html).toContain('data-trade-download="positions"');
  expect(html).toContain('transaction.csv');
  expect(html).toContain('position.csv');
});

it('选中多个币种时保留账户数字，不加总为组合金额', () => {
  const stat = { equity: 1234, pnl: 12, positionsValue: 200 };
  const html = renderToStaticMarkup(<TradeView view={sessionView()} selectedAccountIds={['a1', 'a3']}
    tradeStats={{ a1: stat, a3: stat }} />);
  expect(html).toContain('1,234.00');
  expect(html).not.toContain('2,468.00');
  expect(html).not.toContain('53,342.20');
});
