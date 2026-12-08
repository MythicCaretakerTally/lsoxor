// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import { SessionFormatError } from '../src/errors.ts';
import { EXECUTOR_EVENT_TYPES, groupOf } from '../src/events.ts';
import { CONTROL_PAYLOAD_TYPES, assertControlPayload } from '../src/payloads-control.ts';

const ok = (type: string, data: unknown): void => {
  expect(() => { assertControlPayload(type, data); }).not.toThrow();
};

const bad = (type: string, data: unknown, detail: string): void => {
  expect(() => { assertControlPayload(type, data); }).toThrow(detail);
};

const caught = (run: () => void): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const schedule = { kind: 'every', everyMs: 60_000 };

test('session requires by, then a reason/code, and types the optional fields', () => {
  ok('session/created', { by: 'human:lxy' });
  ok('session/started', { by: 'human:lxy' });
  ok('session/stopped', { reason: 'user' });
  ok('session/stopped', { reason: 'user', by: 'human:lxy' });
  ok('session/failed', { code: 'venue-down' });
  ok('session/failed', { code: 'venue-down', by: 'runtime', reason: 'ws closed' });
  ok('session/recovered', { previousOwner: 'host:1', gapMs: 1_200 });
  ok('session/recovered', { previousOwner: 'host:1', gapMs: 1_200, by: 'runtime', reconcileId: 'rec_1' });

  bad('session/created', {}, 'by');
  bad('session/started', { by: '' }, 'by');
  bad('session/started', { by: 7 }, 'by');
  bad('session/stopped', {}, 'reason');
  bad('session/stopped', { by: 'human' }, 'reason');
  bad('session/stopped', { reason: 'user', by: 7 }, 'by');
  bad('session/failed', {}, 'code');
  bad('session/failed', { reason: 'venue-down' }, 'code');
  bad('session/failed', { code: '', reason: 'venue-down' }, 'code');
  bad('session/failed', { code: 'venue-down', reason: 7 }, 'reason');
  bad('session/recovered', {}, 'previousOwner');
  bad('session/recovered', { previousOwner: 'host:1' }, 'gapMs');
  bad('session/recovered', { previousOwner: 1, gapMs: 1 }, 'previousOwner');
  bad('session/recovered', { previousOwner: 'host:1', gapMs: -1 }, 'gapMs');
  bad('session/recovered', { previousOwner: 'host:1', gapMs: 1.5 }, 'gapMs');
  bad('session/recovered', { previousOwner: 'host:1', gapMs: 1, by: 7 }, 'by');
  bad('session/recovered', { previousOwner: 'host:1', gapMs: 1, reconcileId: null }, 'reconcileId');
});

test('link requires the identity of the side that opened', () => {
  ok('link/agent-opened', { agentSessionId: 'session-1', by: 'inject' });
  ok('link/agent-closed', { agentSessionId: 'session-1', by: 'human', reason: 'stopped' });
  ok('link/account-opened', { executorId: 'live:binance:spot', accountId: 'acc-1', by: 'human' });
  ok('link/account-closed', { executorId: 'live:binance:spot', accountId: 'acc-1', reason: 'stopped' });

  bad('link/agent-opened', {}, 'agentSessionId');
  bad('link/agent-opened', { executorId: 'e', accountId: 'a' }, 'executorId');
  bad('link/account-opened', { agentSessionId: 's', executorId: 'e', accountId: 'a' }, 'agentSessionId');
  bad('link/account-opened', { executorId: 'e' }, 'accountId');
  bad('link/account-opened', { accountId: 'a' }, 'executorId');
  bad('link/agent-closed', { agentSessionId: 's', reason: 7 }, 'reason');
  bad('link/agent-opened', { agentSessionId: '' }, 'agentSessionId');
});

