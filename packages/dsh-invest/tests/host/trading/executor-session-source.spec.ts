// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, test, vi } from 'vitest';
import type { ExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import { createReadOnlySessionSource } from '../../../src/host/trading/executor-session-source.ts';

const HEADER: ExecutorSessionHeader = {
  v: 4,
  kind: 'header',
  sessionId: 'live',
  seq: 0,
  createdAt: 1_000,
  by: 'human:lxy',
  timezone: 'UTC',
  restore: 'auto',
  agents: [],
  accounts: [{
    executorId: 'live:binance:spot',
    pluginId: 'binance',
    kind: 'spot',
    mode: 'live',
    venue: 'binance',
    accountId: 'a-live',
    accountRef: 'a-live',
    instruments: [],
  }],
  policies: {},
  generation: 1,
};

function sourceOf(state: 'running' | 'stopped' | 'failed') {
  const events = [{ v: 2 as const, seq: 1, at: 1_000, type: 'session/created' as const, data: {} }];
  const resume = vi.fn();
  const read = vi.fn(async () => events);
  const stat = vi.fn(async () => ({ lastSeq: 1, state, agents: [] as string[] }));
  const source = createReadOnlySessionSource({
    persistence: { read, stat },
    host: {
      inspect: async () => ({ header: HEADER, state, lastSeq: 1, agents: [] }),
      resume,
    },
  });
  return { source, resume, read, stat, events };
}

test('reads the log without opening the session and resumes running ones in the background', async () => {
  const { source, resume, read, stat, events } = sourceOf('running');
  const record = await source.get('live');
  expect(record?.header).toBe(HEADER);
  expect(resume).toHaveBeenCalledWith('live');

  const seen = [];
  for await (const event of record!.events({ fromSeq: 1 })) seen.push(event);
  expect(seen).toEqual(events);
  expect(read).toHaveBeenCalledWith('live', { fromSeq: 1 });

  expect(await record!.lastSeq?.()).toBe(1);
  expect(stat).toHaveBeenCalledWith('live');
});

test('does not resume a session that is already terminal', async () => {
  const { source, resume } = sourceOf('stopped');
  expect(await source.get('live')).toBeDefined();
  expect(resume).not.toHaveBeenCalled();
});

test('returns undefined when the session has no header', async () => {
  const source = createReadOnlySessionSource({
    persistence: { read: async () => [], stat: async () => ({ lastSeq: 0, state: 'created', agents: [] }) },
    host: { inspect: async () => undefined, resume: () => undefined },
  });
  expect(await source.get('missing')).toBeUndefined();
});
