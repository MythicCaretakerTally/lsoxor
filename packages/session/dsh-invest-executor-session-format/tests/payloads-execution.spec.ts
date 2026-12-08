// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import { SessionFormatError } from '../src/errors.ts';
import { EXECUTOR_EVENT_TYPES, groupOf } from '../src/events.ts';
import { EXECUTION_PAYLOAD_TYPES, assertExecutionPayload } from '../src/payloads-execution.ts';

const ok = (type: string, data: unknown): void => {
  expect(() => { assertExecutionPayload(type, data); }).not.toThrow();
};

const bad = (type: string, data: unknown, detail: string): void => {
  expect(() => { assertExecutionPayload(type, data); }).toThrow(detail);
};

const caught = (run: () => void): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const source = { kind: 'bars', key: 'binance:spot:BTCUSDT:1m', at: 1_762_596_180_000 };
const prepared = {
  injectionId: 'inj_a1',
  subscriptionId: 'sub_7',
  agentSessionId: 'session-4af5',
  source,
  messageId: 'msg_inj_a1',
  digest: 'sha256:6b2f',
  text: 'BTCUSDT 1m 收盘 68412.5，signal=+1',
};

const compose = { kind: 'compose' };
const call = {
  actionId: 'a_77c2',
  name: 'order.place',
  actor: 'agent',
  admission: 'next-step',
  target: compose,
  args: { symbol: 'BTCUSDT', side: 'buy', qty: '0.05' },
  agentSessionId: 'session-4af5',
};

test('inject prepared binds messageId to injectionId and caps text at 16 KiB of UTF-8 bytes', () => {
  ok('inject/prepared', prepared);
  ok('inject/prepared', { ...prepared, text: 'x'.repeat(16_384) });
  ok('inject/prepared', { ...prepared, text: '中'.repeat(5_461) });
  ok('inject/prepared', {
    ...prepared,
    source: { kind: 'frames', key: 'exec-journal' },
  });
  ok('inject/prepared', { ...prepared, digest: 'sha256:…' });

  bad('inject/prepared', {}, 'injectionId');
  bad('inject/prepared', { ...prepared, injectionId: '' }, 'injectionId');
  bad('inject/prepared', { ...prepared, subscriptionId: 7 }, 'subscriptionId');
  bad('inject/prepared', { ...prepared, agentSessionId: undefined }, 'agentSessionId');
  bad('inject/prepared', { ...prepared, messageId: `msg_${prepared.injectionId}x` }, 'messageId');
  bad('inject/prepared', { ...prepared, messageId: 'inj_a1' }, 'messageId');
  bad('inject/prepared', { ...prepared, digest: '' }, 'digest');
  bad('inject/prepared', { ...prepared, text: '' }, 'text');
  bad('inject/prepared', { ...prepared, text: 7 }, 'text');
  bad('inject/prepared', { ...prepared, text: 'x'.repeat(16_385) }, 'text');
  bad('inject/prepared', { ...prepared, text: '中'.repeat(5_462) }, 'text');
  bad('inject/prepared', { ...prepared, text: '中'.repeat(6_000) }, 'text');
});

test('inject prepared source is an exact kind/key/at object', () => {
  bad('inject/prepared', { ...prepared, source: undefined }, 'source');
  bad('inject/prepared', { ...prepared, source: 'bars' }, 'source');
  bad('inject/prepared', { ...prepared, source: { kind: 'bars' } }, 'source.key');
  bad('inject/prepared', { ...prepared, source: { key: 'k' } }, 'source.kind');
  bad('inject/prepared', { ...prepared, source: { kind: '', key: 'k' } }, 'source.kind');
  bad('inject/prepared', { ...prepared, source: { kind: 'bars', key: 'k', at: -1 } }, 'source.at');
  bad('inject/prepared', { ...prepared, source: { kind: 'bars', key: 'k', at: 1.5 } }, 'source.at');
  bad('inject/prepared', {
    ...prepared,
    source: { kind: 'bars', key: 'k', watchId: 'w_1' },
  }, 'source.watchId');
});

