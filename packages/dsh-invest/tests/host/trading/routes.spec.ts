import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleTradingRoute } from '../../../src/host/trading/routes.ts';
import { createTradingRuntime, type TradingRuntime } from '../../../src/host/trading/runtime.ts';
import { createTestRuntime } from './test-runtime.ts';
import { createBacktestEngineRegistry, createBuiltinBacktestEngine } from '../../../src/host/backtest/engines.ts';
import { DEFAULT_RISK_LIMITS, parseAccount, parseStrategy } from '../../../src/shared/trading/index.ts';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import { approvalLocale, resetApprovalLocaleForTests } from '../../../src/host/trading/approval-locale.ts';

let root = '';
let runtime: TradingRuntime;

interface CallResult {
  status: number;
  body: any;
}

const TEST_CONFIG = { limits: { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 100000, maxDailyNotional: 100000, maxPositionNotional: 100000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } };

async function call(route: string, options: { method?: string; body?: unknown; rawBody?: string; headers?: Record<string, string>; fetch?: typeof fetch; runtime?: TradingRuntime; backtestEngines?: import('../../../src/host/backtest/engines.ts').BacktestEngineRegistry; lake?: import('../../../src/host/lake/routes.ts').LakeRouteDeps; sources?: readonly import('../../../src/shared/sources.ts').PluginSourceInfo[]; liveSession?: (input: { readonly agentSessionId?: string; readonly force?: boolean }) => Promise<{ readonly ok: true; readonly executorSessionId: string; readonly reused: boolean } | { readonly ok: false; readonly code: string; readonly message: string }>; liveSessionStatus?: () => Promise<{ readonly running: boolean; readonly executorSessionId?: string }>; sessionSummaries?: () => Promise<readonly ExecutorSessionSummaryView[]> } = {}): Promise<CallResult> {
  const req = {
    method: options.method ?? 'GET',
    url: route,
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    _events: new Map<string, (...args: unknown[]) => void>(),
    on(this: { _events: Map<string, (...args: unknown[]) => void> }, event: string, listener: (...args: unknown[]) => void) {
      this._events.set(event, listener);
    },
    destroy() {},
  };
  let status = 0;
  let text = '';
  const res = {
    statusCode: 0,
    setHeader() {},
    end(body?: string) { status = res.statusCode; text = body ?? ''; },
    get statusCodeValue() { return status; },
  };
  const promise = handleTradingRoute(req as never, res as never, route, options.runtime ?? runtime, {
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.backtestEngines === undefined ? {} : { backtestEngines: options.backtestEngines }),
    ...(options.lake === undefined ? {} : { lake: options.lake }),
    ...(options.sources === undefined ? {} : { sources: options.sources }),
    ...(options.liveSession === undefined ? {} : { liveSession: options.liveSession }),
    ...(options.liveSessionStatus === undefined ? {} : { liveSessionStatus: options.liveSessionStatus }),
    ...(options.sessionSummaries === undefined ? {} : { sessionSummaries: options.sessionSummaries }),
  });
  if (options.rawBody !== undefined || options.body !== undefined) {
    let body = options.body;
    if ((options.method ?? 'GET') === 'POST' && route === '/trading/strategies'
      && typeof body === 'object' && body !== null && !Array.isArray(body)
      && !Object.hasOwn(body, 'riskRuleConfig')) {
      body = { ...(body as Record<string, unknown>), riskRuleConfig: TEST_CONFIG };
    }
    req._events.get('data')?.(new TextEncoder().encode(options.rawBody ?? JSON.stringify(body)));
    req._events.get('end')?.();
  }
  await promise;
  return { status: res.statusCode, body: text === '' ? undefined : JSON.parse(text) };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-routes-'));
  simSecrets.clear();
  runtime = createTestRuntime({ root, now: () => 1000, paperMarkets: () => [{ venue: 'binance', marketType: 'spot' }] });
});

