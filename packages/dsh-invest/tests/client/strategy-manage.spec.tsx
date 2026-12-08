import { describe, expect, test, vi } from 'vitest';
import { StrategyManage } from '../../src/client/components/strategy-manage.tsx';
import type { TradingApi } from '../../src/client/trading-api.ts';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import { flush, mount } from './helpers/kit.ts';

const t = (key: string): string => key;
const strategy = { id: 'p1', name: 'Main', slug: 'main', attachedSessionId: undefined };
const summary: ExecutorSessionSummaryView = {
  executorSessionId: 'r1',
  createdAt: 1,
  lastSeq: 0,
  title: 'Executor Session 1',
  status: 'created',
  strategyId: 'p1',
  mode: 'paper',
  riskRuleId: 'full-access',
};

function api(overrides: Record<string, unknown> = {}): TradingApi {
  return {
    async readState() {
      return {
        accounts: { revision: 1, items: [{ id: 'a1', label: 'Binance testnet', executorId: 'testnet:binance:spot', mode: 'testnet', limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] }, defaultRiskRuleId: 'full-access' }] },
        strategies: { revision: 1, items: [strategy] },
        executorSessions: [],
      } as never;
    },
    ...overrides,
  } as unknown as TradingApi;
}

function setInput(view: ReturnType<typeof mount>, testid: string, value: string): void {
  const input = view.query(`[data-testid="${testid}"]`) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function setSelect(view: ReturnType<typeof mount>, testid: string, value: string): void {
  const input = view.query(`[data-testid="${testid}"]`) as HTMLSelectElement;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('StrategyManage', () => {
  test('creates an executor session from the selected strategy and opens it', async () => {
    const createSession = vi.fn(async () => ({ executorSessionId: 'r1' }));
    const listSessions = vi.fn(async () => [summary]);
    const open = vi.fn();
    const view = mount(
      <StrategyManage
        t={t}
        api={api({ async listExecutors() { return []; } })}
        createSession={createSession}
        listSessions={listSessions}
        onOpenExecutorSession={open}
      />,
    );
    await flush(() => {});
    // 策略只在「新建执行会话」的下拉里出现，管理页没有独立的策略列表。
    expect(view.text()).toContain('Main');
    expect(view.query('[data-testid="strategy-id"]')).toBeNull();
    expect(view.query('[data-testid="strategy-name"]')).toBeNull();
    expect(view.query('[data-testid="strategy-create"]')).toBeNull();

    await flush(() => { setSelect(view, 'session-strategy', 'p1'); setSelect(view, 'session-risk', 'human-approval'); });
    await flush(() => { (view.query('[data-testid="session-create"]') as HTMLButtonElement).click(); });
    expect(createSession).toHaveBeenCalledWith(expect.objectContaining({
      strategyId: 'p1',
      riskMode: 'human-approval',
      accounts: [expect.objectContaining({ executorId: 'testnet:binance:spot', mode: 'testnet', accountId: 'a1' })],
      policies: { risk: { version: 1, value: expect.objectContaining({ mode: 'human-approval' }) } },
      sessionId: expect.stringMatching(/^es_/),
    }));

    await flush(() => { (view.query('[data-testid="manage-session-open-r1"]') as HTMLButtonElement).click(); });
    expect(open).toHaveBeenCalledWith('r1', 'p1');
    view.unmount();
  });

  test('creates a paper executor session from a paper executor without a global paper account', async () => {
    const createSession = vi.fn(async () => ({ executorSessionId: 'r1' }));
    const view = mount(
      <StrategyManage
        t={t}
        api={api({
          async listExecutors() { return [{ id: 'paper:binance:linear-usdt', modes: ['paper'], mode: 'paper', market: 'perp' }]; },
        })}
        createSession={createSession}
        listSessions={async () => []}
        onOpenExecutorSession={vi.fn()}
      />,
    );
    await flush(() => {});
    await flush(() => { (view.query('#manage-target-paper') as HTMLButtonElement).click(); });
    await flush(() => { (view.query('[data-testid="session-paper-executor-paper:binance:linear-usdt"]') as HTMLInputElement).click(); });
    expect(view.query('[data-testid="session-paper-cash"]')).not.toBeNull();
    await flush(() => { setInput(view, 'session-paper-cash', '2500'); setInput(view, 'session-paper-leverage', '3'); });
    await flush(() => { (view.query('[data-testid="session-create"]') as HTMLButtonElement).click(); });
    expect(createSession).toHaveBeenCalledWith(expect.objectContaining({
      strategyId: 'p1',
      sessionId: expect.stringMatching(/^es_/),
      accounts: [expect.objectContaining({
        executorId: 'paper:binance:linear-usdt',
        kind: 'perp',
        mode: 'paper',
        initialCash: 2500,
        leverage: 3,
      })],
    }));
    view.unmount();
  });

  test('surfaces a create failure', async () => {
    const view = mount(
      <StrategyManage
        t={t}
        api={api()}
        createSession={async () => { throw 'create failed'; }}
        listSessions={async () => []}
        onOpenExecutorSession={vi.fn()}
      />,
    );
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="session-create"]') as HTMLButtonElement).click(); });
    expect(view.text()).toContain('create failed');
    view.unmount();
  });

  test('fails open without a client and renders the empty list', async () => {
    const none = mount(<StrategyManage t={t} onOpenExecutorSession={vi.fn()} />);
    await flush(() => {});
    expect(none.text()).toContain('trading.unavailable');
    none.unmount();
    const empty = mount(<StrategyManage t={t} api={api({ async readState() { return { accounts: { revision: 0, items: [] }, strategies: { revision: 0, items: [] }, executorSessions: [] } as never; } })} listSessions={async () => []} onOpenExecutorSession={vi.fn()} />);
    await flush(() => {});
    expect(empty.text()).toContain('trading.sessions.empty');
    empty.unmount();
  });

  test('surfaces a read error', async () => {
    const broken = mount(<StrategyManage t={t} api={api({ async readState() { throw new Error('offline'); } })} onOpenExecutorSession={vi.fn()} />);
    await flush(() => {});
    expect(broken.text()).toContain('offline');
    broken.unmount();
  });
});
