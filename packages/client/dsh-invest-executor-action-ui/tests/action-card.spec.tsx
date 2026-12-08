// free signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ActionCard } from '../src/ActionCard.tsx';
import { describeAction, formatRemainingMs } from '../src/describe.ts';
import { LOCAL_TRANSLATE } from '../src/i18n.ts';
import { inbox } from './helpers.ts';

it('describes actor, owner, and target without the raw action name', () => {
  expect(describeAction(LOCAL_TRANSLATE, inbox())).toEqual({
    title: '提交订单', ownerLabel: 'Executor · binance/perp', targetLabel: 'a-perp · paper', actorLabel: '人',
  });
  expect(describeAction(LOCAL_TRANSLATE, inbox({ name: 'mystery.action' })).title).toBe('交易动作');
});

it('keeps the raw name out of balanced and compact cards', () => {
  const balanced = renderToStaticMarkup(<ActionCard action={inbox()} />);
  expect(balanced).toContain('人');
  expect(balanced).toContain('a-perp · paper');
  expect(balanced).not.toContain('order.place');
  const detailed = renderToStaticMarkup(<ActionCard action={inbox()} density="detailed" />);
  expect(detailed).toContain('order.place');
});

it('shows a rejected reason and a pending state, and only links live executor targets', () => {
  const rejected = inbox({ status: 'settled', result: 'rejected', rationale: '风控拒绝' });
  expect(renderToStaticMarkup(<ActionCard action={rejected} />)).toContain('已拒绝');
  const pending = renderToStaticMarkup(<ActionCard action={inbox({ status: 'pending', result: undefined })} />);
  expect(pending).toContain('待处理');
  const compose = renderToStaticMarkup(<ActionCard action={inbox({ target: { kind: 'compose' }, executorId: undefined, accountId: undefined })} onOpenTarget={() => {}} />);
  expect(compose).not.toContain('data-open-target');
  expect(renderToStaticMarkup(<ActionCard action={inbox()} onOpenTarget={() => {}} />)).toContain('data-open-target');
});

it('formats the approval countdown as mm:ss', () => {
  expect(formatRemainingMs(300_000)).toBe('05:00');
  expect(formatRemainingMs(0)).toBe('00:00');
  expect(formatRemainingMs(-5)).toBe('00:00');
});