afterEach(async () => {
  /*
   * 全量跑(多 worker)时 `rm` 会偶尔撞上 `ENOTEMPTY`:目录刚被读空,又有一笔落盘
   * 在里面建了文件。重试是这里唯一正确的处理 —— 断言已经跑完,不能因为清理竞态
   * 把一条通过的用例判红。
   */
  resetApprovalLocaleForTests();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const account = {
  id: 'a1', label: 'paper', executorId: 'paper:binance:spot', mode: 'paper', balance: 1000, defaultRiskRuleId: 'full-access',
  limits: { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 100000, maxDailyNotional: 100000, maxPositionNotional: 100000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] },
};


/**
 * 直接往集合里种账户。
 *
 * `/accounts` 已经不允许创建 paper 账户（它只由 Executor Session 创建时生成），但这些用例要一个
 * 执行目标来钉 Executor Session 路由本身，所以绕过 HTTP 种一份旧式账户数据。
 */
async function seedAccount(overrides: Record<string, unknown> = {}, credentials?: Record<string, string>): Promise<void> {
  const snapshot = await runtime.accounts.read();
  const parsed = parseAccount({ ...account, ...overrides });
  if (!parsed.ok) throw new Error(parsed.message);
  await runtime.createAccount(parsed.value, snapshot.revision, credentials);
}

/** 带凭据字段的 testnet 执行器；核心只内置 paper，所以由用例自己注册。 */
describe('approval locale', () => {
  it('remembers the last locale the client sent on a trading request', async () => {
    await call('/trading/state', { headers: { 'x-dsh-invest-locale': 'zh-CN' } });
    expect(approvalLocale()).toBe('zh');
    await call('/trading/state', { headers: { 'x-dsh-invest-locale': 'en-US' } });
    expect(approvalLocale()).toBe('en');
    // 未知语言不覆盖上一次;下一次实际的语言请求再改。
    await call('/trading/state', { headers: { 'x-dsh-invest-locale': 'xx-YY' } });
    expect(approvalLocale()).toBe('en');
  });
});

describe('egress IP', () => {
  /**
   * 按端点造一个出站替身：只解析 A 的端点与只解析 AAAA 的端点给不同答案，
   * 双栈兜底端点另给一份。族由端点决定，和真实网络一致。
   */
  function familyFetch(options: {
    readonly ipv4?: string;
    readonly ipv6?: string;
    readonly fallback?: string;
    readonly ipv6AnswersWith?: string;
  }): typeof fetch {
    return (async (url: string | URL) => {
      const target = String(url);
      if (target.includes('ipv6') || target.includes('api64')) {
        const value = options.ipv6AnswersWith ?? options.ipv6;
        if (value === undefined) throw new Error('no ipv6');
        return { ok: true, text: async () => value } as never;
      }
      if (target.includes('ipv4') || target.includes('ipify')) {
        if (options.ipv4 === undefined) throw new Error('no ipv4');
        return { ok: true, text: async () => JSON.stringify({ ip: options.ipv4 }) } as never;
      }
      if (options.fallback === undefined) throw new Error('no fallback');
      return { ok: true, text: async () => options.fallback } as never;
    }) as typeof fetch;
  }

  it('returns IPv4 and IPv6 separately', async () => {
    const result = await call('/trading/egress-ip', {
      fetch: familyFetch({ ipv4: '203.0.113.9', ipv6: '2001:db8::1' }),
    });
    expect(result).toMatchObject({
      status: 200,
      body: { ip: '203.0.113.9', ipv4: '203.0.113.9', ipv6: '2001:db8::1' },
    });
  });

  it('reports an IPv6-only egress without inventing an IPv4', async () => {
    const result = await call('/trading/egress-ip', {
      fetch: familyFetch({ ipv6: '2001:db8::1' }),
    });
    expect(result).toMatchObject({ status: 200, body: { ip: '2001:db8::1', ipv6: '2001:db8::1' } });
    expect(result.body.ipv4).toBeUndefined();
  });

  it('discards a wrong-family answer from the dual-stack fallback endpoint', async () => {
    // api64.ipify.org 在只有 IPv4 时会回 IPv4；不能把它当成 IPv6 的出口。
    const result = await call('/trading/egress-ip', {
      fetch: familyFetch({ ipv4: '203.0.113.9', ipv6AnswersWith: '203.0.113.9' }),
    });
    expect(result).toMatchObject({ status: 200, body: { ip: '203.0.113.9', ipv4: '203.0.113.9' } });
    expect(result.body.ipv6).toBeUndefined();
  });

  it('falls back to the dual-stack endpoint and reports failures', async () => {
    const fallback = await call('/trading/egress-ip', {
      fetch: familyFetch({ fallback: '198.51.100.4' }),
    });
    expect(fallback).toMatchObject({ status: 200, body: { ip: '198.51.100.4', ipv4: '198.51.100.4' } });
    const failed = await call('/trading/egress-ip', { fetch: async () => { throw new Error('offline'); } });
    expect(failed).toMatchObject({ status: 502, body: { code: 'egress-ip-unavailable' } });
  });

  it('probes through the egress path this key will use', async () => {
    // 不使用代理:与全局代理的出口 IP 不是同一个,不能拿 GET 那一份顶替。
    const direct = await call('/trading/egress-ip', {
      method: 'POST',
      body: { proxy: { mode: 'none' } },
      fetch: familyFetch({ ipv4: '198.51.100.7' }),
    });
    expect(direct).toMatchObject({ status: 200, body: { ip: '198.51.100.7' } });
  });

  it('refuses an unusable custom proxy instead of reporting the direct IP', async () => {
    const bad = await call('/trading/egress-ip', {
      method: 'POST',
      body: { proxy: { mode: 'custom', url: 'socks5://127.0.0.1:7890' } },
    });
    expect(bad).toMatchObject({ status: 400, body: { code: 'bad-args' } });
    const unknown = await call('/trading/egress-ip', {
      method: 'POST',
      body: { proxy: { mode: 'magic' } },
    });
    expect(unknown).toMatchObject({ status: 400, body: { code: 'bad-args' } });
  });

  it('rejects unsupported methods', async () => {
    await expect(call('/trading/egress-ip', { method: 'PUT' })).resolves.toMatchObject({ status: 405 });
  });

});

const simcredFields = [
  { key: 'apiKey', label: 'API Key', required: true },
  { key: 'apiSecret', label: 'API Secret', secret: true, required: true },
] as const;

function registerSimcred(): () => void {
  return runtime.executors.register({
    id: 'simcred',
    modes: ['testnet'],
    credentialFields: simcredFields,
    credentials: simCredentialStore(),
    async place() { return { ok: true }; },
  });
}

/** 执行器自己存的凭据；核心不再有 credentials.json。 */
const simSecrets = new Map<string, Record<string, string>>();

function simCredentialStore(): import('../../../src/host/trading/credentials.ts').ProviderCredentials {
  return {
    async read(target) {
      const values = simSecrets.get(target.id);
      return values === undefined ? undefined : { ...values };
    },
    async write(target, values) {
      const incoming = Object.fromEntries(
        Object.entries(values).filter(([, value]) => typeof value === 'string' && value.trim() !== ''),
      );
      simSecrets.set(target.id, { ...simSecrets.get(target.id), ...incoming });
    },
    async remove(target) {
      simSecrets.delete(target.id);
    },
  };
}

/** 读仿真凭据；没有写入时 undefined。 */
function readSecrets(): Record<string, string> | undefined {
  return simSecrets.get('a1');
}

describe('trading routes', () => {
  it('lists registered backtest engines and rejects methods', async () => {
    const registry = createBacktestEngineRegistry();
    registry.register(createBuiltinBacktestEngine({ sources: () => ['BINANCE'] }));
    await expect(call('/trading/backtest-engines', { backtestEngines: registry })).resolves.toMatchObject({ status: 200, body: { engines: registry.list() } });
    await expect(call('/trading/backtest-engines', { method: 'POST', backtestEngines: registry })).resolves.toMatchObject({ status: 405 });
    await expect(call('/trading/backtest-engines')).resolves.toMatchObject({ status: 503 });
  });

  it('runs a backtest through a registered engine', async () => {
    const registry = createBacktestEngineRegistry();
    registry.register(createBuiltinBacktestEngine({ sources: () => ['BINANCE'] }));
    const bars = [
      { time: 1, open: 100, high: 110, low: 90, close: 105 },
      { time: 2, open: 105, high: 115, low: 100, close: 110 },
    ];
    const result = await call('/trading/backtest/run', {
      method: 'POST', backtestEngines: registry, body: { sources: ['BINANCE'], bars, initialCash: 1000 },
    });
    expect(result.status).toBe(200);
    expect(result.body.result).toMatchObject({ engineId: 'builtin:simple', initialCash: 1000 });
    expect(result.body.result.trades).toHaveLength(2);
    await expect(call('/trading/backtest/run', { method: 'POST', backtestEngines: registry, rawBody: '{' })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/backtest/run', { method: 'POST', backtestEngines: registry, body: { sources: [], bars, initialCash: 1000 } })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/backtest/run', { method: 'POST', backtestEngines: registry, body: [] })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/backtest/run', { method: 'POST', backtestEngines: registry, body: { sources: ['NASDAQ'], bars, initialCash: 1000 } })).resolves.toMatchObject({ status: 404 });
    await expect(call('/trading/backtest/run', { method: 'GET', backtestEngines: registry })).resolves.toMatchObject({ status: 405 });
    await expect(call('/trading/backtest/run', { method: 'POST' })).resolves.toMatchObject({ status: 503 });
    await expect(call('/trading/backtest/run', {
      method: 'POST', backtestEngines: registry,
      headers: { 'content-type': 'text/plain' }, rawBody: '{}',
    })).resolves.toMatchObject({ status: 415 });
  });

  it('estimates backtest costs through the covering engine', async () => {
    const registry = createBacktestEngineRegistry();
    registry.register(createBuiltinBacktestEngine({ sources: () => ['BINANCE'] }));
    const estimated = await call('/trading/backtest/estimate', {
      method: 'POST', backtestEngines: registry, body: { sources: ['BINANCE'] },
    });
    expect(estimated.status).toBe(200);
    expect(estimated.body.estimate).toMatchObject({ feeBps: 10, slippageBps: 5, fundingBps: 0 });
    // 非字符串的数据源被丢掉,剩下的才是真的输入。
    await expect(call('/trading/backtest/estimate', { method: 'POST', backtestEngines: registry, body: { sources: ['BINANCE', 7] } })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/backtest/estimate', { method: 'POST', backtestEngines: registry, rawBody: '{' })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/backtest/estimate', { method: 'POST', backtestEngines: registry, body: { sources: [] } })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/backtest/estimate', { method: 'POST', backtestEngines: registry, body: [] })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/backtest/estimate', { method: 'POST', backtestEngines: registry, body: { sources: ['NASDAQ'] } })).resolves.toMatchObject({ status: 404 });
    await expect(call('/trading/backtest/estimate', { method: 'GET', backtestEngines: registry })).resolves.toMatchObject({ status: 405 });
    await expect(call('/trading/backtest/estimate', { method: 'POST' })).resolves.toMatchObject({ status: 503 });
  });

  it('surfaces engine estimate failures', async () => {
    const registry = createBacktestEngineRegistry();
    registry.register({
      info: {
        id: 'plugin:failing', label: 'Failing', sources: ['LOCAL'],
        assetClasses: ['spot'], capabilities: { fees: false, slippage: false, funding: false },
      },
      async estimate() { throw new Error('estimate-down'); },
      async run() { return {} as never; },
    });
    await expect(call('/trading/backtest/estimate', { method: 'POST', backtestEngines: registry, body: { sources: ['LOCAL'] } }))
      .resolves.toMatchObject({ status: 500, body: { code: 'estimate-down' } });
  });

  it('reads and replaces the allocation table', async () => {
    const calls: unknown[] = [];
    const stub = {
      allocations: { async read() { return { items: [], revision: 3 }; } },
      async replaceAllocations(items: unknown, baseRevision: number) {
        calls.push({ items, baseRevision });
        return { items, revision: baseRevision + 1 };
      },
    } as unknown as TradingRuntime;
    const listed = await call('/trading/allocations', { runtime: stub });
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ allocations: [], revision: 3 });

    const item = {
      strategyId: 's1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, share: 0.5,
    };
    const written = await call('/trading/allocations', { method: 'PUT', body: { allocations: [item], baseRevision: 3 }, runtime: stub });
    expect(written.status).toBe(200);
    expect(written.body).toMatchObject({ revision: 4 });
    expect(calls).toEqual([{ items: [item], baseRevision: 3 }]);

    // 非法 JSON 与缺字段都要 400,而不是把半张表写进去。
    expect((await call('/trading/allocations', { method: 'PUT', rawBody: '{ bad', runtime: stub })).status).toBe(400);
    expect((await call('/trading/allocations', { method: 'PUT', body: { allocations: [] }, runtime: stub })).status).toBe(400);
    expect((await call('/trading/allocations', { method: 'PUT', body: { allocations: [{ ...item, share: 'x' }], baseRevision: 3 }, runtime: stub })).status).toBe(400);
    expect((await call('/trading/allocations', { method: 'POST', runtime: stub })).status).toBe(405);
  });

  it('serves the strategy NAV series with its range and sampling options', async () => {
    const seen: unknown[] = [];
    const stub = {
      async strategyNav(strategyId: string, options: unknown) {
        seen.push({ strategyId, options });
        return { strategyId, points: [{ at: 1, net: 0, gross: 0, realizedPnl: 0, unrealizedPnl: 0 }] };
      },
    } as unknown as TradingRuntime;
    const result = await call('/trading/strategies/s1/nav?from=10&to=20&maxPoints=5', { runtime: stub });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ strategyId: 's1' });
    expect(seen).toEqual([{ strategyId: 's1', options: { from: 10, to: 20, maxPoints: 5 } }]);
    // 坏数字被忽略,不把 NaN 传下去。
    await call('/trading/strategies/s1/nav?from=nope', { runtime: stub });
    expect(seen[1]).toEqual({ strategyId: 's1', options: {} });
    const post = await call('/trading/strategies/s1/nav', { method: 'POST', runtime: stub });
    expect(post.status).toBe(405);
  });

  it('reads and writes the strategy document under strategies/<slug>', async () => {
    await seedAccount();
    await expect(call('/trading/strategies', {
      method: 'POST',
      body: { id: 'pf1', name: 'BTC 突破', slug: 'btc-breakout', baseRevision: 0 },
    })).resolves.toMatchObject({ status: 200 });

    const first = await call('/trading/strategies/pf1/document');
    expect(first).toMatchObject({ status: 200, body: { path: 'strategies/btc-breakout/strategy.md' } });
    expect(first.body.markdown).toContain('# BTC 突破');
    expect(await readFile(join(root, 'strategies/btc-breakout/strategy.md'), 'utf8')).toContain('# BTC 突破');

    await expect(call('/trading/strategies/pf1/document', {
      method: 'PUT', body: { markdown: '# 新策略\n\n只做 BTC。' },
    })).resolves.toMatchObject({ status: 200, body: { markdown: '# 新策略\n\n只做 BTC。\n' } });
    await expect(call('/trading/strategies/pf1/document')).resolves.toMatchObject({ status: 200, body: { markdown: '# 新策略\n\n只做 BTC。\n' } });

    await expect(call('/trading/strategies/pf1/document', { method: 'PUT', body: { markdown: '  ' } })).resolves.toMatchObject({ status: 500, body: { code: 'strategy document is empty' } });
    await expect(call('/trading/strategies/pf1/document', { method: 'PUT', rawBody: '{' })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/strategies/pf1/document', { method: 'PUT', body: { markdown: 1 } })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/strategies/missing/document')).resolves.toMatchObject({ status: 404 });
    await expect(call('/trading/strategies/pf1/document', { method: 'POST' })).resolves.toMatchObject({ status: 405 });
  });


  it('stores leverage and margin mode, and rejects out-of-range values', async () => {
    await seedAccount({ leverage: 5, marginMode: 'isolated' });
    const revision = 1;

    await expect(call('/trading/accounts', { method: 'POST', body: { ...account, id: 'a2', leverage: 200, baseRevision: 0 } }))
      .resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'paper', baseRevision: revision, marginMode: 'sideways' } }))
      .resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'paper', baseRevision: revision, leverage: 300 } }))
      .resolves.toMatchObject({ status: 400 });

    const updated = await call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'paper', baseRevision: revision, leverage: 10, marginMode: 'cross' } });
    expect(updated).toMatchObject({ status: 200, body: { value: { leverage: 10, marginMode: 'cross' } } });

    // 持仓模式同属账户级执行设置：双向持仓要能存下来，拼错要拒。
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'paper', baseRevision: updated.body.revision, positionMode: 'both' } }))
      .resolves.toMatchObject({ status: 400 });
    const hedged = await call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'paper', baseRevision: updated.body.revision, positionMode: 'hedge' } });
    expect(hedged).toMatchObject({ status: 200, body: { value: { positionMode: 'hedge' } } });
  });


  it('does not expose a funding endpoint; funding belongs to the executor', async () => {
    await expect(call('/trading/funding?instrumentId=BTC/USDT')).resolves.toMatchObject({ status: 404 });
  });


  it('rejects a request without a readable body stream', async () => {
    let status = 0;
    let text = '';
    const req = { method: 'POST', url: '/trading/accounts' };
    const res = { statusCode: 0, setHeader() {}, end(body?: string) { status = res.statusCode; text = body ?? ''; } };
    await handleTradingRoute(req as never, res as never, '/trading/accounts', runtime);
    expect(status).toBe(400);
    expect(JSON.parse(text)).toMatchObject({ code: 'bad-args' });
  });




  it('lists the built-in risk rules and rejects writes', async () => {
    const listed = await call('/trading/risk-rules');
    expect(listed.body.rules).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'full-access', builtin: true }),
      expect.objectContaining({ id: 'human-approval', builtin: true }),
    ]));
    await expect(call('/trading/risk-rules', { method: 'POST' })).resolves.toMatchObject({ status: 405 });
  });

  it('lists a bare risk rule without optional fields', async () => {
    runtime.riskRules.register({ id: 'bare:rule', evaluate: () => ({ decision: 'allow' as const, code: 'ok', detail: '' }) });
    const listed = await call('/trading/risk-rules');
    expect(listed.body.rules).toEqual(expect.arrayContaining([{ id: 'bare:rule' }]));
  });

  it('lists a plugin-registered risk rule with its metadata', async () => {
    runtime.riskRules.register({
      id: 'auto:test', version: '2', label: 'Auto test', description: 'review orders',
      evaluate: () => ({ decision: 'allow' as const, code: 'ok', detail: '' }),
    });
    const listed = await call('/trading/risk-rules');
    expect(listed.body.rules).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'auto:test', version: '2', label: 'Auto test', description: 'review orders' }),
    ]));
  });



  it('lists registered executors', async () => {
    await expect(call('/trading/executors')).resolves.toMatchObject({ status: 200, body: { executors: [{ id: 'paper:binance:spot', modes: ['paper'], orderTypes: ['limit', 'market'], venue: 'binance' }] } });
    await expect(call('/trading/executors', { method: 'HEAD' })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/executors', { method: 'POST' })).resolves.toMatchObject({ status: 405 });
  });

  it('takes kind and venue from executor fields, not from the id', async () => {
    const dispose = runtime.executors.register({
      id: 'paper:mystery:thing', modes: ['paper'], venue: 'mystery', marketType: 'linear-usdt',
      async place() { return { ok: true }; },
    });
    try {
      const listed = await call('/trading/executors?venue=mystery');
      expect(listed.status).toBe(200);
      expect(listed.body.executors).toMatchObject([{ id: 'paper:mystery:thing', kind: 'perp', venue: 'mystery', marketType: 'linear-usdt' }]);
    } finally {
      dispose();
    }
  });

  it('pages /trading/executors with a cursor and filters', async () => {
    const disposers = [0, 1, 2, 3, 4].map((index) => runtime.executors.register({
      id: `paper:bench:${index}`, modes: ['paper'], mode: 'paper', venue: 'bench', marketType: 'spot',
      async place() { return { ok: true }; },
    }));
    try {
      const first = await call('/trading/executors?venue=bench&limit=2');
      expect(first.status).toBe(200);
      expect((first.body.executors as Array<{ id: string }>).map((row) => row.id)).toEqual(['paper:bench:0', 'paper:bench:1']);
      expect(first.body.hasNext).toBe(true);
      expect(typeof first.body.nextCursor).toBe('string');

      const second = await call(`/trading/executors?venue=bench&limit=2&cursor=${encodeURIComponent(String(first.body.nextCursor))}`);
      expect((second.body.executors as Array<{ id: string }>).map((row) => row.id)).toEqual(['paper:bench:2', 'paper:bench:3']);
      expect(second.body.hasNext).toBe(true);

      const third = await call(`/trading/executors?venue=bench&limit=2&cursor=${encodeURIComponent(String(second.body.nextCursor))}`);
      expect((third.body.executors as Array<{ id: string }>).map((row) => row.id)).toEqual(['paper:bench:4']);
      expect(third.body.hasNext).toBe(false);
      expect(third.body.nextCursor).toBeUndefined();

      // 无 limit 仍是全量（旧客户端兼容）；过滤只收本市场。
      const full = await call('/trading/executors?venue=bench');
      expect(full.body.executors).toHaveLength(5);
      expect(full.body.hasNext).toBe(false);

      const filtered = await call('/trading/executors?venue=bench&q=bench%3A3');
      expect((filtered.body.executors as Array<{ id: string }>).map((row) => row.id)).toEqual(['paper:bench:3']);

      const byMode = await call('/trading/executors?venue=bench&mode=paper&limit=10');
      expect(byMode.body.executors).toHaveLength(5);
      expect(byMode.body.hasNext).toBe(false);
    } finally {
      for (const dispose of disposers.reverse()) dispose();
    }
  });

  it('reads the lake series table once for every executor', async () => {
    /*
     * allSeries() 是 SQLite 全表（本机 7k 行）。以前它在每个执行器的 map 里各调一次，
     * 同步 CPU 会堵住同轮发出的 /trading/state（策略页的「正在读取交易状态…」）。
     * 这条用例钉住：不管注册多少个执行器，全表只读一次。
     */
    const now = Date.now();
    const allSeries = vi.fn(() => [
      { seriesId: 'acme:spot:BTC:trade:1d', venue: 'acme', marketType: 'spot', symbol: 'BTC', kind: 'trade', tf: '1d', lastTs: now },
      { seriesId: 'acme:spot:ETH:trade:1d', venue: 'acme', marketType: 'spot', symbol: 'ETH', kind: 'trade', tf: '1d', lastTs: 0 },
    ]);
    const disposeA = runtime.executors.register({
      id: 'paper:acme:spot', modes: ['paper'], venue: 'acme', marketType: 'spot',
      async place() { return { ok: true }; },
    });
    const disposeB = runtime.executors.register({
      id: 'paper:acme:spot:alt', modes: ['paper'], venue: 'acme', marketType: 'spot',
      async place() { return { ok: true }; },
    });
    try {
      const listed = await call('/trading/executors', { lake: { cache: { allSeries } } as never });
      expect(listed.status).toBe(200);
      expect(allSeries).toHaveBeenCalledTimes(1);
      const row = (listed.body.executors as Array<Record<string, unknown>>)
        .find((executor) => executor['id'] === 'paper:acme:spot');
      expect(row).toMatchObject({ dataKinds: ['trade'], timeframes: ['1d'], symbols: 2, coveragePct: 50 });
    } finally {
      disposeB();
      disposeA();
    }
  });

  it('带后缀的执行器 id 用显式 marketType，不从 id 推导', async () => {
    const dispose = runtime.executors.register({
      id: 'paper:tencent:stock:1d',
      modes: ['paper'],
      venue: 'tencent',
      marketType: 'stock',
      market: 'spot',
      timeframe: '1d',
      settleCurrency: 'CNY',
      accountKind: 'cash',
      supportsLeverage: false,
      supportsShort: false,
      fees: { takerBps: 3 },
      lotSize: 100,
      settlementDays: 1,
      description: { zh: 'A 股日线模拟盘', en: 'A-share daily paper' },
      async place() { return { ok: true }; },
    });
    try {
      const listed = await call('/trading/executors');
      expect(listed.status).toBe(200);
      const row = (listed.body.executors as Array<{ id: string; venue?: string; marketType?: string }>)
        .find((executor) => executor.id === 'paper:tencent:stock:1d');
      // 不显式声明时 id 会被切成 `stock:1d`，台账会去查一个不存在的市场。
      expect(row).toMatchObject({
        venue: 'tencent',
        marketType: 'stock',
        timeframe: '1d',
        settleCurrency: 'CNY',
        accountKind: 'cash',
        supportsLeverage: false,
        supportsShort: false,
        fees: { takerBps: 3 },
        lotSize: 100,
        settlementDays: 1,
        description: { zh: 'A 股日线模拟盘', en: 'A-share daily paper' },
      });
    } finally {
      dispose();
    }
  });

  it('带后缀但不自带市场键的执行器不会被 id 推导出假市场', async () => {
    const dispose = runtime.executors.register({
      id: 'paper:acme:stock:1d',
      modes: ['paper'],
      venue: 'acme',
      async place() { return { ok: true }; },
    });
    try {
      const listed = await call('/trading/executors');
      const row = (listed.body.executors as Array<{ id: string; marketType?: string }>)
        .find((executor) => executor.id === 'paper:acme:stock:1d');
      expect(row).toBeDefined();
      expect(row!.marketType).toBeUndefined();
    } finally {
      dispose();
    }
  });

  it('lists credential fields declared by a registered executor', async () => {
    const dispose = registerSimcred();
    try {
      const listed = await call('/trading/executors');
      expect(listed.status).toBe(200);
      // 列表行还会带 kind/venue/marketType 等派生字段；本用例的契约是执行器自己声明的
      // 凭据字段，所以按包含匹配，credentialFields 仍逐项全等。
      expect(listed.body.executors).toEqual(expect.arrayContaining([expect.objectContaining({
        id: 'simcred',
        modes: ['testnet'],
        orderTypes: ['limit'],
        credentialFields: [
          { key: 'apiKey', label: 'API Key', required: true },
          { key: 'apiSecret', label: 'API Secret', secret: true, required: true },
        ],
      })]));
      // 通用 paper 只为旧账户/旧 Executor Session 保留，不出现在可新建执行器列表里。
      expect((listed.body.executors as Array<{ id: string }>).some((executor) => executor.id === 'paper')).toBe(false);
    } finally {
      dispose();
    }
  });

  it('state carries the strategy session rows and filters sessions without a strategy', async () => {
    const snapshot = await runtime.strategies.read();
    const parsed = parseStrategy({ id: 'p1', name: 'P1', slug: 'main' });
    if (!parsed.ok) throw new Error(parsed.message);
    await runtime.strategies.create(parsed.value, snapshot.revision);

    const result = await call('/trading/state', {
      sessionSummaries: async () => [
        { executorSessionId: 'r1', createdAt: 1, lastSeq: 0, strategyId: 'p1', status: 'running' },
        { executorSessionId: 'orphan', createdAt: 2, lastSeq: 0, strategyId: 'gone' },
        { executorSessionId: 'live', createdAt: 3, lastSeq: 0 },
      ],
    });
    expect(result.status).toBe(200);
    expect(result.body.sessionSummaries.map((row: { executorSessionId: string }) => row.executorSessionId)).toEqual(['r1']);
    // 没有 provider 的部署保持旧响应形状：不补一个空数组让页面以为「读到了、没有」。
    expect((await call('/trading/state')).body.sessionSummaries).toBeUndefined();
  });

  it('stores account credentials through the provider, not in state files', async () => {
    const dispose = registerSimcred();
    try {
      await expect(call('/trading/accounts', {
        method: 'POST',
        body: {
          ...account, executorId: 'simcred', mode: 'testnet', baseRevision: 0,
          credentials: { apiKey: 'key-value', apiSecret: 'super-secret' },
        },
      })).resolves.toMatchObject({ status: 200 });

      const state = await call('/trading/state');
      expect(state.status).toBe(200);
      expect(state.body.accounts.items).toHaveLength(1);
      expect(JSON.stringify(state.body)).not.toContain('super-secret');
      expect(JSON.stringify(state.body)).not.toContain('key-value');
      // 账户集合文件同样只放配置。
      expect(await readFile(join(root, 'accounts.json'), 'utf8')).not.toContain('super-secret');

      // 密钥在 provider 自己的存储里；核心没有 credentials.json。
      expect(readSecrets()).toEqual({ apiKey: 'key-value', apiSecret: 'super-secret' });
      await expect(readFile(join(root, 'credentials.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      dispose();
    }
  });

  it('updates credentials on PATCH and keeps them when omitted', async () => {
    const dispose = registerSimcred();
    try {
      await expect(call('/trading/accounts', {
        method: 'POST',
        body: {
          ...account, executorId: 'simcred', mode: 'testnet', baseRevision: 0,
          credentials: { apiKey: 'old-key', apiSecret: 'old-secret' },
        },
      })).resolves.toMatchObject({ status: 200 });

      await expect(call('/trading/accounts/a1', {
        method: 'PATCH',
        body: { label: 'Rotated', baseRevision: 1, credentials: { apiKey: 'new-key', apiSecret: 'new-secret' } },
      })).resolves.toMatchObject({ status: 200 });
      expect(readSecrets()).toEqual({ apiKey: 'new-key', apiSecret: 'new-secret' });

      // 省略 credentials 只改配置，不碰密钥。
      await expect(call('/trading/accounts/a1', {
        method: 'PATCH',
        body: { label: 'Renamed', baseRevision: 2 },
      })).resolves.toMatchObject({ status: 200, body: { value: { label: 'Renamed' } } });
      expect(readSecrets()).toEqual({ apiKey: 'new-key', apiSecret: 'new-secret' });

      // 空字符串 = 保留原值（provider 存储的合并语义）。
      await expect(call('/trading/accounts/a1', {
        method: 'PATCH',
        body: { label: 'Renamed', baseRevision: 3, credentials: { apiKey: '', apiSecret: '' } },
      })).resolves.toMatchObject({ status: 200 });
      expect(readSecrets()).toEqual({ apiKey: 'new-key', apiSecret: 'new-secret' });
    } finally {
      dispose();
    }
  });

  it('removes account credentials when the account is deleted', async () => {
    const dispose = registerSimcred();
    try {
      await expect(call('/trading/accounts', {
        method: 'POST',
        body: {
          ...account, executorId: 'simcred', mode: 'testnet', baseRevision: 0,
          credentials: { apiKey: 'key-value', apiSecret: 'super-secret' },
        },
      })).resolves.toMatchObject({ status: 200 });
      expect(readSecrets()).toEqual({ apiKey: 'key-value', apiSecret: 'super-secret' });

      await expect(call('/trading/accounts/a1', { method: 'DELETE' })).resolves.toMatchObject({ status: 200 });
      expect(readSecrets()).toBeUndefined();
    } finally {
      dispose();
    }
  });

  it('ignores non-string credential values', async () => {
    const dispose = registerSimcred();
    try {
      // 数组整体被忽略：请求成功，但没有写入任何密钥。
      await expect(call('/trading/accounts', {
        method: 'POST',
        body: { ...account, executorId: 'simcred', mode: 'testnet', baseRevision: 0, credentials: ['apiKey'] },
      })).resolves.toMatchObject({ status: 200 });
      expect(readSecrets()).toBeUndefined();

      // 全是非字符串值：同样被忽略。
      await expect(call('/trading/accounts/a1', {
        method: 'PATCH',
        body: { label: 'Numeric', baseRevision: 1, credentials: { apiKey: 1, apiSecret: 2 } },
      })).resolves.toMatchObject({ status: 200 });
      expect(readSecrets()).toBeUndefined();

      // 混合值：只留下字符串项，其余静默丢弃。
      await expect(call('/trading/accounts/a1', {
        method: 'PATCH',
        body: { label: 'Mixed', baseRevision: 2, credentials: { apiKey: 'kept-key', apiSecret: 3 } },
      })).resolves.toMatchObject({ status: 200 });
      expect(readSecrets()).toEqual({ apiKey: 'kept-key' });
    } finally {
      dispose();
    }
  });

  it('probes an account connection', async () => {
    await seedAccount();
    await expect(call('/trading/accounts/a1/test', { method: 'POST', body: {} })).resolves.toMatchObject({ status: 200, body: { ok: true, state: 'connected' } });
    await expect(call('/trading/accounts/a1/test', { method: 'GET' })).resolves.toMatchObject({ status: 405 });
    await expect(call('/trading/accounts/missing/test', { method: 'POST', body: {} })).resolves.toMatchObject({ status: 404 });
  });





  it('serves the read-only portfolio views and refuses writes', async () => {
    await seedAccount();
    await expect(call('/trading/strategies', { method: 'POST', body: { id: 'pf1', name: 'P', slug: 'main', baseRevision: 0 } })).resolves.toMatchObject({ status: 200 });
    const listed = await call('/trading/portfolios');
    expect(listed.status).toBe(200);
    expect(listed.body.portfolios).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'strat:pf1', scope: { kind: 'strategy', strategyId: 'pf1' } }),
    ]));
    // 策略切片不拥有资金:没有 cash/equity。
    const strategy = (listed.body.portfolios as Array<Record<string, unknown>>).find((item) => item['id'] === 'strat:pf1');
    expect(strategy).not.toHaveProperty('cash');
    expect(listed.body.failures).toEqual([]);
    await expect(call('/trading/portfolios', { method: 'HEAD' })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/portfolios', { method: 'POST' })).resolves.toMatchObject({ status: 405 });
  });

  it('deletes an empty strategy with the revision in the query or body', async () => {
    await seedAccount();
    await expect(call('/trading/strategies', { method: 'POST', body: { id: 'pf1', name: 'P', slug: 'main', baseRevision: 0 } })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/strategies/pf1')).resolves.toMatchObject({ status: 405 });
    await expect(call('/trading/strategies/pf1', { method: 'DELETE', body: {} })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/strategies/pf1?baseRevision=nope', { method: 'DELETE' })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/strategies/pf1?baseRevision=-1', { method: 'DELETE' })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/strategies/pf1?baseRevision=1', { method: 'DELETE' })).resolves.toMatchObject({ status: 200, body: { revision: 2 } });
    expect((await call('/trading/state')).body.strategies.items).toEqual([]);

    // body 里的 baseRevision 同样可用。
    await expect(call('/trading/strategies', { method: 'POST', body: { id: 'pf1', name: 'P', slug: 'main', baseRevision: 2 } })).resolves.toMatchObject({ status: 200 });
    // stale revision 与 collection store 一样是 409,不是「找不到」。
    await expect(call('/trading/strategies/pf1', { method: 'DELETE', body: { baseRevision: 99 } })).resolves.toMatchObject({ status: 409 });
    await expect(call('/trading/strategies/pf1', { method: 'DELETE', body: { baseRevision: 3 } })).resolves.toMatchObject({ status: 200, body: { revision: 4 } });
    await expect(call('/trading/strategies/missing', { method: 'DELETE', body: { baseRevision: 4 } })).resolves.toMatchObject({ status: 404 });
  });


  it('updates an account label and risk mode', async () => {
    await seedAccount();
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'Renamed', defaultRiskRuleId: 'human-approval', baseRevision: 1 } })).resolves.toMatchObject({ status: 200, body: { value: { label: 'Renamed', defaultRiskRuleId: 'human-approval' } } });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'Renamed', riskRuleId: 'full-access', baseRevision: 2 } })).resolves.toMatchObject({ status: 200, body: { value: { defaultRiskRuleId: 'full-access' } } });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', rawBody: '{' })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'Renamed', baseRevision: 2, limits: { maxOrderNotional: 5000 } } })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/accounts/a1', { method: 'PUT', body: { label: 'Renamed', defaultRiskRuleId: 'full-access', baseRevision: 3 } })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'Renamed', defaultRiskRuleId: 'nope', limits: [], baseRevision: 4 } })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'Renamed', mode: 'testnet', executorId: 'testnet:binance:spot', credentialRef: { testnet: 'k' }, baseRevision: 5 } })).resolves.toMatchObject({ status: 200, body: { value: { mode: 'testnet', credentialRef: { testnet: 'k' } } } });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'Renamed', mode: 'nope', executorId: '', baseRevision: 6 } })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/accounts/a1', { method: 'GET' })).resolves.toMatchObject({ status: 405 });
    await expect(call('/trading/accounts/a1', { method: 'PATCH', body: { label: 'x' } })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/accounts/missing', { method: 'PATCH', body: { label: 'x', baseRevision: 1 } })).resolves.toMatchObject({ status: 404 });
  });

  it('attaches and detaches a strategy', async () => {
    await seedAccount();
    await expect(call('/trading/strategies', { method: 'POST', body: { id: 'pf1', name: 'P', slug: 'main', baseRevision: 0 } })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/strategies/pf1/attach', { method: 'POST', body: { sessionId: 's1' } })).resolves.toMatchObject({ status: 200, body: { value: { attachedSessionId: 's1' } } });
    await expect(call('/trading/strategies/pf1/attach', { method: 'POST', body: { sessionId: 's2' } })).resolves.toMatchObject({ status: 409 });
    await expect(call('/trading/strategies/pf1/attach', { method: 'POST', body: {} })).resolves.toMatchObject({ status: 400 });
    await expect(call('/trading/strategies/pf1/attach', { method: 'GET' })).resolves.toMatchObject({ status: 405 });
    await expect(call('/trading/strategies/pf1/detach', { method: 'POST', body: {} })).resolves.toMatchObject({ status: 200 });
    expect((await call('/trading/state')).body.strategies.items[0].attachedSessionId).toBeUndefined();
  });


  it('defaults a missing method to GET', async () => {
    const res = { statusCode: 0, setHeader() {}, end() {} };
    await handleTradingRoute({ url: '/trading/state' } as never, res as never, '/trading/state', runtime);
    expect(res.statusCode).toBe(200);
  });

  it('accepts a string body chunk', async () => {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const req = { method: 'POST', url: '/trading/accounts', on(event: string, listener: (...args: unknown[]) => void) { listeners.set(event, listener); }, destroy() {} };
    const res = { statusCode: 0, setHeader() {}, end() {} };
    const promise = handleTradingRoute(req as never, res as never, '/trading/accounts', runtime);
    listeners.get('data')?.('{');
    listeners.get('end')?.();
    await promise;
    expect(res.statusCode).toBe(400);
  });



  it('maps unknown runtime errors to 500', async () => {
    await expect(call('/trading/strategies', { method: 'POST', body: { id: 'pf', name: 'P', slug: 'main', baseRevision: 0 } })).resolves.toMatchObject({ status: 200 });
    await expect(call('/trading/strategies', { method: 'POST', body: { id: 'pf', name: 'P', slug: 'main', baseRevision: 1 } })).resolves.toMatchObject({ status: 500 });
  });

  it('maps bad JSON, stale revision, missing executorSession and unknown route', async () => {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const req = { method: 'POST', url: '/trading/accounts', on(event: string, listener: (...args: unknown[]) => void) { listeners.set(event, listener); }, destroy() {} };
    let status = 0;
    const res = { statusCode: 0, setHeader() {}, end() { status = res.statusCode; } };
    const promise = handleTradingRoute(req as never, res as never, '/trading/accounts', runtime);
    listeners.get('data')?.(new TextEncoder().encode('{'));
    listeners.get('end')?.();
    await promise;
    expect(status).toBe(400);

    await expect(call('/trading/strategies', { method: 'POST', body: { id: 'pf', name: 'P', slug: 'main', baseRevision: 99 } })).resolves.toMatchObject({ status: 409 });
    await expect(call('/trading/sessions/nope')).resolves.toMatchObject({ status: 404 });
    await expect(call('/trading/nope')).resolves.toMatchObject({ status: 404 });
  });







});


