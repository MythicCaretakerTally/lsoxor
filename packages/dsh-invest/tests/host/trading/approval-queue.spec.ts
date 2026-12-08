// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createApprovalQueue } from '../../../src/host/trading/approval-queue.ts';

const order = { executorSessionId: 'r1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy' as const, qty: 1, limitPrice: 2 };

describe('approval queue', () => {
  it('uses defaults when no options are given', () => {
    const queue = createApprovalQueue();
    expect(queue.open({ executorSessionId: 'r', summary: 'x', order }).status).toBe('pending');
  });

  it('opens, lists, decides and consumes', () => {
    const queue = createApprovalQueue({ now: () => 1000 });
    const entry = queue.open({ executorSessionId: 'r1', summary: 'buy 1 BTC', order });
    expect(queue.list()).toHaveLength(1);
    expect(queue.decide(entry.id, 'allowed-once')).toMatchObject({ status: 'approved' });
    expect(queue.decide(entry.id, 'rejected')).toBeUndefined();
    expect(queue.consume(entry.id)).toMatchObject({ status: 'approved' });
    expect(queue.consume(entry.id)).toBeUndefined();
  });

  it('emits an event when a stale entry is pruned', () => {
    let at = 1000;
    const events: string[] = [];
    const queue = createApprovalQueue({ now: () => at, ttlMs: 10, onEvent: (event) => { events.push(event.type); } });
    queue.open({ executorSessionId: 'r', summary: 'x', order });
    at = 2000;
    expect(queue.list()).toEqual([]);
    expect(events).toEqual(['approval.opened', 'approval.expired']);
  });

  it('rejects, expires and caps the queue', () => {
    let at = 1000;
    const queue = createApprovalQueue({ now: () => at, ttlMs: 10, limit: 1 });
    const entry = queue.open({ executorSessionId: 'r1', summary: 'x', order });
    expect(queue.decide(entry.id, 'rejected')).toMatchObject({ status: 'rejected' });
    const second = queue.open({ executorSessionId: 'r1', summary: 'y', order });
    expect(queue.consume(second.id)).toMatchObject({ status: 'pending' });
    expect(() => queue.open({ executorSessionId: 'r1', summary: 'z', order })).toThrow('queue-full');
    at = 2000;
    expect(queue.list()).toEqual([]);
    expect(queue.consume(second.id)).toBeUndefined();
    expect(queue.decide('missing', 'allowed-once')).toBeUndefined();
  });

  it('emits approval events and survives a listener failure', () => {
    const events: string[] = [];
    const queue = createApprovalQueue({ now: () => 1, onEvent: (event) => { events.push(event.type); } });
    const entry = queue.open({ executorSessionId: 'r', summary: 'x', order });
    queue.decide(entry.id, 'rejected');
    expect(events).toEqual(['approval.opened', 'approval.decided']);
    const broken = createApprovalQueue({ now: () => 1, onEvent: () => { throw new Error('listener-threw'); } });
    expect(broken.open({ executorSessionId: 'r', summary: 'y', order }).status).toBe('pending');
  });

  it('snapshots and restores live entries only', () => {
    let at = 1000;
    const queue = createApprovalQueue({ now: () => at, ttlMs: 100 });
    const entry = queue.open({ executorSessionId: 'r', summary: 'x', order });
    const snapshot = queue.snapshot();
    const restored = createApprovalQueue({ now: () => at, ttlMs: 100 });
    restored.restore(snapshot);
    expect(restored.list()).toHaveLength(1);
    restored.restore(snapshot);
    expect(restored.list()).toHaveLength(1);
    expect(restored.consume(entry.id)?.status).toBe('pending');
    at = 2000;
    restored.restore(snapshot);
    expect(restored.list()).toEqual([]);
  });

  it('cancels a pending entry once', () => {
    const queue = createApprovalQueue({ now: () => 1 });
    const entry = queue.open({ executorSessionId: 'r', summary: 'x', order });
    expect(queue.cancel(entry.id)).toBe(true);
    expect(queue.cancel(entry.id)).toBe(false);
    expect(queue.list()).toEqual([]);
  });

  it('truncates the summary', () => {
    const queue = createApprovalQueue({ now: () => 1 });
    expect(queue.open({ executorSessionId: 'r', summary: 'x'.repeat(1000), order }).summary).toHaveLength(500);
  });
});
