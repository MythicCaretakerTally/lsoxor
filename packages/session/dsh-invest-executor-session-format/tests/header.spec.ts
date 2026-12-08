// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import { parseExecutorSessionHeader } from '../src/header.ts';

const account = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  executorId: 'live:binance:spot',
  pluginId: 'binance',
  kind: 'spot',
  mode: 'live',
  venue: 'binance',
  accountId: 'a1',
  accountRef: 'vault:a1',
  instruments: [{ venue: 'binance', ticker: 'BTCUSDT' }],
  ...patch,
});

const header = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 4,
  kind: 'header',
  sessionId: 'exs_1',
  seq: 0,
  createdAt: 1,
  by: 'human:lxy',
  timezone: 'Asia/Shanghai',
  restore: 'auto',
  agents: ['s1', 's2'],
  accounts: [account()],
  policies: { approval: { version: 1, value: { mode: 'policy' } } },
  generation: 1,
  ...patch,
});

const codeOf = (value: unknown): unknown => {
  try {
    parseExecutorSessionHeader(value);
    return undefined;
  } catch (error) {
    return (error as { code?: unknown }).code;
  }
};

test('parses agents/accounts/policies', () => {
  const parsed = parseExecutorSessionHeader(header());
  expect(parsed.v).toBe(4);
  expect(parsed.kind).toBe('header');
  expect(parsed.sessionId).toBe('exs_1');
  expect(parsed.seq).toBe(0);
  expect(parsed.agents).toEqual(['s1', 's2']);
  expect(parsed.accounts).toEqual([account()]);
  expect(parsed.policies).toEqual({ approval: { version: 1, value: { mode: 'policy' } } });
  expect(parsed.strategy).toBeUndefined();
  expect(parsed.generation).toBe(1);
});

test('a strategy session requires a strategy and a live session forbids it', () => {
  expect(parseExecutorSessionHeader(header({
    purpose: 'strategy',
    strategy: { strategyId: 'st', revision: 1, digest: 'sha256:x' },
  })).purpose).toBe('strategy');
  expect(() => parseExecutorSessionHeader(header({ purpose: 'strategy' }))).toThrow('strategy');
  expect(parseExecutorSessionHeader(header({
    purpose: 'live',
    accounts: [account({ mode: 'live' })],
  })).purpose).toBe('live');
  expect(() => parseExecutorSessionHeader(header({
    purpose: 'live',
    accounts: [account({ mode: 'live' })],
    strategy: { strategyId: 'st', revision: 1, digest: 'sha256:x' },
  }))).toThrow('strategy');
  expect(() => parseExecutorSessionHeader(header({
    purpose: 'live',
    accounts: [account({ mode: 'paper', initialCash: 100 })],
  }))).toThrow('live accounts');
});

test('accepts manual restore and a full strategy ref', () => {
  const parsed = parseExecutorSessionHeader(header({
    restore: 'manual',
    strategy: { strategyId: 'st_btc', revision: 0, digest: 'sha256:abc' },
  }));
  expect(parsed.restore).toBe('manual');
  expect(parsed.strategy).toEqual({ strategyId: 'st_btc', revision: 0, digest: 'sha256:abc' });
});

test('rejects a stray discriminator key', () => {
  expect(() => parseExecutorSessionHeader(header({ type: 'executor-session' }))).toThrow('invalid-header');
  expect(codeOf(header({ type: 'executor-session' }))).toBe('invalid-header');
});

test('requires a header with seq 0 and an exact key set', () => {
  expect(() => parseExecutorSessionHeader(null)).toThrow('invalid-header');
  expect(() => parseExecutorSessionHeader([])).toThrow('invalid-header');
  expect(() => parseExecutorSessionHeader('header')).toThrow('invalid-header');
  expect(() => parseExecutorSessionHeader(header({ v: 1 }))).toThrow('invalid-header');
  expect(() => parseExecutorSessionHeader(header({ v: '2' }))).toThrow('invalid-header');
  expect(() => parseExecutorSessionHeader(header({ kind: 'event' }))).toThrow('invalid-header');
  expect(() => parseExecutorSessionHeader(header({ seq: 1 }))).toThrow('invalid-header');
  expect(() => parseExecutorSessionHeader(header({ extra: true }))).toThrow('invalid-header');
  expect(() => parseExecutorSessionHeader(header({ restore: 'never' }))).toThrow('invalid-header');
  const missing = header();
  delete missing['generation'];
  expect(() => parseExecutorSessionHeader(missing)).toThrow('invalid-header');
});

