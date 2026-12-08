// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * US-PINE：真实宿主里从建策略到收到 Pine 信号。
 *
 * 轨迹全部走真实宿主：策略与执行会话走 HTTP 路由，脚本/触发器/订阅走
 * `/dsh-invest/actions` 的动作面，行情走 e2e 的 binance 公共 K 线，求值器与
 * inject 走插件自己的 host 链路。它不点向导，也不依赖模型：agent session 用
 * 当前页面的真实 chat session，信号到达后聊天里能读到注入正文。
 *
 * 跑法：
 *   DSH_E2E_PATH=e2e/packages/executor-session/37-pine-signal.spec.ts \
 *     pnpm run e2e:run
 *
 * 需要外网（data-api.binance.vision）与下一次 1m 收盘；整条故事上限 5 分钟。
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { workspaceDir } from '../../support/env.ts';
import { openTrading } from '../../support/trading.ts';

const PINE = '//@version=6\nindicator("e2e pine")\nplot((time / 60000) % 2 == 0 ? 1 : -1, title="signal")';
const DEADLINE_MS = 180_000;

type ActionReceipt<T = unknown> =
  | { readonly ok: true; readonly result: T }
  | { readonly ok: false; readonly code?: string; readonly message?: string };

interface EventRow {
  readonly seq: number;
  readonly type: string;
  readonly time: number;
  readonly data?: { readonly [key: string]: unknown };
}

/** host endpoint 记录里的 CLI token；动作面只认这一个。 */
async function cliToken(): Promise<string> {
  const home = process.env['DSH_E2E_HOME'];
  if (home === undefined || home === '') throw new Error('没有 DSH_E2E_HOME');
  const dir = join(home, 'invest', 'hosts');
  const file = (await readdir(dir)).find((name) => name.endsWith('.json'));
  if (file === undefined) throw new Error('没有 host endpoint record');
  const record = JSON.parse(await readFile(join(dir, file), 'utf8')) as { token?: string };
  if (record.token === undefined || record.token === '') throw new Error('host endpoint 没有 token');
  return record.token;
}

/** 当前页面的真实 chat session（插件把 `dsh-invest:session-workspace:<id>` 写在 localStorage）。 */
async function agentSessionId(page: Page): Promise<string> {
  const id = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((entry) => entry.startsWith('dsh-invest:session-workspace:'));
    return key === undefined ? '' : key.slice('dsh-invest:session-workspace:'.length);
  });
  if (id === '') throw new Error('页面还没有 chat session');
  return id;
}

