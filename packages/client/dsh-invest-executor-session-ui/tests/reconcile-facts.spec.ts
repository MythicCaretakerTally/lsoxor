// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { ReconcileView } from 'dsh-invest-executor-api';
import { reconcileCopy, reconcileHandling } from '../src/reconcile-facts.ts';
import { translatorFor } from '../src/i18n.ts';
import { sessionView } from './helpers.ts';

const t = translatorFor('zh');
const view = sessionView();

const drift = (overrides: Partial<ReconcileView> = {}): ReconcileView => ({
  status: 'drift',
  driftId: 'd-1',
  decision: 'escalate',
  policyId: 'record',
  diff: [{ field: 'open-order', local: 'c1', external: 'missing' }],
  outstanding: true,
  seq: 1,
  ...overrides,
});

const values = (copy: ReturnType<typeof reconcileCopy>): readonly string[] => copy.fields.map((entry) => `${entry.label}=${entry.value}`);

it('把本地挂单缺失翻成人话，并从订单账本补出委托事实', () => {
  const copy = reconcileCopy(t, view, drift({ driftClass: 'missing-order', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, resolvedBy: 'policy' }), { detailed: false });
  expect(copy.subject).toBe('BTCUSDT 挂单在交易所查不到');
  expect(copy.body).toBe('本地账本有这笔挂单，交易所侧没有返回它。');
  expect(copy.localLabel).toBe('本地挂单');
  expect(copy.venueLabel).toBe('交易所挂单');
  expect(values(copy)).toEqual([
    '决策=升级待处理',
    '未决=是',
    '处理人=策略',
    '策略=仅记录',
    '标的=BTCUSDT',
    '委托=买入 · 0.05 @ 68420 · 已受理',
  ]);
});

it('交易所多出的挂单与本地多出的挂单是两种事实', () => {
  const copy = reconcileCopy(t, view, drift({ driftClass: 'external-order', instrument: { venue: 'binance', ticker: 'BTCUSDT' } }), { detailed: false });
  expect(copy.subject).toBe('交易所多出一笔挂单');
  expect(copy.localLabel).toBe('本地');
  expect(copy.venueLabel).toBe('交易所挂单');
});

it('持仓差异按两边数量算方向，标题带标的', () => {
  const copy = reconcileCopy(t, view, drift({
    driftClass: 'external-position', instrument: { venue: 'binance', ticker: 'ETHUSDT' },
    diff: [{ field: 'position', local: '1.20', external: '0.80' }],
  }), { detailed: false });
  expect(copy.subject).toBe('外部卖出 0.4 ETHUSDT');
  expect(copy.localLabel).toBe('本地持仓');
  expect(copy.venueLabel).toBe('交易所持仓');
  expect(values(copy)).toContain('标的=ETHUSDT');
});

it('交易所对账失败沿用交易所的消息，不编本地数量', () => {
  const copy = reconcileCopy(t, view, drift({
    driftClass: 'venue-mismatch',
    diff: [{ field: 'venue', local: 'ok', external: 'account locked' }],
  }), { detailed: false });
  expect(copy.subject).toBe('交易所对账未通过');
  expect(copy.body).toBe('交易所侧对账未通过，返回值见交易所一栏。');
  expect(values(copy)).not.toContain('标的=');
});

it('未知种类保留原始两侧值，详细模式才摊开差异编号', () => {
  const copy = reconcileCopy(t, view, drift({ driftId: 'd-unknown' }), { detailed: true });
  expect(copy.subject).toBeUndefined();
  expect(copy.body).toBe('本地 c1 / 交易所 missing');
  expect(values(copy)).toContain('差异编号=d-unknown');
});

it('已收口差异说清谁按什么策略做了什么', () => {
  expect(reconcileHandling(t, { decision: 'adopt', policyId: 'auto-review', by: 'policy' })).toBe('已由策略采纳（自动复核）');
  expect(reconcileHandling(t, { decision: 'ignore', policyId: 'auto-review', by: 'policy' })).toBe('已由策略忽略（自动复核）');
  expect(reconcileHandling(t, { decision: 'halt', policyId: 'halt', by: 'policy' })).toBe('已由策略拉闸（差异即拉闸）');
  expect(reconcileHandling(t, { decision: 'adopt', policyId: 'custom-policy', by: 'policy' })).toBe('已由策略采纳（custom-policy）');
  expect(reconcileHandling(t, { decision: 'adopt', policyId: 'record', by: 'human' })).toBe('已由你采纳');
  expect(reconcileHandling(t, { decision: 'adopt', policyId: 'record', by: 'agent' })).toBe('已由 Agent 采纳');
  expect(reconcileHandling(t, { decision: '', policyId: '', by: 'policy' })).toBe('处理人 策略');
});
