import { describe, expect, it } from 'vitest';
import { createAgentWakeup } from '../../../src/host/trading/wakeup.ts';
import type { Signal } from '../../../src/shared/trading/index.ts';

const signal: Signal = {
  id: 's1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, kind: 'bar.close', at: 1000,
  pointer: { fromSeq: 1, toSeq: 2 }, digest: 'close crossed\nup', dedupeKey: 'k',
  cooldownMs: 0, severity: 'attention',
};

describe('agent wakeup', () => {
  it('delivers a structured user message through followup/steer', async () => {
    const calls: Array<{ method: string; input: Record<string, unknown> }> = [];
    const agent = {
      status: 'idle',
      followup(input: Record<string, unknown>) { calls.push({ method: 'followup', input }); },
      steer(input: Record<string, unknown>) { calls.push({ method: 'steer', input }); },
    };
    const sink = createAgentWakeup({ get: (id: string) => (id === 's' ? agent : undefined) });
    expect(sink.status('s')).toBe('idle');
    await expect(sink.deliver('s', 'followup', signal)).resolves.toBe(true);
    await expect(sink.deliver('s', 'steer', signal)).resolves.toBe(true);
    expect(calls.map((call) => call.method)).toEqual(['followup', 'steer']);
    const message = calls[0]!.input;
    expect(message['role']).toBe('user');
    expect(String((message['content'] as Array<{ text?: string }>)[0]?.text)).toContain('BTC/USDT');
    expect((message['source'] as { kind?: string }).kind).toBe('dsh-invest.signal');
    // 没有 executorSessionId 的消息只能让 agent 去 session.list 里猜是哪一个 Executor Session。
    expect(String((message['content'] as Array<{ text?: string }>)[0]?.text)).not.toContain('executorSession=');
    await expect(sink.deliver('s', 'followup', { ...signal, executorSessionId: 'run_7f2a' })).resolves.toBe(true);
    const withExecutorSession = String((calls.at(-1)!.input['content'] as Array<{ text?: string }>)[0]?.text);
    expect(withExecutorSession).toContain('executorSession=run_7f2a');
    expect(withExecutorSession).toContain('trade.place');
  });

  it('fails closed for missing/broken services', async () => {
    expect(createAgentWakeup(undefined).status('s')).toBeUndefined();
    await expect(createAgentWakeup(undefined).deliver('s', 'followup', signal)).resolves.toBe(false);
    const broken = createAgentWakeup({ get() { throw new Error('boom'); } });
    expect(broken.status('s')).toBeUndefined();
    await expect(broken.deliver('s', 'steer', signal)).resolves.toBe(false);
    const noMethods = createAgentWakeup({ get: () => ({ status: 'idle' }) });
    await expect(noMethods.deliver('s', 'steer', signal)).resolves.toBe(false);
  });
});
