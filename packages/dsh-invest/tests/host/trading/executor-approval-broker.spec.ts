// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createExecutorApprovalBroker } from '../../../src/host/trading/executor-approval-broker.ts';

const item = { actionId: 'act-1' } as never;
const request = { policy: 'human', deadline: Date.now() + 60_000, summary: 'confirm' };

it('resolves a waiting gate with the human decision once', async () => {
  const broker = createExecutorApprovalBroker();
  const controller = new AbortController();
  const waiting = broker.gateFor('es_1')(request, item, controller.signal);
  expect(broker.pending('es_1')).toEqual(['act-1']);
  expect(broker.decide('es_1', 'act-1', 'approved')).toBe(true);
  await expect(waiting).resolves.toMatchObject({ outcome: 'approved', decidedBy: 'human' });
  expect(broker.decide('es_1', 'act-1', 'rejected')).toBe(false);
});

it('turns an expired wait into an automatic rejection by default', async () => {
  const broker = createExecutorApprovalBroker();
  const stamp = await broker.gateFor('es_1')({ policy: 'human', deadline: Date.now() + 5, summary: 'late' }, item, new AbortController().signal);
  expect(stamp).toMatchObject({ outcome: 'rejected', decisionSource: 'policy' });
  expect(broker.pending('es_1')).toEqual([]);
});

it('honours an auto-accept timeout policy', async () => {
  const broker = createExecutorApprovalBroker();
  const waiting = broker.gateFor('es_1')({ policy: 'human', deadline: Date.now() + 5, summary: 'late' }, item, new AbortController().signal);
  expect(broker.setPolicy('es_1', 'act-1', 'auto-accept')).toBe(true);
  await expect(waiting).resolves.toMatchObject({ outcome: 'approved', decisionSource: 'policy' });
});