describe('实盘会话路由', () => {
  it('没有接线时回 503', async () => {
    expect((await call('/trading/live-session')).status).toBe(503);
    expect((await call('/trading/live-session', { method: 'POST', body: {} })).status).toBe(503);
  });

  it('GET 回答运行状态,POST 带上 agent 并返回会话 id', async () => {
    const seen: Array<string | undefined> = [];
    const status = await call('/trading/live-session', {
      liveSessionStatus: async () => ({ running: true, executorSessionId: 'es_live' }),
    });
    expect(status.status).toBe(200);
    expect(status.body).toEqual({ running: true, executorSessionId: 'es_live' });
    const created = await call('/trading/live-session', {
      method: 'POST',
      body: { agentSessionId: 'agent_1' },
      liveSession: async (input) => {
        seen.push(input.agentSessionId);
        return { ok: true, executorSessionId: 'es_live', reused: false };
      },
    });
    expect(created.status).toBe(200);
    expect(created.body).toEqual({ ok: true, executorSessionId: 'es_live', reused: false });
    expect(seen).toEqual(['agent_1']);
  });

  it('force 只有显式布尔 true 才透传', async () => {
    const seen: Array<boolean | undefined> = [];
    const live = async (input: { readonly force?: boolean }) => {
      seen.push(input.force);
      return { ok: true as const, executorSessionId: 'es_live', reused: true };
    };
    await call('/trading/live-session', { method: 'POST', body: { force: true }, liveSession: live });
    await call('/trading/live-session', { method: 'POST', body: { force: false }, liveSession: live });
    // 宽松解析（字符串 "true"）会把普通点击误当成强制接管。
    await call('/trading/live-session', { method: 'POST', body: { force: 'true' }, liveSession: live });
    expect(seen).toEqual([true, undefined, undefined]);
  });

  it('锁冲突的结构化字段(owner/reason/detail)原样透给客户端', async () => {
    const locked = await call('/trading/live-session', {
      method: 'POST',
      body: {},
      liveSession: async () => ({
        ok: false,
        code: 'live-session-locked',
        message: '兜底',
        owner: { host: 'other-host', pid: 42, local: true },
      }),
    });
    expect(locked.status).toBe(409);
    expect(locked.body).toEqual({
      code: 'live-session-locked',
      message: '兜底',
      owner: { host: 'other-host', pid: 42, local: true },
    });

    const failed = await call('/trading/live-session', {
      method: 'POST',
      body: { force: true },
      liveSession: async () => ({
        ok: false,
        code: 'live-session-takeover-unavailable',
        message: '锁已释放,但本进程没能拿到它',
        owner: { host: 'other-host', pid: 42, local: true },
        reason: 'link-failed',
        detail: 'duplicate: session is locked by other-host:42',
      }),
    });
    expect(failed.status).toBe(409);
    expect(failed.body).toEqual({
      code: 'live-session-takeover-unavailable',
      message: '锁已释放,但本进程没能拿到它',
      owner: { host: 'other-host', pid: 42, local: true },
      reason: 'link-failed',
      detail: 'duplicate: session is locked by other-host:42',
    });
  });

  it('live 账户被占用时回 409 和错误码', async () => {
    const response = await call('/trading/live-session', {
      method: 'POST',
      body: {},
      liveSession: async () => ({ ok: false, code: 'live-account-busy', message: 'busy' }),
    });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ code: 'live-account-busy', message: 'busy' });
  });
});
