// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ApprovalRequest } from '../src/ApprovalRequest.tsx';
import { translatorFor } from '../src/i18n.ts';
import { approval } from './helpers.ts';

/*
 * 审批卡的按钮与状态是「用户会不会点错」的文案，两种语言各钉一遍。
 * 审批理由/名义金额来自 view，属于业务数据，不在断言里。
 */
it('renders the approval card in English when the translator says so', () => {
  const en = renderToStaticMarkup(
    <ApprovalRequest t={translatorFor('en')} view={approval()} onDecide={() => {}} />,
  );
  expect(en).toContain('Approve this order?');
  expect(en).toContain('Pending approval');
  expect(en).toContain('Reject');
  expect(en).toContain('Approve once');
  expect(en).toContain('Buy 100 0700.HK · Limit 380.20');
  expect(en).not.toContain('批准这笔订单');

  const zh = renderToStaticMarkup(
    <ApprovalRequest t={translatorFor('zh')} view={approval()} onDecide={() => {}} />,
  );
  expect(zh).toContain('批准这笔订单？');
  expect(zh).toContain('批准本次');
  expect(zh).toContain('买入 100 0700.HK · 限价 380.20');
});