test('scheduler enforces required times, counts and the cause enum', () => {
  ok('scheduler/armed', { schedule, committedAt: 1, nextAt: 2 });
  ok('scheduler/armed', { schedule, committedAt: 1, nextAt: 2, timeZone: 'Asia/Shanghai' });
  ok('scheduler/tick', { at: 1, scheduledAt: 2, cause: 'schedule', evaluated: 3, fired: 1 });
  ok('scheduler/tick', { at: 1, scheduledAt: 2, cause: 'restore', evaluated: 0, fired: 0, skipped: 2 });
  // 下一次的承诺：读侧倒计时（footer clock）靠它，缺省仍合法（旧日志）。
  ok('scheduler/tick', { at: 1, scheduledAt: 2, cause: 'schedule', evaluated: 0, fired: 0, nextAt: 3 });
  ok('scheduler/coalesced', { pendingCount: 2, causes: ['schedule', 'push'] });
  ok('scheduler/coalesced', { pendingCount: 2, causes: ['schedule'], at: 3 });
  ok('scheduler/stalled', { lateMs: 250 });
  ok('scheduler/stalled', { lateMs: 250, expectedAt: 4, blockedBy: 'venue-call' });
  ok('scheduler/stopped', { reason: 'stopped', lastTickAt: 5 });

  bad('scheduler/armed', {}, 'schedule');
  bad('scheduler/armed', { schedule, committedAt: 1 }, 'nextAt');
  bad('scheduler/armed', { schedule: 'every', committedAt: 1, nextAt: 2 }, 'schedule');
  bad('scheduler/armed', { schedule, committedAt: -1, nextAt: 2 }, 'committedAt');
  bad('scheduler/armed', { schedule, committedAt: 1, nextAt: 2, timeZone: 7 }, 'timeZone');
  bad('scheduler/tick', { at: 1, scheduledAt: 2, cause: 'bar', evaluated: 0, fired: 0 }, 'cause');
  bad('scheduler/tick', { at: 1, scheduledAt: 2, evaluated: 0, fired: 0 }, 'cause');
  bad('scheduler/tick', { at: 1, scheduledAt: 2, cause: 'schedule', fired: 0 }, 'evaluated');
  bad('scheduler/tick', { at: 1, scheduledAt: 2, cause: 'schedule', evaluated: 0, fired: '1' }, 'fired');
  bad('scheduler/tick', { at: 1, scheduledAt: 2, cause: 'schedule', evaluated: 0, fired: 0, skipped: -1 }, 'skipped');
  bad('scheduler/tick', { at: 1, scheduledAt: 2, cause: 'schedule', evaluated: 0, fired: 0, nextAt: '3' }, 'nextAt');
  bad('scheduler/coalesced', {}, 'pendingCount');
  bad('scheduler/coalesced', { pendingCount: 1 }, 'causes');
  bad('scheduler/coalesced', { pendingCount: 1, causes: 'push' }, 'causes');
  bad('scheduler/coalesced', { pendingCount: 1, causes: ['bar'] }, 'causes');
  const sparse = new Array<string>(2);
  sparse[0] = 'push';
  bad('scheduler/coalesced', { pendingCount: 1, causes: sparse }, 'causes');
  bad('scheduler/coalesced', { pendingCount: 1, causes: ['push'], at: -1 }, 'at');
  bad('scheduler/stalled', {}, 'lateMs');
  bad('scheduler/stalled', { lateMs: 1.5 }, 'lateMs');
  bad('scheduler/stalled', { lateMs: 1, expectedAt: -1 }, 'expectedAt');
  bad('scheduler/stalled', { lateMs: 1, blockedBy: 5 }, 'blockedBy');
  bad('scheduler/stopped', { reason: 'stopped' }, 'lastTickAt');
  bad('scheduler/stopped', { reason: 'stopped', lastTickAt: -1 }, 'lastTickAt');
});

