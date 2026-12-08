// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `GET /trading/portfolios`：组合是只读视图。
 *
 * 与 `routes.spec.ts` 分开，是因为这条路由的性质不同：它没有任何写入口，
 * 只有「读到了」与「有失败项」两种结果。
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleTradingRoute } from '../../../src/host/trading/routes.ts';
import { createTradingRuntime, type TradingRuntime } from '../../../src/host/trading/runtime.ts';
import { createTestRuntime } from './test-runtime.ts';
import { DEFAULT_RISK_LIMITS, parseAccount, parseStrategy } from '../../../src/shared/trading/index.ts';

let root = '';
let runtime: TradingRuntime;

interface CallResult {
  status: number;
  body: any;
}

async function call(route: string, method = 'GET'): Promise<CallResult> {
  const req = {
    method,
    url: route,
    _events: new Map<string, (...args: unknown[]) => void>(),
    on(event: string, listener: (...args: unknown[]) => void) { this._events.set(event, listener); },
    destroy() {},
  };
  let text = '';
  const res = {
    statusCode: 0,
    setHeader() {},
    end(body?: string) { text = body ?? ''; },
  };
  await handleTradingRoute(req as never, res as never, route, runtime);
  return { status: res.statusCode, body: text === '' ? undefined : JSON.parse(text) };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-portfolios-route-'));
  runtime = createTestRuntime({ root, now: () => 1000 });
  const strategy = parseStrategy({ id: 'pf1', name: '主策略', slug: 'main' });
  if (!strategy.ok) throw new Error(strategy.message);
  await runtime.strategies.create(strategy.value, 0);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe('GET /trading/portfolios', () => {
  it('返回策略切片与失败列表', async () => {
    const result = await call('/trading/portfolios');
    expect(result.status).toBe(200);
    expect(result.body.portfolios.map((view: { id: string }) => view.id)).toEqual(['strat:pf1']);
    expect(result.body.failures).toEqual([]);
  });

  it('组合不可写：任何非 GET 都是 405', async () => {
    const result = await call('/trading/portfolios', 'POST');
    expect(result.status).toBe(405);
    expect(result.body.code).toBe('method-not-allowed');
  });

  it('HEAD 与 GET 同义', async () => {
    const result = await call('/trading/portfolios', 'HEAD');
    expect(result.status).toBe(200);
  });
});
