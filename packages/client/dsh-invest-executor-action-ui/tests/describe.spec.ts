import { expect, it } from 'vitest';
import { actionLabel, executorTargetLabel } from '../src/describe.ts';
import { translatorFor } from '../src/i18n.ts';

const t = translatorFor('zh');
const target = (patch: Record<string, string> = {}) => ({
  kind: 'executor' as const,
  executorId: 'paper:binance:linear-usdt',
  accountId: 'a-perp',
  ...patch,
});

it('有显式 mode 时用 mode，不把 testnet 说成模拟或实盘', () => {
  expect(executorTargetLabel(t, target({ mode: 'testnet' }))).toContain('测试网');
  expect(executorTargetLabel(t, target({ mode: 'live' }))).toContain('实盘');
  expect(executorTargetLabel(t, target({ mode: 'paper' }))).toContain('模拟');
});

it('有显式 pluginId/kindLabel 时不再拆 executorId', () => {
  expect(executorTargetLabel(t, target({ pluginId: 'longbridge', kindLabel: 'hk', mode: 'live' }))).toContain('Longbridge');
});

it('缺结构字段时不从 executorId 反解', () => {
  const label = executorTargetLabel(t, { kind: 'executor', executorId: 'live:longbridge:stock', accountId: 'a' });
  expect(label).not.toContain('实盘');
  expect(label).not.toContain('Longbridge');
});


it('order.modify / order.sync 用各自的动作名称，不回落到通用「交易动作」', () => {
  expect(actionLabel(t, 'order.modify')).toBe('修改订单');
  expect(actionLabel(t, 'order.sync')).toBe('同步挂单');
});