test('trigger requires identity and the closed outcome enum', () => {
  ok('trigger/defined', { triggerId: 'tr_btc' });
  ok('trigger/defined', { triggerId: 'tr_btc', definition: { kind: 'every', everyMs: 60_000 } });
  ok('trigger/armed', { triggerId: 'tr_btc' });
  ok('trigger/disarmed', { triggerId: 'tr_btc' });
  ok('trigger/fired', { triggerId: 'tr_btc', fireId: 'tf_9c1e', occurrenceKey: 'btc1m:1762596120000:long' });
  ok('trigger/fired', {
    triggerId: 'tr_btc', fireId: 'tf_9c1e', occurrenceKey: 'btc1m:1762596120000:long',
    evidence: { instrument: 'BTCUSDT' },
  });
  ok('trigger/suppressed', { triggerId: 'tr_btc', reason: 'cooldown' });
  ok('trigger/rebased', { triggerId: 'tr_btc', reason: 'gap' });
  ok('trigger/rejected', { reason: 'budget' });
  ok('trigger/closed', { triggerId: 'tr_btc', outcome: 'injected' });
  ok('trigger/closed', { triggerId: 'tr_btc', outcome: 'no-agent', reason: 'no open link' });

  bad('trigger/defined', {}, 'triggerId');
  bad('trigger/defined', { definition: {} }, 'triggerId');
  bad('trigger/defined', { triggerId: 't', definition: 'every' }, 'defined.definition');
  bad('trigger/defined', { triggerId: 't', definition: { n: Number.NaN } }, 'defined.definition');
  bad('trigger/armed', { triggerId: '' }, 'triggerId');
  bad('trigger/fired', { triggerId: 't', fireId: 'f' }, 'occurrenceKey');
  bad('trigger/fired', { triggerId: 't', occurrenceKey: 'k' }, 'fireId');
  bad('trigger/fired', { fireId: 'f', occurrenceKey: 'k' }, 'triggerId');
  bad('trigger/fired', { triggerId: 't', fireId: 'f', occurrenceKey: 'k', evidence: { n: Number.NaN } }, 'fired.evidence');
  bad('trigger/fired', { triggerId: 't', fireId: 'f', occurrenceKey: 'k', evidence: 'B' }, 'fired.evidence');
  bad('trigger/fired', { triggerId: 't', fireId: 'f', occurrenceKey: 'k', evidence: [1] }, 'fired.evidence');
  bad('trigger/suppressed', { triggerId: 't' }, 'reason');
  bad('trigger/rebased', { triggerId: 't' }, 'reason');
  bad('trigger/rejected', {}, 'reason');
  bad('trigger/closed', { triggerId: 't' }, 'outcome');
  bad('trigger/closed', { triggerId: 't', outcome: 'x' }, 'outcome');
  bad('trigger/closed', { outcome: 'held' }, 'triggerId');
});

test('cycle carries its stimulus and a reason', () => {
  ok('cycle/start', { cycleId: 'cy_9f', stimulus: { kind: 'trigger', ids: ['tf_9c1e'] } });
  ok('cycle/start', { cycleId: 'cy_9f', stimulus: {} });
  ok('cycle/end', { cycleId: 'cy_9f', reason: 'done' });
  ok('cycle/end', { cycleId: 'cy_9f', reason: 'done', counts: { actions: 2 } });

  bad('cycle/start', {}, 'cycleId');
  bad('cycle/start', { cycleId: 'cy_9f' }, 'stimulus');
  bad('cycle/start', { cycleId: 'cy_9f', stimulus: 'trigger' }, 'stimulus');
  bad('cycle/end', { cycleId: 'cy_9f' }, 'reason');
  bad('cycle/end', { reason: 'done' }, 'cycleId');
  bad('cycle/end', { cycleId: 'cy_9f', reason: 7 }, 'reason');
});

test('market watch events carry watchId plus mode/reason/skipped', () => {
  ok('market/watch-opened', { watchId: 'w_1', mode: 'ws' });
  ok('market/watch-degraded', { watchId: 'w_1', mode: 'poll' });
  ok('market/watch-degraded', { watchId: 'w_1', mode: 'poll', reason: 'ws-closed' });
  ok('market/watch-closed', { watchId: 'w_1' });
  ok('market/watch-closed', { watchId: 'w_1', reason: 'stopped' });
  ok('market/watch-truncated', { watchId: 'w_1', skipped: 3 });
  ok('market/observation', { watchId: 'w_1', at: 1_762_596_180_000 });
  ok('market/gap', { from: 1, to: 2, missingBars: 3 });

  bad('market/watch-opened', { watchId: 'w_1' }, 'mode');
  bad('market/watch-opened', { mode: 'ws' }, 'watchId');
  bad('market/watch-degraded', { watchId: 'w_1' }, 'mode');
  bad('market/watch-degraded', { watchId: 'w_1', mode: 'poll', reason: 7 }, 'reason');
  bad('market/watch-closed', {}, 'watchId');
  bad('market/watch-closed', { watchId: 'w_1', reason: 7 }, 'reason');
  bad('market/watch-truncated', { watchId: 'w_1' }, 'skipped');
  bad('market/watch-truncated', { watchId: 'w_1', skipped: -2 }, 'skipped');
  bad('market/observation', { watchId: 'w_1' }, 'at');
  bad('market/observation', { watchId: 'w_1', at: 1.5 }, 'at');
  bad('market/gap', { from: 1, to: 2 }, 'missingBars');
  bad('market/gap', { from: -1, to: 2, missingBars: 3 }, 'from');
  bad('market/gap', { from: 1, to: 2, missingBars: '3' }, 'missingBars');
});

