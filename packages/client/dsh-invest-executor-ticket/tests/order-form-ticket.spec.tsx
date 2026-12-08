// free signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { OrderFormTicket } from '../src/OrderFormTicket.tsx';
import { formTicketProps, mount, TEST_FORM } from './helpers.ts';

it('只画表单声明的下单类型', () => {
  const form = {
    ...TEST_FORM,
    entries: [{ type: 'limit', fields: ['price'] as const }],
  };
  const html = renderToStaticMarkup(<OrderFormTicket {...formTicketProps({ form })} />);
  expect((html.match(/data-ticket-type-option=/g) ?? []).length).toBe(1);
  expect(html).not.toContain('data-ticket-type-option="stop-limit"');
  expect(html).toContain('data-ticket-price');
  expect(html).toContain('data-ticket-qty');
});

it('session 字段渲染交易时段选择器，选项来自条目声明', () => {
  const form = {
    ...TEST_FORM,
    entries: [{
      type: 'limit',
      fields: ['price', 'session'] as const,
      sessions: [
        { value: 'regular', label: { zh: '常规时段', en: 'Regular hours' } },
        { value: 'extended', label: { zh: '盘前盘后', en: 'Extended hours' } },
      ],
    }],
  };
  const html = renderToStaticMarkup(<OrderFormTicket {...formTicketProps({ form })} />);
  expect(html).toContain('data-ticket-session');
  expect(html).toContain('常规时段');
  expect(html).toContain('盘前盘后');
  expect(html).toContain('value="extended"');
});

it('form 之外的未知类型不渲染按钮', () => {
  const form = {
    ...TEST_FORM,
    entries: [
      { type: 'limit', fields: ['price'] as const },
      { type: 'mystery', fields: [] as const },
    ],
  };
  const html = renderToStaticMarkup(<OrderFormTicket {...formTicketProps({ form })} />);
  expect(html).not.toContain('data-ticket-type-option="mystery"');
});

it('整手不足时禁用提交；T+1 与涨跌停价画在票面', () => {
  const html = renderToStaticMarkup(
    <OrderFormTicket {...formTicketProps({ draft: { qty: '50', price: '10' } })} />,
  );
  expect(html).toContain('data-ticket-submit');
  expect(html).toMatch(/data-ticket-submit[^>]*disabled/);
  expect(html).toContain('T+1');
  expect(html).toContain('涨停 11.00');
  expect(html).toContain('跌停 9.00');
});

it('费用与规整后的数量来自预览', () => {
  const html = renderToStaticMarkup(
    <OrderFormTicket {...formTicketProps({
      draft: { qty: '100', price: '10' },
      preview: { ok: true, qty: 100, price: 10, notional: 1_000, fee: 5.01, issues: [] },
    })} />,
  );
  expect(html).toContain('data-ticket-fee');
  expect(html).toContain('5.01');
  expect(html).toContain('data-ticket-normalized');
});

it('预览问题落到数量行并禁用提交', () => {
  const view = mount(<OrderFormTicket {...formTicketProps({
    draft: { qty: '100', price: '10' },
    preview: { ok: false, qty: 100, price: 10, notional: 1_000, issues: ['order-too-small'] },
  })} />);
  expect(view.query('[data-ticket-issue="qty"]')?.textContent).toContain('最小');
  expect(view.query('[data-ticket-submit]')?.hasAttribute('disabled')).toBe(true);
  view.unmount();
});

it('字段按 entry.fields 渲染；市场单没有价格输入', () => {
  const form = {
    ...TEST_FORM,
    entries: [
      { type: 'limit', fields: ['price', 'timeInForce', 'postOnly'] as const, timeInForces: ['GTC', 'IOC'] as const },
      { type: 'market', reference: 'last' as const, fields: [] as const },
    ],
  };
  const html = renderToStaticMarkup(<OrderFormTicket {...formTicketProps({
    form,
    draft: { type: 'limit', price: '10', qty: '100' },
  })} />);
  expect(html).toContain('data-ticket-price');
  expect(html).toContain('data-ticket-tif');
  expect(html).toContain('data-ticket-post-only');
  const market = renderToStaticMarkup(<OrderFormTicket {...formTicketProps({
    form,
    draft: { type: 'market', qty: '100' },
  })} />);
  expect(market).not.toContain('data-ticket-price');
  expect(market).not.toContain('data-ticket-tif');
  expect(market).not.toContain('data-ticket-post-only');
});

