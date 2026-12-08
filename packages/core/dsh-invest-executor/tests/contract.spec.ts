// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { ComposeError, executorActionKey, type ActionCall, type PendingExecutorEvent } from '../src/contract.ts';

it('keys a variant with the key rule', () => {
  expect(executorActionKey({ owner: 'executor', name: 'order.place', target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' } }))
    .toBe('executor:order.place:paper:binance:linear-usdt:a1');
});

it('carries a stable compose error code', () => {
  expect(new ComposeError('missing-agent-session', 'call')).toMatchObject({
    code: 'missing-agent-session', name: 'ComposeError',
  });
  expect(new ComposeError('foreign-target', 'x').message).toBe('foreign-target: x');
});

it('keeps the compose codes and adds only the agent gate', () => {
  const codes = [
    'missing-target', 'foreign-target', 'unknown-action', 'bad-admission', 'duplicate',
    'bad-owner', 'invalid-composition', 'unknown-subscription', 'closed', 'missing-agent-session',
  ] as const;
  for (const code of codes) expect(new ComposeError(code, 'x').code).toBe(code);
});

it('carries agentSessionId, requestId and refs on a action call', () => {
  const call: ActionCall = {
    actionId: 'a1', name: 'order.place', actor: 'agent', admission: 'next-step',
    target: { kind: 'compose' }, args: {}, agentSessionId: 's1',
    requestId: 'req_7f1', refs: { injection: 'inj_a1', cycle: 'cy_9f' },
  };
  expect(call.agentSessionId).toBe('s1');
  expect(call.requestId).toBe('req_7f1');
  expect(call.refs).toEqual({ injection: 'inj_a1', cycle: 'cy_9f' });
});

it('keeps a pending event free of seq and at but marked ', () => {
  const pending: PendingExecutorEvent = { v: 2, type: 'action/result', data: { actionId: 'a', status: 'accepted' } };
  expect(pending).toEqual({ v: 2, type: 'action/result', data: { actionId: 'a', status: 'accepted' } });
  expect('seq' in pending).toBe(false);
  expect('at' in pending).toBe(false);
});