test('requires non-empty identity fields', () => {
  expect(() => parseExecutorSessionHeader(header({ sessionId: '' }))).toThrow('sessionId');
  expect(() => parseExecutorSessionHeader(header({ by: '' }))).toThrow('by');
  expect(() => parseExecutorSessionHeader(header({ timezone: '' }))).toThrow('timezone');
  expect(() => parseExecutorSessionHeader(header({ createdAt: -1 }))).toThrow('createdAt');
  expect(() => parseExecutorSessionHeader(header({ createdAt: 1.5 }))).toThrow('createdAt');
  expect(() => parseExecutorSessionHeader(header({ generation: 0 }))).toThrow('generation');
  expect(() => parseExecutorSessionHeader(header({ generation: 1.5 }))).toThrow('generation');
});

test('allows empty agents but rejects non-strings and duplicates', () => {
  expect(parseExecutorSessionHeader(header({ agents: [] })).agents).toEqual([]);
  expect(() => parseExecutorSessionHeader(header({ agents: 's1' }))).toThrow('agents');
  expect(() => parseExecutorSessionHeader(header({ agents: ['s1', 's1'] }))).toThrow('duplicate');
  expect(() => parseExecutorSessionHeader(header({ agents: [''] }))).toThrow('agents');
});

test('requires unique executorId and accountId across accounts', () => {
  expect(() => parseExecutorSessionHeader(header({
    accounts: [account(), account({ accountId: 'a2' })],
  }))).toThrow('duplicate executorId');
  expect(() => parseExecutorSessionHeader(header({
    accounts: [account(), account({ executorId: 'paper:binance:spot' })],
  }))).toThrow('duplicate accountId');
  const second = account({
    executorId: 'paper:binance:spot', mode: 'paper', accountId: 'a2', accountRef: 'paper:a2',
    instruments: [{ venue: 'binance', ticker: 'ETHUSDT' }],
  });
  expect(parseExecutorSessionHeader(header({ accounts: [account(), second] })).accounts).toHaveLength(2);
});

test('validates composed accounts but leaves cardinality to session creation', () => {
  expect(parseExecutorSessionHeader(header({ accounts: [] })).accounts).toEqual([]);
  expect(parseExecutorSessionHeader(header({
    accounts: [account({ instruments: [] })],
  })).accounts[0]?.instruments).toEqual([]);
  expect(() => parseExecutorSessionHeader(header({ accounts: {} }))).toThrow('accounts');
  expect(() => parseExecutorSessionHeader(header({ accounts: [{ ...account(), mode: 'real' }] }))).toThrow('mode');
  expect(() => parseExecutorSessionHeader(header({ accounts: [{ ...account(), extra: 1 }] }))).toThrow('unknown');
  expect(() => parseExecutorSessionHeader(header({ accounts: [account({ instruments: 'BTCUSDT' })] }))).toThrow('instruments');
  expect(() => parseExecutorSessionHeader(header({
    accounts: [account({ instruments: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'binance', ticker: 'BTCUSDT' }] })],
  }))).toThrow('duplicate');
  const missing = account();
  delete missing['accountRef'];
  expect(() => parseExecutorSessionHeader(header({ accounts: [missing] }))).toThrow('accountRef');
});