test('inject sent/delivered/failed carry their own fields', () => {
  ok('inject/sent', {});
  ok('inject/sent', { injectionId: 'inj_a1' });
  ok('inject/sent', { injectionId: 'inj_a1', at: 1_762_596_180_450 });
  ok('inject/delivered', { agentSeq: 8_123 });
  ok('inject/delivered', { injectionId: 'inj_a1', agentSeq: 8_123 });
  ok('inject/failed', { reason: 'offline' });
  ok('inject/failed', { injectionId: 'inj_a1', reason: 'offline' });

  bad('inject/sent', { injectionId: 7 }, 'injectionId');
  bad('inject/sent', { injectionId: 'inj_a1', at: -1 }, 'at');
  bad('inject/delivered', {}, 'agentSeq');
  bad('inject/delivered', { agentSeq: -1 }, 'agentSeq');
  bad('inject/delivered', { agentSeq: 1, injectionId: 7 }, 'injectionId');
  bad('inject/failed', {}, 'reason');
  bad('inject/failed', { injectionId: 7, reason: 'offline' }, 'injectionId');
});

test('agent turn requires a decision and bounded agent sequence', () => {
  ok('agent/turn', { agentSessionId: 's1', decision: 'act', seqFrom: 8_123, seqTo: 8_140 });
  for (const decision of ['act', 'hold', 'ask']) {
    ok('agent/turn', { agentSessionId: 's1', decision, seqFrom: 1, seqTo: 1 });
  }
  ok('agent/turn', {
    agentSessionId: 's1', decision: 'act', seqFrom: 1, seqTo: 2,
    toolCalls: ['a_77c2'], digest: 'sha256:7c1d',
  });

  bad('agent/turn', {}, 'agentSessionId');
  bad('agent/turn', { agentSessionId: 's1', seqFrom: 1, seqTo: 2 }, 'decision');
  bad('agent/turn', { agentSessionId: 's1', decision: 'wait', seqFrom: 1, seqTo: 2 }, 'decision');
  bad('agent/turn', { agentSessionId: 's1', decision: 'act', seqTo: 2 }, 'seqFrom');
  bad('agent/turn', { agentSessionId: 's1', decision: 'act', seqFrom: 1 }, 'seqTo');
  bad('agent/turn', { agentSessionId: 's1', decision: 'act', seqFrom: 1, seqTo: 1.5 }, 'seqTo');
  bad('agent/turn', {
    agentSessionId: 's1', decision: 'act', seqFrom: 1, seqTo: 2, toolCalls: 'a_77c2',
  }, 'toolCalls');
  bad('agent/turn', {
    agentSessionId: 's1', decision: 'act', seqFrom: 1, seqTo: 2, toolCalls: ['a_77c2', ''],
  }, 'toolCalls');
  bad('agent/turn', {
    agentSessionId: 's1', decision: 'act', seqFrom: 1, seqTo: 2, toolCalls: [7],
  }, 'toolCalls');
  const sparse = new Array<string>(2);
  sparse[0] = 'a_77c2';
  bad('agent/turn', { agentSessionId: 's1', decision: 'act', seqFrom: 1, seqTo: 2, toolCalls: sparse }, 'toolCalls');
  bad('agent/turn', { agentSessionId: 's1', decision: 'act', seqFrom: 1, seqTo: 2, digest: 7 }, 'digest');
});

