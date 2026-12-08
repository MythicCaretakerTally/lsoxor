import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { OrderFormTicket } from '../src/OrderFormTicket.tsx';
import { translatorFor } from '../src/i18n.ts';
import { formTicketProps } from './helpers.ts';

it('renders the ticket in English when the translator says so', () => {
  const en = renderToStaticMarkup(
    <OrderFormTicket {...formTicketProps({ t: translatorFor('en') })} />,
  );
  expect(en).toContain('Order type');
  expect(en).toContain('Order quantity');
  expect(en).toContain('T+1');
  expect(en).not.toContain('订单类型');

  const zh = renderToStaticMarkup(
    <OrderFormTicket {...formTicketProps({ t: translatorFor('zh') })} />,
  );
  expect(zh).toContain('订单类型');
  expect(zh).not.toContain('Order type');
});