/** 调一个 host 动作。 */
async function action<T>(
  page: Page,
  token: string,
  workspace: string,
  sessionId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ActionReceipt<T>> {
  return page.evaluate(async ({ token: value, workspace: cwd, sessionId: session, name: actionName, args: payload }) => {
    const response = await fetch(`/dsh-invest/actions/${encodeURIComponent(actionName)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dsh-invest-token': value },
      body: JSON.stringify({ args: payload, cwd, sessionId: session }),
    });
    return await response.json() as ActionReceipt<T>;
  }, { token, workspace, sessionId, name, args });
}

/** 读会话事件；失败直接抛出动作面的 code。 */
async function events(page: Page, token: string, workspace: string, sessionId: string, id: string): Promise<EventRow[]> {
  const result = await action<{ events?: EventRow[] }>(page, token, workspace, sessionId, 'executor.events', {
    executorSessionId: id,
    types: ['script/*', 'trigger/*', 'inject/*', 'action/result'],
    limit: 200,
    includeData: true,
  });
  if (!result.ok) throw new Error(`executor.events ${result.code ?? ''}: ${result.message ?? ''}`);
  return result.ok ? ((result.result as { events?: EventRow[] } | undefined)?.events ?? []) : [];
}

/** 等到事件里出现满足条件的行。 */
async function waitForEvent(
  page: Page,
  token: string,
  workspace: string,
  sessionId: string,
  id: string,
  predicate: (row: EventRow) => boolean,
  label: string,
): Promise<EventRow> {
  const deadline = Date.now() + DEADLINE_MS;
  while (Date.now() < deadline) {
    const rows = await events(page, token, workspace, sessionId, id);
    const hit = rows.find(predicate);
    if (hit !== undefined) return hit;
    await page.waitForTimeout(1_500);
  }
  throw new Error(`等不到 ${label}`);
}

test.describe('US-PINE 策略种子 → 会话脚本 → market.pine 信号', () => {
  test('真实宿主里写脚本、arm 触发器并收到 session-signals 注入', async ({ page }, testInfo) => {
    test.skip(process.env['DSH_E2E_SCRIPTED_MODEL'] !== '1', '需要 DSH_E2E_SCRIPTED_MODEL=1 才能断言 agent 回执');
    test.setTimeout(DEADLINE_MS + 120_000);
    await openTrading(page);
    const sessionId = await agentSessionId(page);
    const token = await cliToken();
    const workspace = workspaceDir();
    const suffix = Math.random().toString(36).slice(2, 8);
    const strategyId = `e2e-pine-${suffix}`;
    const executorSessionId = `es_e2e_pine_${suffix}`;

    const seeded = await page.evaluate(async ({
      strategyId: id, executorSessionId: sessionKey, workspace: cwd, session, token: value, suffix: tag,
    }) => {
      const headers = {
        'content-type': 'application/json',
        'x-dsh-invest-session': session,
      };
      const state = await (await fetch('/dsh-invest/trading/state', { headers })).json() as {
        strategies?: { revision?: number };
      };
      const created = await fetch('/dsh-invest/trading/strategies', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id,
          slug: id,
          name: `E2E Pine ${tag}`,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          riskRuleId: 'full-access',
          riskRuleConfig: { limits: { maxOrderNotional: 1000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } },
          baseRevision: state.strategies?.revision ?? 1,
        }),
      });
      if (!created.ok) throw new Error(`strategy ${created.status}: ${await created.text()}`);
      const signal = await fetch('/dsh-invest/actions/strategy.signal.set', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dsh-invest-token': value },
        body: JSON.stringify({
          args: { strategyId: id, script: '//@version=6\\nindicator("seed")\\nplot((time / 60000) % 2 == 0 ? 1 : -1, title="signal")', timeframe: '1', plot: 'signal' },
          cwd,
          sessionId: session,
        }),
      });
      const signalBody = await signal.json() as { ok?: boolean; code?: string; message?: string };
      if (signalBody.ok !== true) throw new Error(`strategy.signal.set ${signalBody.code ?? ''}: ${signalBody.message ?? ''}`);
      const readBack = await fetch('/dsh-invest/actions/strategy.signal.get', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dsh-invest-token': value },
        body: JSON.stringify({ args: { strategyId: id }, cwd, sessionId: session }),
      });
      const readBody = await readBack.json() as { ok?: boolean; result?: { configured?: boolean; path?: string } };
      if (readBody.ok !== true || readBody.result?.configured !== true) {
        throw new Error(`strategy.signal.get not configured: ${JSON.stringify(readBody)}`);
      }
      const sessionResponse = await fetch('/dsh-invest/executor-sessions', {
        method: 'POST',
        headers: { ...headers, 'x-dsh-invest-token': value },
        body: JSON.stringify({
          sessionId: sessionKey,
          strategyId: id,
          agentSessionId: session,
          scheduler: { kind: 'every', everyMs: 300_000 },
          riskMode: 'full-access',
          accounts: [{
            executorId: 'paper:binance:spot', pluginId: 'binance', kind: 'spot',
            mode: 'paper', venue: 'binance',
            accountId: `paper:${sessionKey}:paper-binance-spot`,
            accountRef: `paper:${sessionKey}:paper:binance:spot`,
            initialCash: 10_000,
          }],
        }),
      });
      if (!sessionResponse.ok) throw new Error(`session ${sessionResponse.status}: ${await sessionResponse.text()}`);
      const body = await sessionResponse.json() as { executorSessionId?: string };
      if (body.executorSessionId !== sessionKey) {
        throw new Error(`executor-sessions returned ${String(body.executorSessionId)}`);
      }
      return { strategyId: id, executorSessionId: sessionKey };
    }, { strategyId, executorSessionId, workspace, session: sessionId, token, suffix });
    const seededScript = await waitForEvent(
      page, token, workspace, sessionId, executorSessionId,
      (row) => row.type === 'script/written' && row.data?.['scriptId'] === 'strategy-signal',
      '策略种子 script/written',
    );
    expect(seededScript.data?.['origin']).toBe('strategy');
    expect(seededScript.data?.['revision']).toBe(1);

    const submit = async (name: string, args: Record<string, unknown>): Promise<void> => {
      const result = await action(page, token, workspace, sessionId, 'executor.submit', {
        executorSessionId,
        name,
        target: { kind: 'compose' },
        actor: 'agent',
        agentSessionId: sessionId,
        admission: 'next-step',
        args,
      });
      if (!result.ok) throw new Error(`executor.submit ${name} ${result.code ?? ''}: ${result.message ?? ''}`);
    };

    await submit('script.write', {
      scriptId: 'e2e-pine', title: 'E2E Pine', source: PINE, timeframe: '1', plot: 'signal',
    });
    await waitForEvent(
      page, token, workspace, sessionId, executorSessionId,
      (row) => row.type === 'script/written' && row.data?.['scriptId'] === 'e2e-pine',
      '会话脚本 script/written',
    );

    await submit('trigger.define', {
      triggerId: 'trg_e2e_pine',
      kind: 'market.pine',
      params: {
        scriptId: 'e2e-pine', venue: 'binance', ticker: 'BTC/USDT', timeframe: '1', plot: 'signal',
      },
    });
    await waitForEvent(
      page, token, workspace, sessionId, executorSessionId,
      (row) => row.type === 'trigger/defined' && row.data?.['triggerId'] === 'trg_e2e_pine',
      'trigger/defined',
    );

    const subscribed = await action<{ actionId?: string }>(page, token, workspace, sessionId, 'executor.subscribe', {
      executorSessionId,
      agentSessionId: sessionId,
      kind: 'dataset',
      key: { dataset: 'dsh-invest:session-signals', params: { sessionId: executorSessionId } },
    });
    if (!subscribed.ok) throw new Error(`executor.subscribe ${subscribed.code ?? ''}: ${subscribed.message ?? ''}`);
    const subscribeActionId = subscribed.ok ? subscribed.result?.actionId : undefined;
    if (subscribeActionId === undefined) throw new Error('executor.subscribe returned no actionId');
    await waitForEvent(
      page, token, workspace, sessionId, executorSessionId,
      (row) => row.type === 'action/result' && row.data?.['actionId'] === subscribeActionId,
      'session-signals 订阅打开',
    );

    await submit('trigger.arm', { triggerId: 'trg_e2e_pine' });
    await waitForEvent(
      page, token, workspace, sessionId, executorSessionId,
      (row) => row.type === 'trigger/armed' && row.data?.['triggerId'] === 'trg_e2e_pine',
      'trigger/armed',
    );

    const fired = await waitForEvent(
      page, token, workspace, sessionId, executorSessionId,
      (row) => row.type === 'trigger/fired' && row.data?.['triggerId'] === 'trg_e2e_pine',
      'Pine 信号 fire',
    );
    const evidence = fired.data?.['evidence'] as { scriptId?: string; state?: string; barTime?: number } | undefined;
    expect(evidence?.scriptId).toBe('e2e-pine');
    expect(['long', 'short']).toContain(evidence?.state);

    const prepared = await waitForEvent(
      page, token, workspace, sessionId, executorSessionId,
      (row) => row.type === 'inject/prepared' && row.data?.['agentSessionId'] === sessionId,
      'inject/prepared',
    );
    const delivered = await waitForEvent(
      page, token, workspace, sessionId, executorSessionId,
      (row) => row.type === 'inject/delivered' && row.data?.['injectionId'] === prepared.data?.['injectionId'],
      'inject/delivered',
    );
    expect(delivered.seq).toBeGreaterThan(fired.seq);

    // 注入正文就是 agent 收到的正文；scripted model 让这一轮正常收尾，聊天里有回执。
    expect(String(prepared.data?.['text'])).toContain('脚本 e2e-pine rev');
    testInfo.annotations.push({ type: 'pine-signal', description: String(prepared.data?.['text'] ?? '') });
    await expect(page.getByText('收到 Pine 信号。').first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('pine-signal.png'), fullPage: true });
    expect(seeded.strategyId).toBe(strategyId);
  });
});
