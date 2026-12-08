// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { AccountView, ExecutorView, PositionView } from 'dsh-invest-executor-api';
import { PositionCardFrame, type PositionCardFrameProps } from '../src/position-card-frame.tsx';
import { POSITION_CARD_CSS } from '../src/position-card-frame-styles.ts';

const executor: ExecutorView = {
  executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper',
  accountId: 'a1', venue: 'binance', health: 'ok',
};
const account: AccountView = {
  accountId: 'a1', executorId: 'paper:binance:linear-usdt', label: 'Binance', mode: 'paper', venue: 'binance', equity: '10842.20', currency: 'USDT',
};
const position: PositionView = {
  executorId: executor.executorId, accountId: account.accountId, instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'paper',
  qty: '0.05', avg: '68418', mark: '68420.5', unrealizedPnl: '0.13', notional: '3421.03',
};
const venue = { mark: 'B', accent: '#f0b90b', name: 'Binance' };

function render(overrides: Partial<PositionCardFrameProps> = {}): string {
  return renderToStaticMarkup(
    <PositionCardFrame t={undefined} executor={executor} account={account} position={position} venue={venue} provider="binance" {...overrides} />,
  );
}

it('renders the position slip with side, PnL, price ladder and share', () => {
  const html = render();
  expect(html).toContain('data-pos-row');
  expect(html).toContain('data-executor-ui="binance"');
  expect(html).toContain('data-executor-ui-slot="position"');
  expect(html).toContain('data-pos-side="long"');
  expect(html).toContain('BTCUSDT');
  expect(html).toContain('多头');
  expect(html).toContain('+0.13');
  expect(html).toContain('+0.004%');
  expect(html).toContain('68,418');
  expect(html).toContain('68,420.5');
  expect(html).toContain('3,421.03');
  expect(html).toContain('31.6%');
  // 成本 = 开仓价 × |数量|，是卡面上唯一不在别处出现的量。
  expect(html).toContain('成本 3,420.90 USDT');
  // 模拟盘不占卡面；实盘才有风险签。
  expect(html).not.toContain('data-mode="paper"');
  expect(html).not.toContain('data-pos-action');
});

it('uses the executor kind for the side and draws the absolute quantity', () => {
  const short = render({ position: { ...position, qty: '-1.5', avg: '3450.2', mark: '3402.8', unrealizedPnl: '71.1', notional: '5104.2' } });
  expect(short).toContain('data-pos-side="short"');
  expect(short).toContain('空头');
  expect(short).toContain('1.5');
  expect(short).not.toContain('-1.5');
  expect(short).toContain('+1.37%');

  const spot = render({ executor: { ...executor, kind: 'spot' }, position: { ...position, qty: '1.5' } });
  expect(spot).toContain('data-pos-side="flat"');
  expect(spot).toContain('持有');
});

it('labels stock quantities as shares only when the provider says so', () => {
  const shares = render({ executor: { ...executor, kind: 'hk' }, quantityUnit: 'shares', position: { ...position, qty: '100' } });
  expect(shares).toContain('100<small>股</small>');
  expect(render()).toContain('持仓数量');
});

it('colors PnL by the host up/down palette', () => {
  expect(render()).toContain('var(--dsh-invest-up');
  expect(render({ position: { ...position, unrealizedPnl: '-0.13' } })).toContain('var(--dsh-invest-down');
});

it('only draws actions when the caller can submit them', () => {
  const onAction = vi.fn();
  const html = render({ onAction });
  expect(html).toContain('data-pos-action="close"');
  expect(html).toContain('data-pos-action="protect"');
  expect(render({ onAction, readOnly: true })).not.toContain('data-pos-action');
  const noProtect = render({ onAction, canProtect: false });
  expect(noProtect).toContain('data-pos-action="close"');
  expect(noProtect).not.toContain('data-pos-action="protect"');
});

it('keeps missing fields as em dashes instead of inventing numbers', () => {
  const html = render({
    position: { executorId: executor.executorId, accountId: account.accountId, instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'paper', qty: '0.05', avg: '68418' },
    account: { ...account, equity: null },
  });
  expect(html).toContain('—');
  expect(html).not.toContain('NaN');
  expect(html).not.toContain('31.6%');
});

