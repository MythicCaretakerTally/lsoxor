import type { AccountView, FillView } from 'dsh-invest-executor-api';
import type { Translate } from 'dsh-invest-executor-ticket';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FillCardFrame } from '../src/fill-card-frame.tsx';
import { FILL_CARD_CSS } from '../src/fill-card-frame-styles.ts';

const account: AccountView = {
  accountId: 'a1', executorId: 'paper:binance:linear-usdt', label: 'Binance', mode: 'paper', venue: 'binance', equity: '10000', currency: 'USDT',
};
const fill: FillView = {
  fillId: 'f1', orderId: 'c1', executorId: 'paper:binance:linear-usdt', accountId: 'a1', mode: 'paper',
  qty: '0.05', price: '68418', fee: '1.71', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', source: 'session', time: 1_790_000_000_000,
};
const venue = { mark: 'B', accent: '#f0b90b', name: 'Binance' };

it('renders the fill slip with side, source, amount, fee and the fill id', () => {
  const html = renderToStaticMarkup(
    <FillCardFrame t={undefined} account={account} fill={fill} provider="binance" venue={venue} />,
  );
  expect(html).toContain('data-compact="true"');
  expect(html).toContain('data-executor-ui="binance"');
  expect(html).toContain('data-executor-ui-slot="fill"');
  expect(html).toContain('data-fill-source="session"');
  expect(html).toContain('data-order-side="buy"');
  expect(html).toContain('BTCUSDT');
  expect(html).toContain('买入');
  expect(html).toContain('成交');
  expect(html).toContain('0.05 @ 68,418');
  expect(html).toContain('≈ 3,420.90 USDT');
  expect(html).toContain('dsh-invest-executor-fill-sep');
  expect(html).toContain('手续费 1.71 USDT');
  expect(html).toContain('Binance');
  expect(html).toContain('f1');
  expect(html).not.toContain('data-fill-source="external"');
});

it('marks external and reconciled fills without turning the filled stamp into a warning', () => {
  const external = renderToStaticMarkup(
    <FillCardFrame
      t={undefined}
      account={account}
      fill={{ ...fill, source: 'external', side: 'sell', mode: 'live' }}
      provider="binance"
      venue={venue}
    />,
  );
  expect(external).toContain('data-fill-source="external"');
  expect(external).toContain('外部成交');
  expect(external).toContain('卖出');
  expect(external).toContain('实盘');
  expect(external).toContain('成交');

  const reconciled = renderToStaticMarkup(
    <FillCardFrame
      t={undefined}
      account={account}
      fill={{ ...fill, source: 'reconciled' }}
      provider="binance"
      venue={venue}
    />,
  );
  expect(reconciled).toContain('data-fill-source="reconciled"');
  expect(reconciled).toContain('对账补记');
});

it('uses the English copy and omits fields the fill does not carry', () => {
  const t = Object.assign((key: string) => key, { locale: 'en' }) as Translate;
  const html = renderToStaticMarkup(
    <FillCardFrame t={t} account={account} fill={{ ...fill, fee: undefined, side: 'sell' }} provider="binance" venue={venue} />,
  );
  expect(html).toContain('Sell');
  expect(html).toContain('Filled');
  expect(html).toContain('Notional');
  expect(html).not.toContain('手续费');
  expect(html).not.toContain('Fee');
});

it('keeps direction color on the side label and the filled stamp neutral', () => {
  expect(FILL_CARD_CSS).toContain('[data-order-side="buy"] { --dsh-fill-side: var(--dsh-invest-up, #f6465d); }');
  expect(FILL_CARD_CSS).toContain('[data-order-side="sell"] { --dsh-fill-side: var(--dsh-invest-down, #0ecb81); }');
  expect(FILL_CARD_CSS).toContain('background: color-mix(in srgb, var(--dsw-alias-label-secondary, #5d6673) 8%, transparent);');
  expect(FILL_CARD_CSS).toContain('@container (max-width: 420px)');
});