test('action call requires identity and types the optional routing fields', () => {
  ok('action/call', call);
  ok('action/call', { ...call, rationale: 'breakout on 1m close' });
  ok('action/call', { ...call, admission: 'immediate' });
  ok('action/call', {
    ...call,
    target: { kind: 'executor', executorId: 'live:binance:spot', accountId: 'acc-live-02' },
  });
  ok('action/call', { ...call, actor: 'automation', agentSessionId: undefined, admission: 'inject' });
  ok('action/call', { ...call, actor: 'loop', admission: 'next-turn', agentSessionId: undefined });

  bad('action/call', {}, 'actionId');
  bad('action/call', { ...call, name: '' }, 'name');
  bad('action/call', { ...call, actor: 'robot' }, 'actor');
  bad('action/call', { ...call, admission: 'queued' }, 'admission');
  bad('action/call', { ...call, target: 'compose' }, 'target');
  bad('action/call', { ...call, target: { kind: 'venue' } }, 'target.kind');
  bad('action/call', { ...call, target: { kind: 'compose', executorId: 'e' } }, 'target.executorId');
  bad('action/call', {
    ...call,
    target: { kind: 'executor', executorId: 'e' },
  }, 'target.accountId');
  bad('action/call', {
    ...call,
    target: { kind: 'executor', executorId: '', accountId: 'acc' },
  }, 'target.executorId');
  bad('action/call', { ...call, args: null }, 'args');
  bad('action/call', { ...call, args: 'symbol=BTCUSDT' }, 'args');
  bad('action/call', { ...call, args: { qty: Number.NaN } }, 'args');
  bad('action/call', { ...call, rationale: '' }, 'rationale');
  bad('action/call', { ...call, agentSessionId: 7 }, 'agentSessionId');
  bad('action/call', { ...call, requestId: '' }, 'requestId');
});

test('accepts the spec action call shapes', () => {
  ok('action/call', {
    actionId: 'a_h_31',
    name: 'order.place',
    actor: 'human',
    args: {
      executorId: 'live:binance:spot', accountId: 'acc-live-02',
      symbol: 'BTCUSDT', side: 'buy', qty: '0.05',
    },
    requestId: 'req_7f1',
  });
  ok('action/call', {
    actionId: 'a_77c2', name: 'order.place', actor: 'agent', agentSessionId: 'session-4af5',
    args: { symbol: 'BTCUSDT', side: 'buy', qty: '0.05' },
  });
  ok('action/call', {
    actionId: 'a_s1', name: 'subscribe', actor: 'agent', agentSessionId: 'session-4af5',
    args: {
      kind: 'bars',
      key: { venue: 'binance', family: 'spot', symbol: 'BTCUSDT', timeframe: '1m', limit: 500 },
    },
  });
  ok('action/call', {
    actionId: 'a_77c2', name: 'order.place', actor: 'agent', agentSessionId: 'session-4af5',
    admission: 'next-step', target: compose, rationale: 'breakout on 1m close',
    requestId: 'req_7f1', args: { symbol: 'BTCUSDT', side: 'buy', qty: '0.05' },
  });
});

test('agent action requires agentSessionId', () => {
  const base = {
    actionId: 'a', name: 'subscribe', actor: 'agent', admission: 'next-step',
    target: { kind: 'compose' }, args: {},
  };
  expect(() => assertExecutionPayload('action/call', { ...base, agentSessionId: 's1' })).not.toThrow();
  expect(() => assertExecutionPayload('action/call', base)).toThrow('agentSessionId');
  expect(() => assertExecutionPayload('action/call', { ...base, actor: 'automation' })).not.toThrow();
});

test('action result and rejection carry their status', () => {
  ok('action/result', { actionId: 'a_77c2', status: 'accepted' });
  ok('action/result', { actionId: 'a_77c2', status: 'accepted', data: { subscriptionId: 'sub_7' } });
  ok('action/result', { actionId: 'a_77c2', status: 'unknown', data: ['sub_7'] });
  ok('action/rejected', { actionId: 'a_77c2', reason: 'agent-unbound' });

  bad('action/result', {}, 'actionId');
  bad('action/result', { actionId: 'a_77c2' }, 'status');
  bad('action/result', { actionId: 'a_77c2', status: 'done' }, 'status');
  bad('action/result', { actionId: 'a_77c2', status: 'accepted', data: { n: Number.NaN } }, 'data');
  bad('action/rejected', { actionId: 'a_77c2' }, 'reason');
  bad('action/rejected', { reason: 'duplicate-action' }, 'actionId');
});