test('script events carry the body and its revision', () => {
  const script = {
    scriptId: 'scr_1', revision: 1, body: 'plot(close > 1 ? 1 : 0, title="signal")\n',
    timeframe: '1m', plot: 'signal', digest: 'd1', chars: 40, origin: 'agent',
  };
  ok('script/written', script);
  ok('script/written', { ...script, title: '突破', strategyId: 'strat_1' });
  ok('script/removed', { scriptId: 'scr_1' });

  bad('script/written', { ...script, body: '' }, 'body');
  bad('script/written', { ...script, body: 'x'.repeat(20_001) }, 'body');
  bad('script/written', { ...script, revision: -1 }, 'revision');
  bad('script/written', { ...script, origin: '' }, 'origin');
  bad('script/written', { ...script, chars: 1.5 }, 'chars');
  bad('script/written', { ...script, script: 'plot(close)' }, 'script');
  bad('script/removed', {}, 'scriptId');
});

test('evidence and definition errors start with their own path', () => {
  const evidence = caught(() => {
    assertControlPayload('trigger/fired', {
      triggerId: 't', fireId: 'f', occurrenceKey: 'k', evidence: { n: Number.NaN },
    });
  });
  expect(String((evidence as Error).message).startsWith('invalid-event: fired.evidence')).toBe(true);
  const definition = caught(() => {
    assertControlPayload('trigger/defined', { triggerId: 't', definition: { n: Number.NaN } });
  });
  expect(String((definition as Error).message).startsWith('invalid-event: defined.definition')).toBe(true);
});

test('covers exactly the catalog types of the seven control groups', () => {
  const groups: ReadonlySet<string> = new Set(['session', 'link', 'scheduler', 'trigger', 'cycle', 'market', 'script']);
  const catalog = EXECUTOR_EVENT_TYPES.filter((type) => groups.has(groupOf(type)));
  expect([...CONTROL_PAYLOAD_TYPES].sort()).toEqual([...catalog].sort());
  for (const type of catalog) {
    const error = caught(() => { assertControlPayload(type, {}); });
    if (error !== undefined) {
      expect((error as SessionFormatError).code).not.toBe('unknown-event');
    }
  }
});

test('unknown groups and unknown types are unknown-event, not invalid-event', () => {
  for (const type of ['order/intent', 'plugin:x', 'session/paused', 'nope']) {
    const error = caught(() => { assertControlPayload(type, {}); });
    expect(error).toBeInstanceOf(SessionFormatError);
    expect((error as SessionFormatError).code).toBe('unknown-event');
    expect(String((error as Error).message)).toContain('unknown');
  }
});

test('only plain objects are payloads', () => {
  for (const data of [null, undefined, [], 'human', 1, true]) {
    const error = caught(() => { assertControlPayload('session/created', data); });
    expect((error as SessionFormatError).code).toBe('invalid-event');
    expect(String((error as Error).message)).toContain('plain object');
  }
  const bare = Object.assign(Object.create(null) as Record<string, unknown>, { by: 'human' });
  ok('session/created', bare);
  const instance = new (class { readonly by = 'human'; })();
  bad('session/created', instance, 'plain object');
});

test('unknown keys are rejected per event', () => {
  bad('session/created', { by: 'human', reason: 'x' }, 'reason');
  bad('session/failed', { by: 'runtime', reason: 'x', reconcileId: 'r' }, 'reconcileId');
  bad('link/agent-opened', { agentSessionId: 's', executorId: 'e' }, 'executorId');
  bad('scheduler/armed', { schedule, committedAt: 1, nextAt: 2, cause: 'schedule' }, 'cause');
  bad('trigger/defined', { triggerId: 't', fireId: 'f' }, 'fireId');
  bad('cycle/start', { cycleId: 'c', stimulus: {}, reason: 'x' }, 'reason');
  bad('market/watch-opened', { watchId: 'w', mode: 'ws', skipped: 1 }, 'skipped');
});

test('guards assert but do not return a value', () => {
  const result: unknown = assertControlPayload('session/created', { by: 'human' });
  expect(result).toBeUndefined();
  const data = { by: 'human' };
  assertControlPayload('session/created', data);
  expect(data.by).toBe('human');
});

test('payload errors are invalid-event with the field in the detail', () => {
  const error = caught(() => { assertControlPayload('session/started', {}); });
  expect(error).toBeInstanceOf(SessionFormatError);
  expect((error as SessionFormatError).code).toBe('invalid-event');
  expect(String((error as Error).message)).toContain('by');
});