test('carries paper birth facts on accounts', () => {
  const parsed = parseExecutorSessionHeader(header({
    accounts: [account({ mode: 'paper', initialCash: 2500, leverage: 3 })],
  }));
  // 出生事实跟着账户走；JSON 往返之后语义不变（它们是日志里的历史值）。
  expect(parsed.accounts[0]).toMatchObject({ initialCash: 2500, leverage: 3 });

  const roundtrip = parseExecutorSessionHeader(JSON.parse(JSON.stringify(parsed)) as unknown);
  expect(roundtrip).toEqual(parsed);
  expect(roundtrip.accounts[0]?.initialCash).toBe(2500);
  expect(roundtrip.accounts[0]?.leverage).toBe(3);
  expect(Object.isFrozen(roundtrip.accounts[0])).toBe(true);

  // 缺省就是没有这两个键，而不是 undefined 值 —— 严格键集合对两者都要一致。
  const plain = parseExecutorSessionHeader(header());
  expect('initialCash' in (plain.accounts[0] ?? {})).toBe(false);
  expect('leverage' in (plain.accounts[0] ?? {})).toBe(false);

  // 0 起始现金与 1 倍杠杆是合法值（0 现金 = 只观察、不下单的纸面账户）。
  expect(parseExecutorSessionHeader(header({
    accounts: [account({ initialCash: 0, leverage: 1 })],
  })).accounts[0]).toMatchObject({ initialCash: 0, leverage: 1 });
});

test('marginMode and positionMode round-trip when present', () => {
  const parsed = parseExecutorSessionHeader(header({
    accounts: [account({ mode: 'paper', marginMode: 'isolated', positionMode: 'hedge' })],
  }));
  expect(parsed.accounts[0]).toMatchObject({ marginMode: 'isolated', positionMode: 'hedge' });
  expect('marginMode' in (account() as object)).toBe(false);
});

test('rejects invalid paper birth facts', () => {
  for (const initialCash of [-1, Number.NaN, Number.POSITIVE_INFINITY, '100']) {
    expect(() => parseExecutorSessionHeader(header({
      accounts: [account({ initialCash })],
    }))).toThrow('initialCash');
  }
  for (const leverage of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '2']) {
    expect(() => parseExecutorSessionHeader(header({
      accounts: [account({ leverage })],
    }))).toThrow('leverage');
  }
});

test('validates policy versions and JSON values', () => {
  expect(() => parseExecutorSessionHeader(header({ policies: [] }))).toThrow('policies');
  expect(() => parseExecutorSessionHeader(header({ policies: { '': { version: 1, value: {} } } }))).toThrow('policies');
  expect(() => parseExecutorSessionHeader(header({ policies: { risk: { version: 0, value: {} } } }))).toThrow('version');
  expect(() => parseExecutorSessionHeader(header({ policies: { risk: { version: 1.5, value: {} } } }))).toThrow('version');
  expect(() => parseExecutorSessionHeader(header({ policies: { risk: { version: 1 } } }))).toThrow('value');
  expect(() => parseExecutorSessionHeader(header({ policies: { risk: { version: 1, value: {}, extra: 1 } } }))).toThrow('unknown');
  expect(() => parseExecutorSessionHeader(header({ policies: { risk: { version: 1, value: { qty: Number.NaN } } } }))).toThrow('invalid-header');
  expect(parseExecutorSessionHeader(header({ policies: { risk: { version: 2, value: { max: 1 } } } })).policies['risk']?.version).toBe(2);
});

test('rejects secret-named keys inside policies and values', () => {
  expect(() => parseExecutorSessionHeader(header({
    policies: { risk: { version: 1, value: { apiKey: 'x' } } },
  }))).toThrow('secret-field');
  expect(() => parseExecutorSessionHeader(header({
    policies: { risk: { version: 1, value: { nested: { authorization: 'Bearer x' } } } },
  }))).toThrow('secret-field');
  expect(() => parseExecutorSessionHeader(header({
    policies: { credentials: { version: 1, value: {} } },
  }))).toThrow('secret-field');
  expect(() => parseExecutorSessionHeader(header({ token: 'x' }))).toThrow('secret-field');
  expect(codeOf(header({ policies: { risk: { version: 1, value: { password: 'x' } } } }))).toBe('secret-field');
});

