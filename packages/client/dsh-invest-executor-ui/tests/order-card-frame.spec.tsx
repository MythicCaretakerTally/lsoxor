// free signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { AccountView, ExecutorView, OrderView } from 'dsh-invest-executor-api';
import { OrderCardFrame } from '../src/order-card-frame.tsx';
import { ORDER_CARD_CSS } from '../src/order-card-frame-styles.ts';
import type { Translate } from 'dsh-invest-executor-ticket';

const executor: ExecutorView = {
  executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper',
  accountId: 'a1', venue: 'binance', health: 'ok',
};
const account: AccountView = {
  accountId: 'a1', executorId: 'paper:binance:linear-usdt', label: 'Binance', mode: 'paper', venue: 'binance', equity: '10000', currency: 'USDT',
};
const order: OrderView = {
  clientOrderId: 'c1', executorId: executor.executorId, accountId: account.accountId, mode: 'paper',
  status: 'partial', qty: '0.05', price: '68420', filledQty: '0.02', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', orderType: 'limit', time: 1_790_000_000_000,
};
const venue = { mark: 'B', accent: '#f0b90b', name: 'Binance' };

it('renders the order slip with side label, quote block, status and cancel', () => {
  const onAction = vi.fn();
  const html = renderToStaticMarkup(
    <OrderCardFrame t={undefined} executor={executor} account={account} order={order} venue={venue} provider="binance" onAction={onAction} />,
  );
  expect(html).toContain('data-dock-order-row');
  expect(html).toContain('data-executor-ui="binance"');
  expect(html).toContain('data-executor-ui-slot="order"');
  expect(html).toContain('data-order-side="buy"');
  expect(html).toContain('data-order-status="partial"');
  expect(html).toContain('BTCUSDT');
  expect(html).toContain('买入');
  expect(html).toContain('限价');
  expect(html).toContain('0.05');
  expect(html).toContain('@ 68,420');
  expect(html).toContain('≈ 3,421 USDT');
  expect(html).toContain('部分成交');
  expect(html).toContain('0.02 / 0.05');
  expect(html).toContain('撤单');
  expect(html).not.toContain('dsh-invest-executor-order-rail');
  expect(html).toContain('data-mode="paper"');
  expect(html).toContain('dsh-invest-executor-order-mode');
});

it('renders the history variant as a compact two-line card without a cancel action', () => {
  const onAction = vi.fn();
  const html = renderToStaticMarkup(
    <OrderCardFrame t={undefined} executor={executor} account={account} order={order} venue={venue} provider="binance" variant="history" onAction={onAction} />,
  );
  expect(html).toContain('data-compact="true"');
  expect(html).toContain('data-mode="paper"');
  expect(html).toContain('data-order-status="partial"');
  expect(html).toContain('data-order-side="buy"');
  expect(html).toContain('BTCUSDT');
  expect(html).toContain('0.05 @ 68,420');
  expect(html).toContain('0.02 / 0.05');
  expect(html).toContain('Binance');
  expect(html).toContain('c1');
  expect(html).not.toContain('data-order-action="cancel"');
});

it('uses the English copy, a filled progress and no cancel without an action', () => {
  const t = Object.assign((key: string) => key, { locale: 'en' }) as Translate;
  const filled: OrderView = { ...order, status: 'filled', filledQty: '0.05', side: 'sell' };
  const html = renderToStaticMarkup(
    <OrderCardFrame t={t} executor={executor} account={account} order={filled} venue={venue} provider="binance" />,
  );
  expect(html).toContain('Sell');
  expect(html).toContain('Filled');
  expect(html).toContain('data-order-side="sell"');
  expect(html).not.toContain('data-order-action="cancel"');
  expect(html).toContain('aria-valuenow="100"');
});


it('direction colors follow the host up/down scheme while status stays semantic', () => {
  expect(ORDER_CARD_CSS).toContain('[data-order-side="buy"] { --dsh-order-side: var(--dsh-invest-up, #f6465d); }');
  expect(ORDER_CARD_CSS).toContain('[data-order-side="sell"] { --dsh-order-side: var(--dsh-invest-down, #0ecb81); }');
  expect(ORDER_CARD_CSS).toContain('[data-tone="done"] { --dsh-order-status: var(--dsw-alias-label-secondary');
  expect(ORDER_CARD_CSS).not.toContain('[data-order-side="buy"] { --dsh-order-side: var(--dsw-alias-state-success-primary');
});