test('policy set needs a version at least one', () => {
  ok('policy/set', { policyId: 'risk', version: 4, value: { maxNotional: '5000' }, by: 'human:lxy' });
  ok('policy/set', { policyId: 'retention', version: 1, value: 'forever', by: 'policy' });

  bad('policy/set', {}, 'policyId');
  bad('policy/set', { policyId: 'risk', value: {}, by: 'human' }, 'version');
  bad('policy/set', { policyId: 'risk', version: 0, value: {}, by: 'human' }, 'version');
  bad('policy/set', { policyId: 'risk', version: 1.5, value: {}, by: 'human' }, 'version');
  bad('policy/set', { policyId: 'risk', version: 1, by: 'human' }, 'value');
  bad('policy/set', { policyId: 'risk', version: 1, value: { n: Number.NaN }, by: 'human' }, 'value');
  bad('policy/set', { policyId: 'risk', version: 1, value: {} }, 'by');
});

test('risk assess and kill-switch keep their verdicts', () => {
  ok('risk/assess', { verdict: 'allow', scope: 'pretrade', policyVersion: 4 });
  ok('risk/assess', {
    verdict: 'deny', scope: 'pretrade', policyVersion: 4, actionId: 'a_77c2', reason: 'notional cap',
  });
  ok('risk/kill-switch', { latched: true, reason: 'drift halt' });

  bad('risk/assess', {}, 'verdict');
  bad('risk/assess', { verdict: 'maybe', scope: 'pretrade', policyVersion: 4 }, 'verdict');
  bad('risk/assess', { verdict: 'allow', policyVersion: 4 }, 'scope');
  bad('risk/assess', { verdict: 'allow', scope: 'pretrade' }, 'policyVersion');
  bad('risk/assess', { verdict: 'allow', scope: 'pretrade', policyVersion: 0 }, 'policyVersion');
  bad('risk/assess', { verdict: 'allow', scope: 'pretrade', policyVersion: 4, actionId: 7 }, 'actionId');
  bad('risk/assess', { verdict: 'allow', scope: 'pretrade', policyVersion: 4, reason: '' }, 'reason');
  bad('risk/kill-switch', {}, 'latched');
  bad('risk/kill-switch', { latched: 'yes', reason: 'halt' }, 'latched');
  bad('risk/kill-switch', { latched: true }, 'reason');
});

test('risk liquidation carries the forced close and its margin numbers', () => {
  const liquidation = {
    executorId: 'paper:binance:linear-usdt',
    accountId: 'acc-1',
    instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' },
    currency: 'USDT',
    side: 'sell',
    qty: 1,
    price: 50_000,
    reason: 'maintenance-margin',
    clientOrderId: 'liq:paper:binance:linear-usdt:es_1:BTC/USDT:USDT:7',
    fee: 6.25,
    equity: -10,
    maintenanceMargin: 250,
    markPrice: 50_000,
    badDebt: 6.25,
    at: 1_700_000_000_000,
  };
  ok('risk/liquidation', liquidation);
  ok('risk/liquidation', { ...liquidation, badDebt: undefined });

  bad('risk/liquidation', {}, 'executorId');
  bad('risk/liquidation', { ...liquidation, side: 'long' }, 'side');
  bad('risk/liquidation', { ...liquidation, reason: 'margin' }, 'reason');
  bad('risk/liquidation', { ...liquidation, fee: -1 }, 'fee');
  bad('risk/liquidation', { ...liquidation, equity: Number.NaN }, 'equity');
  bad('risk/liquidation', { ...liquidation, surprise: 1 }, 'surprise');
});

