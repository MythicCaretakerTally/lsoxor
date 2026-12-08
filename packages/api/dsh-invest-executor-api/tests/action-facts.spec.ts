// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { actionFactsOf } from '../src/action-facts.ts';

/** 最小事件形状：action-facts 只读 type/data/seq/at。 */
function event(seq: number, type: string, data: Record<string, unknown>): never {
  return { v: 2, type, seq, at: 1_000 + seq, data } as never;
}

describe('action facts 的失败原因', () => {
  it('把 action/result.data.error 折进 reason', () => {
    const facts = actionFactsOf([
      event(1, 'action/call', {
        actionId: 'a1',
        name: 'order.place',
        actor: 'agent',
        admission: 'next-step',
        target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'acct' },
        args: { qty: 0.001 },
      }),
      event(2, 'action/result', { actionId: 'a1', status: 'rejected', data: { error: 'order-too-small' } }),
    ]);

    expect(facts.get('a1')).toMatchObject({ result: 'rejected', reason: 'order-too-small' });
  });

  it('没有原因时不多写字段', () => {
    const facts = actionFactsOf([
      event(1, 'action/call', {
        actionId: 'a2',
        name: 'order.cancel',
        actor: 'agent',
        admission: 'next-step',
        target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'acct' },
        args: {},
      }),
      event(2, 'action/result', { actionId: 'a2', status: 'accepted' }),
    ]);

    expect(facts.get('a2')).toMatchObject({ result: 'accepted' });
    expect(facts.get('a2')!.reason).toBeUndefined();
  });
});