it('marks live orders with a risk badge in both card densities', () => {
  const live: OrderView = { ...order, mode: 'live' };
  const full = renderToStaticMarkup(
    <OrderCardFrame t={undefined} executor={executor} account={account} order={live} venue={venue} provider="binance" />,
  );
  expect(full).toContain('data-mode="live"');
  expect(full).toContain('dsh-invest-executor-order-mode');
  expect(full).toContain('实盘');

  const compact = renderToStaticMarkup(
    <OrderCardFrame t={undefined} executor={executor} account={account} order={live} venue={venue} provider="binance" variant="history" />,
  );
  expect(compact).toContain('data-mode="live"');
  expect(compact).toContain('实盘');
});

it('surfaces the fill ratio, the remaining quantity and the venue order id', () => {
  const html = renderToStaticMarkup(
    <OrderCardFrame
      t={undefined}
      executor={executor}
      account={account}
      order={{ ...order, venueOrderId: 'V-88213' }}
      venue={venue}
      provider="binance"
    />,
  );
  // 0.02 / 0.05 = 40%，剩余 0.03 还在挂着。
  expect(html).toContain('0.02 / 0.05 · 40%');
  expect(html).toContain('剩余 0.03');
  expect(html).toContain('#V-88213');
});

it('labels order types beyond limit/market and marks external orders', () => {
  const html = renderToStaticMarkup(
    <OrderCardFrame
      t={undefined}
      executor={executor}
      account={account}
      order={{ ...order, orderType: 'stop-limit', source: 'external', status: 'submitted' }}
      venue={venue}
      provider="binance"
    />,
  );
  expect(html).toContain('止损限价');
  expect(html).toContain('data-order-source="external"');
  expect(html).toContain('外部单');
});

it('marks external and reconciled orders in the history variant too', () => {
  const external = renderToStaticMarkup(
    <OrderCardFrame t={undefined} executor={executor} account={account} order={{ ...order, source: 'external' }} venue={venue} provider="binance" variant="history" />,
  );
  expect(external).toContain('data-order-source="external"');
  expect(external).toContain('0.02 / 0.05 · 40%');
  const session = renderToStaticMarkup(
    <OrderCardFrame t={undefined} executor={executor} account={account} order={order} venue={venue} provider="binance" variant="history" />,
  );
  expect(session).not.toContain('data-order-source');
});

it('股票类订单把数量标成「股」、价格标成账户币种', () => {
  const html = renderToStaticMarkup(
    <OrderCardFrame
      t={undefined}
      executor={{ ...executor, executorId: 'paper:tencent:stock', pluginId: 'tencent', kind: 'stock', venue: 'tencent' }}
      account={{ ...account, executorId: 'paper:tencent:stock', venue: 'tencent', currency: 'CNY' }}
      order={{ ...order, instrument: { venue: 'tencent', market: 'stock', ticker: 'sh600022' }, qty: '100', price: '1.16' }}
      venue={{ mark: 'T', accent: '#5b9dff', name: 'Tencent' }}
      provider="tencent"
      quantityUnit="shares"
    />,
  );
  expect(html).toContain('数量 (股)');
  expect(html).toContain('价格 (CNY)');
  expect(html).toContain('100');
});

it('改过价的挂单留下「已改单」和原价到新价的摘要', () => {
  const amended: OrderView = { ...order, price: '68500', previousPrice: '68420', previousQty: '0.05' };
  const html = renderToStaticMarkup(
    <OrderCardFrame t={undefined} executor={executor} account={account} order={amended} venue={venue} provider="binance" />,
  );
  expect(html).toContain('data-order-amended');
  expect(html).toContain('已改单');
  expect(html).toContain('data-order-previous-price');
  expect(html).toContain('68,420 → 68,500');
  expect(html).not.toContain('data-order-previous-qty');

  const notAmended = renderToStaticMarkup(
    <OrderCardFrame t={undefined} executor={executor} account={account} order={order} venue={venue} provider="binance" />,
  );
  expect(notAmended).not.toContain('data-order-amended');
});
