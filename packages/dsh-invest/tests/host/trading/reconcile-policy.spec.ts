// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { reconcileDecisionOf, reconcilePolicyOf, RECONCILE_POLICIES } from '../../../src/host/trading/reconcile-policy.ts';

it('内置三条策略，未知 id 回落到 record', () => {
  expect(RECONCILE_POLICIES.map((policy) => policy.id)).toEqual(['record', 'auto-review', 'halt']);
  expect(reconcilePolicyOf('typo')).toMatchObject({ id: 'record' });
  expect(reconcilePolicyOf(undefined)).toMatchObject({ id: 'record' });
});

it('record 只采纳交易所多出的单，其余留待人工', () => {
  expect(reconcileDecisionOf('record', 'external-order')).toBe('adopt');
  expect(reconcileDecisionOf('record', 'missing-order')).toBe('escalate');
  expect(reconcileDecisionOf('record', 'venue-mismatch')).toBe('escalate');
});

it('auto-review 额外忽略本地多出的挂单', () => {
  expect(reconcileDecisionOf('auto-review', 'missing-order')).toBe('ignore');
  expect(reconcileDecisionOf('auto-review', 'venue-mismatch')).toBe('escalate');
});

it('halt 对任何差异都拉闸', () => {
  expect(reconcileDecisionOf('halt', 'external-order')).toBe('halt');
  expect(reconcileDecisionOf('halt', 'venue-mismatch')).toBe('halt');
});