it('提交时产出 order.place 意图；点击按钮调用 submit', () => {
  let sent: Readonly<Record<string, unknown>> | undefined;
  let draft = { ...formTicketProps().draft, qty: '100', price: '10' };
  const view = mount(<OrderFormTicket {...formTicketProps({
    draft: { qty: '100', price: '10' },
    submit: (intent) => { sent = intent.args; },
    onChange: (next) => { draft = next; },
  })} />);
  (view.query('[data-ticket-submit]') as HTMLButtonElement).click();
  expect(sent).toEqual({
    instrument: '600519', side: 'buy', type: 'limit', qty: '100', price: '10',
  });
  expect(draft.qty).toBe('100');
  view.unmount();
});

it('市价单没有参考价时禁用提交', () => {
  const html = renderToStaticMarkup(
    <OrderFormTicket {...formTicketProps({ draft: { type: 'market', qty: '100' } })} />,
  );
  expect(html).toMatch(/data-ticket-submit[^>]*disabled/);
});

it('改单态：锁住标的/方向/类型，主按钮改「保存改单」，显示原价与改动摘要', () => {
  const html = renderToStaticMarkup(
    <OrderFormTicket {...formTicketProps({
      draft: { qty: '200', price: '11' },
      amend: { clientOrderId: 'es_0123456789abcdef', originalQty: '100', originalPrice: '10', onCancel: () => {} },
    })} />,
  );
  expect(html).toContain('data-ticket-amend="true"');
  expect(html).toContain('data-ticket-amend-cancel');
  expect(html).toContain('保存改单');
  expect(html).toContain('原价 10');
  expect(html).toContain('原数量 100');
  expect(html).toContain('价格 10 → 11');
  expect(html).toContain('数量 100 → 200');
  expect(html).not.toContain('data-ticket-type-option=');
  expect(html).not.toContain('data-ticket-side-buy');
  expect(html).not.toContain('data-ticket-instrument');
});

it('改单态：还没有改动时禁用「保存改单」', () => {
  const html = renderToStaticMarkup(
    <OrderFormTicket {...formTicketProps({
      draft: { qty: '100', price: '10' },
      amend: { clientOrderId: 'es_0123456789abcdef', originalQty: '100', originalPrice: '10', onCancel: () => {} },
    })} />,
  );
  expect(html).toContain('都还没改动');
  expect(html).toMatch(/data-ticket-submit[^>]*disabled/);
});

it('金额条目的数量单位显示表单币种', () => {
  const form = {
    ...TEST_FORM,
    currency: 'USD',
    entries: [{
      type: 'notional',
      label: { zh: '金额市价', en: 'Notional market' },
      quantityUnit: 'quote' as const,
      reference: 'last' as const,
      fields: [] as const,
    }],
  };
  const html = renderToStaticMarkup(<OrderFormTicket {...formTicketProps({ form })} />);
  expect(html).toContain('金额市价');
  expect(html).toMatch(/data-ticket-unit[^>]*>USD</);
});

it('bracket 条目渲染止盈价、止损价与止损限价输入', () => {
  const form = {
    ...TEST_FORM,
    entries: [{
      type: 'bracket',
      label: { zh: '括号单', en: 'Bracket' },
      fields: ['price', 'takeProfitPrice', 'stopLossPrice', 'stopLossLimitPrice'] as const,
    }],
  };
  const html = renderToStaticMarkup(<OrderFormTicket {...formTicketProps({ form })} />);
  expect(html).toContain('括号单');
  expect(html).toContain('data-ticket-leg-price="takeProfitPrice"');
  expect(html).toContain('data-ticket-leg-price="stopLossPrice"');
  expect(html).toContain('data-ticket-leg-price="stopLossLimitPrice"');
  expect(html).toContain('止盈价');
  expect(html).toContain('止损价');
});

it.each([[true, 100, '200'], [false, 0.001, '120']] as const)('按面值显示合约张数和报价币金额 inverse=%s', (inverse, contractSize, value) => {
  const form = { ...TEST_FORM, currency: 'USD', settlement: { days: 0, currency: 'BTC' },
    quantity: { unit: 'contract' as const, minQty: 1, step: 1, contractSize, inverse } };
  const html = renderToStaticMarkup(<OrderFormTicket {...formTicketProps({ form, draft: { qty: '2', price: '60000' } })} />);
  expect(html).toMatch(/data-ticket-unit[^>]*>张</);
  expect(html).toContain(value + ' USD');
  expect(html).not.toContain('120,000 USD');
});