test('approval request/decided/withdrawn, decided by is policy|human|timeout', () => {
  ok('approval/request', {
    approvalId: 'ap_1', actionId: 'a_77c2', policyId: 'approval', dueAt: 1_762_596_240_000,
  });
  ok('approval/decided', { approvalId: 'ap_1', outcome: 'approved', by: 'policy', policyVersion: 1 });
  ok('approval/decided', { approvalId: 'ap_1', outcome: 'rejected', by: 'human', policyVersion: 1 });
  ok('approval/decided', { approvalId: 'ap_1', outcome: 'rejected', by: 'timeout', policyVersion: 1 });
  ok('approval/decided', {
    approvalId: 'ap_1', outcome: 'rejected', by: 'policy', policyVersion: 1, reason: 'notional above cap',
  });
  ok('approval/withdrawn', { approvalId: 'ap_1', by: 'human:lxy', reason: 'stopped' });

  bad('approval/request', {}, 'approvalId');
  bad('approval/request', { approvalId: 'ap_1', actionId: 'a_77c2', policyId: 'approval' }, 'dueAt');
  bad('approval/request', {
    approvalId: 'ap_1', actionId: 'a_77c2', policyId: 'approval', dueAt: 1.5,
  }, 'dueAt');
  bad('approval/decided', {}, 'approvalId');
  bad('approval/decided', {
    approvalId: 'ap_1', outcome: 'approved', by: 'workflow', policyVersion: 1,
  }, 'by');
  bad('approval/decided', { approvalId: 'ap_1', outcome: 'maybe', by: 'policy', policyVersion: 1 }, 'outcome');
  bad('approval/decided', {
    approvalId: 'ap_1', outcome: 'approved', by: 'policy', policyVersion: 1, reason: '',
  }, 'reason');
  bad('approval/decided', { approvalId: 'ap_1', outcome: 'approved', by: 'policy' }, 'policyVersion');
  bad('approval/decided', {
    approvalId: 'ap_1', outcome: 'approved', by: 'policy', policyVersion: 1, workflowId: 'wf_1',
  }, 'workflowId');
  bad('approval/decided', {
    approvalId: 'ap_1', outcome: 'approved', by: 'policy', policyVersion: 1, model: 'x',
  }, 'model');
  bad('approval/withdrawn', { approvalId: 'ap_1', by: 'human' }, 'reason');
  bad('approval/withdrawn', { by: 'human', reason: 'stopped' }, 'approvalId');
});

test('venue call/result/error type the call triple', () => {
  ok('venue/call', { executorId: 'live:binance:spot', method: 'placeOrder' });
  ok('venue/call', { executorId: 'live:binance:spot', method: 'placeOrder', at: 1_762_596_180_000 });
  ok('venue/result', { executorId: 'live:binance:spot', method: 'placeOrder' });
  ok('venue/result', { executorId: 'live:binance:spot', method: 'placeOrder', ok: true });
  ok('venue/result', {
    executorId: 'live:binance:spot', method: 'placeOrder', ok: false,
    latencyMs: 312, error: 'insufficient balance',
  });
  ok('venue/error', {
    executorId: 'live:binance:spot', method: 'placeOrder', error: 'timeout',
  });

  bad('venue/call', {}, 'executorId');
  bad('venue/call', { executorId: 'e' }, 'method');
  bad('venue/call', { executorId: 'e', method: 'placeOrder', at: -1 }, 'at');
  bad('venue/result', { executorId: 'e' }, 'method');
  bad('venue/result', { executorId: 'e', method: 'placeOrder', ok: 'true' }, 'ok');
  bad('venue/result', {
    executorId: 'e', method: 'placeOrder', ok: true, latencyMs: -1,
  }, 'latencyMs');
  bad('venue/result', { executorId: 'e', method: 'placeOrder', ok: false, error: '' }, 'error');
  bad('venue/error', { executorId: 'e', method: 'placeOrder' }, 'error');
  bad('venue/error', { executorId: 'e', method: 'placeOrder', error: '' }, 'error');
});

test('covers exactly the catalog types of the seven execution groups', () => {
  const groups: ReadonlySet<string> = new Set([
    'inject', 'agent', 'action', 'policy', 'risk', 'approval', 'venue',
  ]);
  const catalog = EXECUTOR_EVENT_TYPES.filter((type) => groups.has(groupOf(type)));
  expect(catalog).toHaveLength(18);
  expect([...EXECUTION_PAYLOAD_TYPES].sort()).toEqual([...catalog].sort());
  for (const type of EXECUTION_PAYLOAD_TYPES) {
    expect(groups.has(type.slice(0, type.indexOf('/')))).toBe(true);
  }
  const invalidSamples: Readonly<Record<string, unknown>> = {
    'inject/prepared': {},
    'inject/sent': { injectionId: 7 },
    'inject/delivered': {},
    'inject/failed': {},
    'agent/turn': {},
    'action/call': {},
    'action/result': {},
    'action/rejected': {},
    'policy/set': {},
    'risk/assess': {},
    'risk/kill-switch': {},
    'risk/liquidation': {},
    'approval/request': {},
    'approval/decided': {},
    'approval/withdrawn': {},
    'venue/call': {},
    'venue/result': {},
    'venue/error': {},
  };
  for (const type of catalog) {
    const error = caught(() => { assertExecutionPayload(type, invalidSamples[type]); });
    expect(error).toBeInstanceOf(SessionFormatError);
    expect((error as SessionFormatError).code).toBe('invalid-event');
  }
});