it('keeps the side colors tied to the host palette in the stylesheet', () => {
  expect(POSITION_CARD_CSS).toContain('[data-pos-side="long"] { --dsh-pos-side: var(--dsh-invest-up');
  expect(POSITION_CARD_CSS).toContain('[data-pos-side="short"] { --dsh-pos-side: var(--dsh-invest-down');
});

it('labels amounts and prices with the settle/quote unit', () => {
  const html = render();
  expect(html).toContain('未实现盈亏 (USDT)');
  expect(html).toContain('名义价值 (USDT)');
  expect(html).toContain('开仓价格 (USDT)');
  expect(html).toContain('标记价格 (USDT)');
});

it('surfaces leverage, margin and liquidation when the venue reports them', () => {
  const html = render({
    position: { ...position, leverage: 20, marginMode: 'cross', liquidationPrice: '53285.73' },
  });
  expect(html).toContain('全仓 20x');
  // 3421.03 / 20 = 171.05，按保证金口径回报率是 0.13 / 171.05。
  expect(html).toContain('保证金 (USDT)');
  expect(html).toContain('171.05');
  expect(html).toContain('强平价格 (USDT)');
  expect(html).toContain('53,285.73');
  expect(html).toContain('盈亏 / 保证金');
  expect(html).toContain('+0.076%');
});

it('falls back to the account leverage and margin mode', () => {
  const html = render({ account: { ...account, leverage: 10, marginMode: 'isolated' } });
  expect(html).toContain('逐仓 10x');
  expect(html).toContain('保证金 (USDT)');
});

it('uses the inverse market units instead of the settle currency for prices', () => {
  const inverse = render({
    executor: { ...executor, marketType: 'inverse-btc' },
    account: { ...account, currency: 'BTC', equity: '1.5' },
    position: {
      executorId: executor.executorId, accountId: account.accountId, instrument: { venue: 'binance', ticker: 'BTCUSD_PERP' }, mode: 'paper',
      qty: '10', avg: '90000', mark: '95000', notional: '1000', unrealizedPnl: '0.0005',
      liquidationPrice: '80000', leverage: 20,
    },
  });
  expect(inverse).toContain('未实现盈亏 (BTC)');
  expect(inverse).toContain('名义价值 (USD)');
  expect(inverse).toContain('开仓价格 (USD)');
  expect(inverse).toContain('保证金 (BTC)');
  expect(inverse).toContain('强平价格 (USD)');
  expect(inverse).toContain('80,000');
  // 1000 / 20 / 95000 = 0.000526 BTC。
  expect(inverse).toContain('0.000526');
  // 反向合约的「成本 = 价格 × 张数」不是同一个量纲，不画。
  expect(inverse).not.toContain('成本');
});

it('A 股现金账户按三列对齐，可卖/今日买入带股，动作为卖出且没有保护单', () => {
  const html = render({
    executor: { ...executor, executorId: 'paper:tencent:stock', pluginId: 'tencent', kind: 'stock', venue: 'tencent' },
    account: { ...account, executorId: 'paper:tencent:stock', venue: 'tencent', currency: 'CNY', equity: '99995' },
    position: {
      ...position, instrument: { venue: 'tencent', market: 'stock', ticker: 'sh600022' }, qty: '100', avg: '1.16', mark: '1.16',
      unrealizedPnl: '0', notional: '116', sellable: '0', todayQty: '100',
    },
    quantityUnit: 'shares',
    canProtect: false,
    onAction: vi.fn(),
  });
  expect(html).toContain('data-cols="3"');
  expect(html).toContain('可卖');
  expect(html).toContain('今日买入');
  expect(html).toContain('100<small>股</small>');
  expect(html).toContain('data-pos-action="close"');
  expect(html).not.toContain('data-pos-action="protect"');
  expect(html).toContain('>卖出<');
  expect(html).not.toContain('>平仓<');
});