test('validates a required strategy ref', () => {
  expect(() => parseExecutorSessionHeader(header({ strategy: null }))).toThrow('strategy');
  expect(() => parseExecutorSessionHeader(header({ strategy: { revision: 0, digest: 'sha256:x' } }))).toThrow('strategyId');
  expect(() => parseExecutorSessionHeader(header({ strategy: { strategyId: 'st', revision: -1, digest: 'sha256:x' } }))).toThrow('revision');
  expect(() => parseExecutorSessionHeader(header({ strategy: { strategyId: 'st', revision: 0.5, digest: 'sha256:x' } }))).toThrow('revision');
  expect(() => parseExecutorSessionHeader(header({ strategy: { strategyId: 'st', revision: 0 } }))).toThrow('digest');
  expect(() => parseExecutorSessionHeader(header({ strategy: { strategyId: 'st', revision: 0, digest: '' } }))).toThrow('digest');
  expect(() => parseExecutorSessionHeader(header({
    strategy: { strategyId: 'st', revision: 0, digest: 'sha256:x', extra: 1 },
  }))).toThrow('unknown');
  expect(parseExecutorSessionHeader(header({
    strategy: { strategyId: 'st', revision: 3, digest: 'sha256:x' },
  })).strategy?.revision).toBe(3);
});

test('rejects arrays that cannot survive a JSON round-trip', () => {
  const sparse = ['s1', 's2'];
  sparse.length = 3;
  expect(() => parseExecutorSessionHeader(header({ agents: sparse }))).toThrow('invalid-header');
  const sparseInstruments = [{ venue: 'binance', ticker: 'BTCUSDT' }];
  sparseInstruments.length = 2;
  expect(() => parseExecutorSessionHeader(header({ accounts: [account({ instruments: sparseInstruments })] }))).toThrow('invalid-header');
});

test('keeps a literal __proto__ policy without polluting the prototype', () => {
  const policies = JSON.parse(
    '{"risk":{"version":1,"value":{}},"__proto__":{"version":1,"value":{}}}',
  ) as Record<string, unknown>;
  const parsed = parseExecutorSessionHeader(header({ policies }));
  expect(Object.getPrototypeOf(parsed.policies)).toBe(Object.prototype);
  expect(Object.prototype.hasOwnProperty.call(parsed.policies, '__proto__')).toBe(true);
});

test('reports invalid-header on .code', () => {
  expect(codeOf(header({ seq: 1 }))).toBe('invalid-header');
  expect(codeOf(header({ agents: 's1' }))).toBe('invalid-header');
});

test('freezes the result and detaches it from the input', () => {
  const agents = ['s1'];
  const instruments = [{ venue: 'binance', ticker: 'BTCUSDT' }];
  const policies = { approval: { version: 1, value: { mode: 'policy' } } };
  const parsed = parseExecutorSessionHeader(header({
    agents,
    accounts: [account({ instruments })],
    policies,
    strategy: { strategyId: 'st', revision: 1, digest: 'sha256:x' },
  }));
  expect(Object.isFrozen(parsed)).toBe(true);
  expect(Object.isFrozen(parsed.agents)).toBe(true);
  expect(Object.isFrozen(parsed.accounts)).toBe(true);
  expect(Object.isFrozen(parsed.accounts[0])).toBe(true);
  expect(Object.isFrozen(parsed.accounts[0]?.instruments)).toBe(true);
  expect(Object.isFrozen(parsed.strategy)).toBe(true);
  expect(Object.isFrozen(parsed.policies)).toBe(true);
  expect(Object.isFrozen(parsed.policies['approval'])).toBe(true);
  expect(Object.isFrozen(parsed.policies['approval']?.value)).toBe(true);

  agents.push('s2');
  instruments.push({ venue: 'binance', ticker: 'ETHUSDT' });
  (policies['approval'] as { version: number }).version = 9;
  (policies['approval'].value as { mode: string }).mode = 'always';
  expect(parsed.agents).toEqual(['s1']);
  expect(parsed.accounts[0]?.instruments).toEqual([{ venue: 'binance', ticker: 'BTCUSDT' }]);
  expect(parsed.policies['approval']?.version).toBe(1);
  expect(parsed.policies['approval']?.value).toEqual({ mode: 'policy' });
});