test('unknown groups and unknown types are unknown-event, not invalid-event', () => {
  for (const type of ['order/intent', 'session/started', 'inject/queued', 'agent/turns', 'nope']) {
    const error = caught(() => { assertExecutionPayload(type, {}); });
    expect(error).toBeInstanceOf(SessionFormatError);
    expect((error as SessionFormatError).code).toBe('unknown-event');
    expect(String((error as Error).message)).toContain('unknown');
  }
});

test('only plain objects are payloads', () => {
  for (const data of [null, undefined, [], 'human', 1, true]) {
    const error = caught(() => { assertExecutionPayload('inject/sent', data); });
    expect((error as SessionFormatError).code).toBe('invalid-event');
    expect(String((error as Error).message)).toContain('plain object');
  }
  const bare = Object.assign(Object.create(null) as Record<string, unknown>, { injectionId: 'inj_a1' });
  ok('inject/sent', bare);
  const instance = new (class { readonly injectionId = 'inj_a1'; })();
  bad('inject/sent', instance, 'plain object');
});

test('unknown keys are rejected per event', () => {
  bad('inject/prepared', { ...prepared, purpose: 'signal' }, 'purpose');
  bad('inject/sent', { injectionId: 'inj_a1', messageId: 'msg_inj_a1' }, 'messageId');
  bad('agent/turn', {
    agentSessionId: 's1', decision: 'act', seqFrom: 1, seqTo: 2, text: 'hi',
  }, 'text');
  bad('action/result', { actionId: 'a', status: 'accepted', ok: true }, 'ok');
  bad('policy/set', { policyId: 'risk', version: 1, value: {}, by: 'human', scope: 'risk' }, 'scope');
  bad('risk/assess', { verdict: 'allow', scope: 'pretrade', policyVersion: 1, latched: true }, 'latched');
  bad('approval/request', {
    approvalId: 'a', actionId: 'x', policyId: 'p', dueAt: 1, outcome: 'approved',
  }, 'outcome');
  bad('approval/withdrawn', { approvalId: 'a', by: 'human', reason: 'stopped', outcome: 'rejected' }, 'outcome');
  bad('venue/result', { executorId: 'e', method: 'm', ok: true, at: 1 }, 'at');
});

test('guards assert but do not return a value', () => {
  const result: unknown = assertExecutionPayload('inject/sent', { injectionId: 'inj_a1' });
  expect(result).toBeUndefined();
  const data = { injectionId: 'inj_a1' };
  assertExecutionPayload('inject/sent', data);
  expect(data.injectionId).toBe('inj_a1');
});

test('payload errors are invalid-event with the field in the detail', () => {
  const error = caught(() => { assertExecutionPayload('approval/request', {}); });
  expect(error).toBeInstanceOf(SessionFormatError);
  expect((error as SessionFormatError).code).toBe('invalid-event');
  expect(String((error as Error).message)).toContain('request.approvalId');

  const message = caught(() => {
    assertExecutionPayload('inject/prepared', { ...prepared, messageId: 'wrong' });
  });
  expect(String((message as Error).message)).toContain('invalid-event: inject prepared.messageId');

  const agent = caught(() => {
    assertExecutionPayload('action/call', { ...call, agentSessionId: undefined });
  });
  expect(String((agent as Error).message)).toContain('invalid-event: action call.agentSessionId');
});
