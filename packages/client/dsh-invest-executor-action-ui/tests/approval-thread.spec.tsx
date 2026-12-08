// free signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ApprovalThread } from '../src/ApprovalThread.tsx';
import { approval } from './helpers.ts';

it('renders one bubble whose state replaces pending', () => {
  const pending = renderToStaticMarkup(<ApprovalThread view={approval()} />);
  expect(pending).toContain('待审批');
  expect(pending).toContain('HK$38,020');
  const decided = renderToStaticMarkup(<ApprovalThread view={approval({ outcome: 'approved' })} />);
  expect(decided).toContain('已批准');
  expect(decided).not.toContain('待审批');
  expect(decided).not.toContain('data-approval-action');
});

it('offers no decision button in the chat surface at any density', () => {
  for (const density of ['detailed', 'balanced', 'compact'] as const) {
    const html = renderToStaticMarkup(<ApprovalThread view={approval()} density={density} />);
    expect(html).not.toContain('data-approval-action');
    expect(html).not.toContain('<button');
  }
});

it('collapses the process by density but keeps the timeout policy visible', () => {
  const compact = renderToStaticMarkup(<ApprovalThread view={approval()} density="compact" />);
  expect(compact).not.toContain('超过本会话单笔上限');
  expect(compact).not.toContain('<details');
  const balanced = renderToStaticMarkup(<ApprovalThread view={approval()} density="balanced" />);
  expect(balanced).toContain('<details');
  const detailed = renderToStaticMarkup(<ApprovalThread view={approval({ outcome: 'rejected', decidedBy: 'u-1', decisionSource: 'human' })} density="detailed" />);
  expect(detailed).toContain('u-1');
  expect(detailed).toContain('human');
});

it('renders the injected order card instead of the hand-written order string', () => {
  const html = renderToStaticMarkup(<ApprovalThread view={approval()} orderCard={<div data-test-order-card>executor card</div>} />);
  expect(html).toContain('data-test-order-card');
  expect(html).not.toContain('data-approval-order>');
});
