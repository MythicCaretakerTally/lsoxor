// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { StrategyDetail } from '../../src/client/components/strategy-detail.tsx';
import type { TradingApi } from '../../src/client/trading-api.ts';
import type { StrategyView } from '../../src/client/trading-workspace.ts';
import type { ExecutorSessionSummary } from '../../src/shared/trading/index.ts';
import { flush, mount } from './helpers/kit.ts';
import { setUiWorkspace } from '../../src/client/navigation.ts';

/** 字典在这里是恒等式:断言看到的是 key,所以「有没有说」比「说得美不美」更清楚。 */
const t = (key: string, params?: Record<string, string | number>): string =>
  params === undefined ? key : `${key}|${Object.values(params).join(':')}`;

const limits = {
  maxOrderNotional: 1000,
  maxDailyNotional: 10000,
  maxDailyOrders: 20,
  maxPositionNotional: 300,
  symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }],
  reduceOnlyWhenStale: true,
  maxDailyLoss: 100,
  maxDrawdownPct: 10,
  pauseAfterConsecutiveLosses: 3,
  maxSlippageBps: 50,
};
/* 策略实体本身:账户不是它的属性,账户视图由 Executor Session 反查。 */
const entity = { id: 'main', slug: 'main', name: 'Main', createdAt: 1, updatedAt: 10, riskRuleConfig: { limits } };
const accounts = [{
  id: 'paper', label: 'Paper', executorId: 'paper', mode: 'paper',
  defaultRiskRuleId: 'full-access',  createdAt: 1, updatedAt: 1,
}];
const executorSession = {
  id: 'r1', slug: 'r1', name: 'Executor Session 1', strategyId: 'main',
  execution: { kind: 'backtest', initialCash: 1000 }, sessionId: 'sess-1', status: 'running', riskRuleId: 'full-access',
   createdAt: 2, startedAt: 5,
};
const strategy = {
  id: 'main', slug: 'main', name: 'Main', strategy: entity, accounts, executorSessions: [executorSession], dataProviderIds: ['binance'],
} as unknown as StrategyView;

const summary = { executorSessionId: 'r1', pnl: 12, pnlPct: 0.24, orders: 3, trades: 2, fees: 0.1, durationMs: 723000 };

function detail(overrides: {
  strategy?: StrategyView;
  api?: TradingApi;
  summaries?: Readonly<Record<string, ExecutorSessionSummary>>;
  onOpenExecutorSession?: (executorSessionId: string) => void;
  onOpenJsonlExecutorSession?: (executorSessionId: string, title?: string) => void;
  locale?: string;
  onRefresh?: () => void;
  onManage?: () => void;
} = {}): ReturnType<typeof mount> {
  return mount(
    <StrategyDetail
      t={t}
      strategy={overrides.strategy ?? strategy}
      onOpenExecutorSession={overrides.onOpenExecutorSession ?? vi.fn()}
      {...(overrides.onOpenJsonlExecutorSession === undefined ? {} : { onOpenJsonlExecutorSession: overrides.onOpenJsonlExecutorSession })}
      onRunStrategy={vi.fn()}
      onBack={vi.fn()}
      api={overrides.api}
      summaries={overrides.summaries}
      sessions={(overrides.strategy ?? strategy).executorSessions.map((session) => ({
        executorSessionId: session.id, createdAt: session.createdAt, lastSeq: 0,
        title: session.name, status: session.status, strategyId: 'main',
        ...(session.execution.kind === 'testnet' ? {} : { mode: session.execution.kind }),
        riskRuleId: session.riskRuleId,
        ...(session.sessionId === '' ? {} : { sessionIds: [session.sessionId] }),
        ...(session.startedAt === undefined ? {} : { startedAt: session.startedAt }),
      }))}
      locale={overrides.locale}
      onRefresh={overrides.onRefresh}
      onManage={overrides.onManage}
    />,
  );
}

describe('StrategyDetail / Runs 表', () => {
  test('Runs 卡与策略列表同款:头 + 表拼成一张,不套内嵌圆角表格', () => {
    const view = detail();
    const runsCard = view.query('.dsh-invest-strategy-sessions-card');
    expect(runsCard).not.toBeNull();
    // 不能再是带 9px 内边距的普通卡:头/表直接拼在同一张卡里。
    expect(runsCard?.classList.contains('dsh-invest-strategy-card')).toBe(false);
    expect(runsCard?.querySelector('.dsh-invest-strategy-list-head')).not.toBeNull();
    expect(runsCard?.querySelector('.dsh-invest-strategy-table-wrap')).not.toBeNull();
    // 文件表与 strategy.md 也改成贴边的 flush 卡,不再是卡里套卡。
    expect(view.query('.dsh-invest-strategy-files-card')?.classList.contains('dsh-invest-strategy-flush-card')).toBe(true);
    expect(view.query('.dsh-invest-strategy-md-card')?.classList.contains('dsh-invest-strategy-flush-card')).toBe(true);
    view.unmount();
  });

  test('11 列按设计顺序排,每行列数对齐', () => {
    const view = detail();
    expect(view.queryAll('.dsh-invest-strategy-table thead th').map((cell) => cell.textContent))
      .toEqual([
        'trading.sessions.name', 'trading.session.status', 'trading.sessions.type', 'trading.sessions.account',
        'trading.strategies.risk', 'trading.sessions.started', 'trading.sessions.duration',
        'trading.metric.pnl', 'trading.sessions.orders', 'trading.sessions.trades', 'trading.sessions.session',
      ]);
    expect(view.queryAll('.dsh-invest-strategy-table > tbody > tr').map((row) => row.children.length)).toEqual([11]);
    expect(view.queryAll('.dsh-invest-strategy-table thead th').map((cell) => cell.getAttribute('data-col')))
      .toEqual(['name', 'status', 'type', 'accounts', 'risk', 'started', 'duration', 'pnl', 'orders', 'trades', 'session']);
    view.unmount();
  });

  test('整行可点,行内按钮也能打开 Executor Session;两者都不重复触发', async () => {
    const onOpenExecutorSession = vi.fn();
    const view = detail({ onOpenExecutorSession });
    await flush(() => { (view.query('[data-testid="detail-session-r1"]') as HTMLButtonElement).click(); });
    expect(onOpenExecutorSession).toHaveBeenCalledTimes(1);
    expect(onOpenExecutorSession).toHaveBeenCalledWith('r1');
    onOpenExecutorSession.mockClear();
    await flush(() => { (view.query('[data-testid="detail-session-row-r1"] td[data-col="status"]') as HTMLElement).click(); });
    expect(onOpenExecutorSession).toHaveBeenCalledTimes(1);
    expect(onOpenExecutorSession).toHaveBeenCalledWith('r1');
    view.unmount();
  });

  test('renders a plugin rule id verbatim', () => {
    const plugin = { ...strategy, executorSessions: [{ ...executorSession, riskRuleId: 'plugin:auto' }] } as StrategyView;
    const view = detail({ strategy: plugin });
    expect(view.text()).toContain('plugin:auto');
    view.unmount();
  });

  test('summary 的 PnL/订单/成交/时长落在对应格子', () => {
    const view = detail({ summaries: { r1: summary } });
    const row = view.query('.dsh-invest-strategy-table > tbody > tr') as HTMLTableRowElement;
    const cell = (col: string): string => row.querySelector(`td[data-col="${col}"]`)?.textContent ?? '';
    expect(cell('pnl')).toContain('+$12.00');
    expect(cell('pnl')).toContain('+0.24%');
    expect(row.querySelector('[data-tone="up"]')).not.toBeNull();
    expect(cell('orders')).toBe('3');
    expect(cell('trades')).toBe('2');
    expect(cell('duration')).toBe('12m 03s');
    expect(cell('accounts')).toBe('—');
    expect(cell('risk')).toBe('trading.risk.fullAccess');
    expect(cell('type')).toBe('trading.mode.backtest');
    expect(cell('session')).toBe('trading.agent.attached');
    view.unmount();
  });

  test('缺 summary / 账户 / 起始时间 / 会话时一律写 -,不编 0', () => {
    const sparse = {
      ...strategy,
      strategy: { ...strategy, updatedAt: 0 },
      executorSessions: [{ ...executorSession, execution: { kind: 'backtest', initialCash: 1000 }, sessionId: '', startedAt: undefined }],
    } as unknown as StrategyView;
    const view = detail({ strategy: sparse });
    const row = view.query('.dsh-invest-strategy-table > tbody > tr') as HTMLTableRowElement;
    const cell = (col: string): string => row.querySelector(`td[data-col="${col}"]`)?.textContent ?? '';
    expect(cell('started')).toBe('—');
    expect(cell('duration')).toBe('—');
    expect(cell('pnl')).toBe('—');
    expect(cell('orders')).toBe('—');
    expect(cell('trades')).toBe('—');
    expect(cell('accounts')).toBe('—');
    expect(cell('session')).toBe('—');
    // updatedAt=0 是「没记录」,不是 1970 年:整块 Updated 不出现。
    expect(view.text()).not.toContain('trading.strategy.updated');
    view.unmount();
  });

  test('状态胶囊由 executorSessions 推导(运行中/暂停/停止/无 Executor Session)', () => {
    const cases: ReadonlyArray<readonly [string, readonly unknown[]]> = [
      ['running', [executorSession]],
      ['paused', [{ ...executorSession, status: 'paused' }]],
      ['stopped', [{ ...executorSession, status: 'stopped' }]],
      ['created', []],
    ];
    for (const [expected, executorSessions] of cases) {
      const view = detail({ strategy: { ...strategy, executorSessions } as unknown as StrategyView });
      expect(view.query('.dsh-invest-strategy-about .dsh-invest-status')?.textContent)
        .toBe(`trading.session.status.${expected}`);
      view.unmount();
    }
  });

  test('状态取最新的一条 Executor Session,而不是数组里的第一条', () => {
    // 旧 Executor Session 已停止、随后新建了一条:策略是「待启动」,不是旧 Executor Session 的「已停止」。
    const stoppedOld = { ...executorSession, id: 'r-old', status: 'stopped', createdAt: 10 };
    const createdNew = { ...executorSession, id: 'r-new', status: 'created', createdAt: 20 };
    const created = detail({ strategy: { ...strategy, executorSessions: [stoppedOld, createdNew] } as unknown as StrategyView });
    expect(created.query('.dsh-invest-strategy-about .dsh-invest-status')?.textContent).toBe('trading.session.status.created');
    created.unmount();

    // 更早那个还在跑,但最新一条已中断:胶囊必须说中断 —— 数组顺序(新在前)也不影响。
    const runningOld = { ...executorSession, id: 'r-session', status: 'running', createdAt: 5 };
    const interruptedNew = { ...executorSession, id: 'r-int', status: 'interrupted', createdAt: 30 };
    const interrupted = detail({ strategy: { ...strategy, executorSessions: [interruptedNew, runningOld] } as unknown as StrategyView });
    expect(interrupted.query('.dsh-invest-strategy-about .dsh-invest-status')?.textContent).toBe('trading.session.status.interrupted');
    interrupted.unmount();
  });

  test('没有 Executor Session 时风险模式回退到账户默认值,而不是显示 —', () => {
    // 设计里 About 永远有一个风险标签;Executor Session 还没建时,账户的 defaultRiskRuleId 才是真话。
    const view = detail({ strategy: { ...strategy, executorSessions: [] } as unknown as StrategyView });
    expect(view.query('.dsh-invest-strategy-about .dsh-invest-status')?.textContent).toBe('trading.session.status.created');
    expect(view.query('.dsh-invest-strategy-about .dsh-invest-strategy-tag')?.textContent).toBe('trading.risk.fullAccess');
    view.unmount();
  });

  test('Runs 表沿用列表的 data-col 降级档位(accounts/risk 在窄面板先走)', () => {
    const view = detail();
    const cols = view.queryAll('.dsh-invest-strategy-table thead th').map((cell) => cell.getAttribute('data-col'));
    expect(cols).toContain('accounts');
    expect(cols).toContain('risk');
    view.unmount();
  });
});

describe('StrategyDetail / About', () => {
  test('身份块:标识、状态胶囊、路径、硬性上限', () => {
    const view = detail();
    expect(view.query('.dsh-invest-strategy-mark')?.textContent).toBe('M');
    const pill = view.query('.dsh-invest-strategy-about .dsh-invest-status');
    expect(pill?.textContent).toBe('trading.session.status.running');
    expect(pill?.getAttribute('data-tone')).toBe('ok');
    expect(view.text()).toContain('strategies/main');
    expect(view.text()).toContain('trading.risk.fullAccess');
    expect(view.text()).toContain('trading.strategy.hardLimits');
    expect(view.text()).toContain('$1,000.00');
    expect(view.text()).toContain('$10,000.00');
    expect(view.text()).toContain('BTC/USDT');
    expect(view.text()).toContain('binance');
    expect(view.text()).toContain('Paper');
    view.unmount();
  });

  test('规则配置缺省时落回默认硬上限,而不是编 0', () => {
    const view = detail({
      strategy: { ...strategy, strategy: { ...entity, riskRuleConfig: undefined } } as unknown as StrategyView,
    });
    expect(view.text()).toContain('trading.strategy.hardLimits');
    expect(view.text()).toContain('$100.00');
    view.unmount();
  });

  test('白名单为空或缺失时不画 Allowlist 片段', () => {
    const empty = detail({
      strategy: {
        ...strategy, strategy: { ...entity, riskRuleConfig: { limits: { ...limits, symbolAllowlist: [] } } },
      } as unknown as StrategyView,
    });
    expect(empty.text()).toContain('trading.strategy.hardLimits');
    expect(empty.text()).not.toContain('trading.strategy.allowlist');
    empty.unmount();

    const missing = detail({
      strategy: {
        ...strategy, strategy: { ...entity, riskRuleConfig: { limits: { ...limits, maxOrderNotional: 1000, maxDailyNotional: 5000, symbolAllowlist: [] } } },
      } as unknown as StrategyView,
    });
    expect(missing.text()).toContain('trading.strategy.hardLimitOrder');
    expect(missing.text()).toContain('$1,000.00');
    expect(missing.text()).toContain('trading.strategy.hardLimitDaily');
    expect(missing.text()).toContain('$5,000.00');
    expect(missing.text()).not.toContain('trading.strategy.allowlist');
    missing.unmount();
  });

  test('description 与 tags 只在有值时才画', () => {
    const described = detail({
      strategy: {
        ...strategy,
        strategy: { ...strategy, description: 'Trade 4h breakouts', tags: ['4h', 'breakout'] },
      } as unknown as StrategyView,
    });
    expect(described.query('.dsh-invest-strategy-about-text')?.textContent).toBe('Trade 4h breakouts');
    expect(described.text()).toContain('4h');
    expect(described.text()).toContain('breakout');
    described.unmount();

    const plain = detail();
    expect(plain.query('.dsh-invest-strategy-about-text')).toBeNull();
    expect(plain.query('.dsh-invest-strategy-about-tags')).toBeNull();
    plain.unmount();
  });

  test('没有账户时只说没有账户,不画空列表', () => {
    const view = detail({
      strategy: { ...strategy, accounts: [], executorSessions: [] } as unknown as StrategyView,
    });
    expect(view.text()).toContain('trading.strategy.noAccounts');
    expect(view.text()).toContain('trading.sessions.newEmpty');
    expect(view.queryAll('.dsh-invest-strategy-table thead th')).toHaveLength(11);
    view.unmount();
  });
});

describe('StrategyDetail / 文件区', () => {
  test('文件区是表格:Name / Size / Updated', () => {
    const view = detail();
    // 输入 55:所有文件表都固定成这三列,目录与策略正文各按自己的语义写 Size。
    expect(view.queryAll('.dsh-invest-strategy-file-table thead th')
      .map((cell) => cell.textContent)
      .filter((text) => text !== ''))
      .toEqual(['trading.files.name', 'trading.files.size', 'trading.files.updated']);
    expect(view.queryAll('.dsh-invest-strategy-file-table thead th').map((cell) => cell.getAttribute('data-col')))
      .toEqual(['name', 'size', 'updated']);
    expect(view.text()).toContain('sessions/');
    expect(view.text()).toContain('strategy.md');
    // 目录行写人话(几条 Executor Session),不写字节数。
    const sizes = view.queryAll('.dsh-invest-strategy-file-table tbody td[data-col="size"]').map((cell) => cell.textContent);
    expect(sizes[0]).toContain('trading.sessions.count');
    // 正文还没读到:Size 画 —,不估算一个字节数。
    expect(sizes[1]).toBe('—');
    expect(view.queryAll('.dsh-invest-strategy-file-table tbody td[data-col="updated"]').map((cell) => cell.textContent))
      .toEqual(['1970-01-01', '1970-01-01']);
    view.unmount();
  });

  test('Updated 走同一个日期助手,en 与 zh 都可复核', () => {
    const en = detail({ locale: 'en' });
    expect(en.queryAll('.dsh-invest-strategy-file-table tbody td[data-col="updated"]').map((cell) => cell.textContent))
      .toEqual(['01/01/1970', '01/01/1970']);
    expect(en.text()).toContain('trading.strategy.updated|01/01/1970');
    en.unmount();

    const zh = detail({ locale: 'zh' });
    expect(zh.queryAll('.dsh-invest-strategy-file-table tbody td[data-col="updated"]').map((cell) => cell.textContent))
      .toEqual(['1970/01/01', '1970/01/01']);
    zh.unmount();
  });

  test('markdown 卡头显示 document.path', async () => {
    const api = {
      async readStrategyDocument() {
        return { path: 'strategies/main/strategy.md', markdown: '# Main plan\n' };
      },
    } as never;
    const view = detail({ api });
    await flush(() => {});
    expect(view.query('.dsh-invest-strategy-md-path')?.textContent).toBe('strategies/main/strategy.md');
    expect(view.query('.dsh-invest-strategy-markdown')?.textContent).toContain('# Main plan');
    view.unmount();
  });

  test('读取中与读取失败分开:失败带错误文案和重试按钮', async () => {
    let settle: ((document: { path: string; markdown: string }) => void) | undefined;
    const pending = {
      readStrategyDocument: () => new Promise((resolve) => { settle = resolve; }),
    } as never;
    const loading = detail({ api: pending });
    await flush(() => {});
    // 文件卡的加载文案是 files 专用的,不复用整页的 trading.loading。
    expect(loading.text()).toContain('trading.files.loading');
    expect(loading.text()).not.toContain('trading.loading');
    expect(loading.query('.dsh-invest-strategy-retry')).toBeNull();
    await flush(() => { settle?.({ path: 'strategies/main/strategy.md', markdown: '# late' }); });
    expect(loading.text()).toContain('# late');
    loading.unmount();

    let calls = 0;
    const flaky = {
      async readStrategyDocument() {
        calls += 1;
        if (calls === 1) throw new Error('disk down');
        return { path: 'strategies/main/strategy.md', markdown: '# back' };
      },
    } as never;
    const failing = detail({ api: flaky });
    await flush(() => {});
    expect(failing.text()).toContain('disk down');
    expect(failing.query('.dsh-invest-strategy-md-path')).toBeNull();
    const retry = failing.query('.dsh-invest-strategy-retry') as HTMLButtonElement;
    expect(retry).not.toBeNull();
    await flush(() => { retry.click(); });
    await flush(() => {});
    expect(failing.text()).toContain('# back');
    expect(failing.text()).not.toContain('disk down');
    failing.unmount();
  });

  test('没有读取接口时如实说「尚未落盘」,不说在读取', async () => {
    const view = detail();
    await flush(() => {});
    expect(view.text()).toContain('trading.files.unavailable');
    expect(view.text()).not.toContain('trading.loading');
    view.unmount();
  });

  test('Runs 表可按名字搜索、按状态过滤并按创建时间排序', async () => {
    const older = { ...executorSession, id: 'r0', slug: 'r0', name: 'Older executorSession', createdAt: 1, status: 'stopped' };
    const view = detail({ strategy: { ...strategy, executorSessions: [executorSession, older] } as unknown as StrategyView });
    expect(view.queryAll('[data-testid^="detail-session-row-"]')).toHaveLength(2);

    const search = view.query('[data-testid="detail-session-search"]') as HTMLInputElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'older');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(view.queryAll('[data-testid^="detail-session-row-"]')).toHaveLength(1);
    expect(view.query('[data-testid="detail-session-row-r0"]')).not.toBeNull();

    // 清空搜索,按状态过滤。
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const filter = view.query('[data-testid="detail-session-filter"]') as HTMLSelectElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(filter, 'running');
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(view.queryAll('[data-testid^="detail-session-row-"]')).toHaveLength(1);
    expect(view.query('[data-testid="detail-session-row-r1"]')).not.toBeNull();

    // 无命中时用「搜索无结果」而不是「还没有 Executor Session」。
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(filter, 'all');
      filter.dispatchEvent(new Event('change', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'zzz');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(view.text()).toContain('trading.sessions.noMatch');
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // 排序:按创建时间倒序。
    expect(view.queryAll('[data-testid^="detail-session-row-"]')[0]!.getAttribute('data-testid')).toBe('detail-session-row-r1');
    const sort = view.query('[data-testid="detail-session-sort"]') as HTMLButtonElement;
    await flush(() => { sort.click(); });
    expect(sort.getAttribute('aria-pressed')).toBe('true');
    expect(view.queryAll('[data-testid^="detail-session-row-"]')[0]!.getAttribute('data-testid')).toBe('detail-session-row-r1');
    await flush(() => { sort.click(); });
    view.unmount();
  });

  test('strategy-level risk mode and hard limits override account fallbacks', () => {
    const custom = {
      ...strategy,
      strategy: { ...strategy, riskRuleId: 'human-approval', riskRuleConfig: { limits: { ...limits, maxOrderNotional: 777, symbolAllowlist: [{ venue: 'binance', ticker: 'ETH/USDT' }] } } },
      executorSessions: [],
    } as unknown as StrategyView;
    const view = detail({ strategy: custom });
    expect(view.text()).toContain('trading.risk.human');
    expect(view.text()).toContain('$777.00');
    expect(view.text()).toContain('ETH/USDT');
    view.unmount();

    // 没有策略级模式时退回账户的默认模式。
    const fallback = detail({ strategy: { ...strategy, executorSessions: [] } as unknown as StrategyView });
    expect(fallback.text()).toContain('trading.risk.fullAccess');
    fallback.unmount();
  });

  test('strategy.md size is bytes when readable, in three human units', async () => {
    for (const [markdown, expected] of [['x'.repeat(10), '10 B'], ['x'.repeat(2048), '2.0 KB'], ['x'.repeat(1024 * 1024 + 1), '1.0 MB']] as const) {
      const api = { async readStrategyDocument() { return { path: 'strategies/main/strategy.md', markdown }; } } as never;
      const view = detail({ api });
      await flush(() => {});
      expect(view.query('[data-testid="strategy-md-size"]')?.textContent).toBe(expected);
      view.unmount();
    }
  });

  test('renders the real directory listing when the host provides one', async () => {
    const api = {
      async readStrategyFiles() {
        return {
          path: 'strategies/main',
          files: [
            { name: 'sessions/', kind: 'directory', size: 0, entries: 3, updatedAt: Date.UTC(2026, 9, 19, 8, 2) },
            { name: 'strategy.md', kind: 'file', size: 2048, updatedAt: Date.UTC(2026, 9, 18, 9, 30) },
          ],
        };
      },
    } as never;
    const view = detail({ api, locale: 'en' });
    await flush(() => {});
    // 路径条与行都来自响应,不是写死的两项。
    expect(view.query('.dsh-invest-strategy-repo-bar')?.textContent).toContain('strategies/main');
    const rows = view.queryAll('.dsh-invest-strategy-file-table tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('[data-col="size"]')?.textContent).toContain('3');
    expect(rows[0]?.querySelector('[data-col="updated"]')?.textContent).toBe('10/19/2026');
    expect(rows[1]?.querySelector('[data-col="size"]')?.textContent).toBe('2.0 KB');
    expect(rows[1]?.querySelector('[data-col="updated"]')?.textContent).toBe('10/18/2026');
    // About 的 Updated 也是文件 mtime,而不是 Strategy 实体的 updatedAt。
    expect(view.text()).toContain('trading.strategy.updated|10/18/2026');
    view.unmount();
  });

  test('the listing is a real request with loading, retry and empty states', async () => {
    let settle: ((value: unknown) => void) | undefined;
    const pending = {
      readStrategyFiles: () => new Promise((resolve) => { settle = resolve; }),
    } as never;
    const loading = detail({ api: pending });
    await flush(() => {});
    expect(loading.text()).toContain('trading.files.loading');
    await flush(() => { settle?.({ path: 'strategies/main', files: [] }); });
    // 目录真的为空:说空,不画一行空白,也不退回写死的两项。
    expect(loading.text()).toContain('trading.files.empty');
    loading.unmount();

    let reads = 0;
    const failing = {
      async readStrategyFiles() {
        reads += 1;
        if (reads === 1) throw new Error('disk down');
        return { path: 'strategies/main', files: [{ name: 'strategy.md', kind: 'file', size: 12, updatedAt: Date.UTC(2026, 9, 19) }] };
      },
    } as never;
    const view = detail({ api: failing });
    await flush(() => {});
    expect(view.text()).toContain('disk down');
    await flush(() => { (view.query('[data-testid="strategy-files-retry"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    // 重试后错误收起,真实行出现。
    expect(view.text()).not.toContain('disk down');
    expect(view.text()).toContain('strategy.md');
    expect(view.queryAll('.dsh-invest-strategy-file-table tbody tr')).toHaveLength(1);
    view.unmount();
  });
});

describe('StrategyDetail / 工具条', () => {
  test('搜索框说的是「搜索 Executor Session」,不是列表页的搜索策略文案', () => {
    const view = detail();
    const input = view.query('[data-testid="detail-session-search"]') as HTMLInputElement;
    expect(input.getAttribute('placeholder')).toBe('trading.sessions.search');
    expect(input.getAttribute('aria-label')).toBe('trading.sessions.search');
    view.unmount();
  });

  test('刷新/更多只在有入口时画,且每个按钮都真的做事', async () => {
    const absent = detail();
    expect(absent.query('[data-testid="detail-refresh"]')).toBeNull();
    expect(absent.query('[data-testid="detail-more"]')).toBeNull();
    absent.unmount();

    const onRefresh = vi.fn();
    const onManage = vi.fn();
    const view = detail({ onRefresh, onManage });
    expect(view.query('[data-testid="detail-export"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="detail-refresh"]') as HTMLButtonElement).click(); });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await flush(() => { (view.query('[data-testid="detail-more"]') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="detail-manage-workspace"]')).not.toBeNull();
    await flush(() => { (view.query('[data-testid="detail-manage-workspace"]') as HTMLButtonElement).click(); });
    expect(onManage).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('日期范围筛掉范围外的 Executor Session', async () => {
    const fresh = { ...executorSession, id: 'r-new', slug: 'r-new', name: 'Fresh executorSession', createdAt: Date.now() };
    const view = detail({ strategy: { ...strategy, executorSessions: [executorSession, fresh] } as unknown as StrategyView });
    expect(view.queryAll('[data-testid^="detail-session-row-"]')).toHaveLength(2);
    const range = view.query('[data-testid="detail-session-range"]') as HTMLSelectElement;
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(range, '7d');
      range.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(view.queryAll('[data-testid^="detail-session-row-"]')).toHaveLength(1);
    expect(view.query('[data-testid="detail-session-row-r-new"]')).not.toBeNull();
    view.unmount();
  });

  test('列设置真的移除表头与整行格子', async () => {
    const view = detail();
    const cells = (): number => (view.query('.dsh-invest-strategy-table > tbody > tr') as HTMLTableRowElement).children.length;
    expect(cells()).toBe(11);
    await flush(() => { (view.query('[data-testid="detail-columns"]') as HTMLButtonElement).click(); });
    await flush(() => { (view.query('[data-testid="detail-column-pnl"]') as HTMLInputElement).click(); });
    expect(view.query('.dsh-invest-strategy-table thead [data-col="pnl"]')).toBeNull();
    expect(cells()).toBe(10);
    await flush(() => { (view.query('[data-testid="detail-column-pnl"]') as HTMLInputElement).click(); });
    expect(view.query('.dsh-invest-strategy-table thead [data-col="pnl"]')).not.toBeNull();
    expect(cells()).toBe(11);
    view.unmount();
  });

  test('空态 colspan 跟随隐藏的列数,不留下错位的空格', async () => {
    const view = detail({ strategy: { ...strategy, executorSessions: [] } as unknown as StrategyView });
    await flush(() => { (view.query('[data-testid="detail-columns"]') as HTMLButtonElement).click(); });
    await flush(() => { (view.query('[data-testid="detail-column-orders"]') as HTMLInputElement).click(); });
    const empty = view.query('.dsh-invest-strategy-table > tbody > tr > td') as HTMLTableCellElement;
    expect(empty.getAttribute('colspan')).toBe('10');
    view.unmount();
  });
});

describe('StrategyDetail / 导出与菜单焦点', () => {
  test('export downloads the visible executorSessions as CSV', async () => {
    const anchors: HTMLAnchorElement[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function capture(this: HTMLAnchorElement) { anchors.push(this); });
    try {
      const view = detail({ locale: 'en', summaries: { r1: summary } });
      await flush(() => { (view.query('[data-testid="detail-export"]') as HTMLButtonElement).click(); });
      expect(anchors).toHaveLength(1);
      expect(anchors[0]!.download).toBe('executorSessions.csv');
      const csv = decodeURIComponent(anchors[0]!.href);
      // 内容就是屏幕上那一行:名字、状态与列值都来自真实投影。
      expect(csv).toContain('Executor Session 1');
      expect(csv).toContain('trading.session.status.running');
      expect(csv).toContain('$12.00');
      view.unmount();
    } finally {
      click.mockRestore();
    }
  });

  test('Escape closes the columns menu and returns focus to its trigger', async () => {
    const view = detail();
    const trigger = view.query('[data-testid="detail-columns"]') as HTMLButtonElement;
    await flush(() => { trigger.click(); });
    expect(view.query('[data-testid="detail-column-orders"]')).not.toBeNull();
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(view.query('[data-testid="detail-column-orders"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    view.unmount();
  });

  test('Escape closes the more menu and returns focus to its trigger', async () => {
    const view = detail({ onManage: vi.fn() });
    const more = view.query('[data-testid="detail-more"]') as HTMLButtonElement;
    await flush(() => { more.click(); });
    expect(view.query('[data-testid="detail-manage-workspace"]')).not.toBeNull();
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(view.query('[data-testid="detail-manage-workspace"]')).toBeNull();
    expect(document.activeElement).toBe(more);
    view.unmount();
  });
});

describe('StrategyDetail / 文件页签', () => {
  test('同一张卡片的头是 [strategy.md] [signal.pine] 两个页签,路径跟着当前页签', async () => {
    const api = {
      async readStrategyDocument() {
        return { path: 'strategies/main/strategy.md', markdown: '# Main plan\n' };
      },
      async readStrategySignal() {
        return {
          configured: true,
          path: 'strategies/main/signal.pine',
          script: 'plot(close > open ? 1 : -1, title="signal")\n',
          config: { timeframe: '5', plot: 'signal' },
        };
      },
    } as never;
    const view = detail({ api });
    await flush(() => {});

    const tabs = view.queryAll('[role="tab"]').filter((tab) => tab.closest('.dsh-invest-strategy-md-card') !== null);
    expect(tabs.map((tab) => tab.textContent)).toEqual(['strategy.md', 'signal.pine']);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('false');
    expect(view.query('.dsh-invest-strategy-markdown')?.textContent).toContain('# Main plan');
    expect(view.query('.dsh-invest-strategy-md-path')?.textContent).toBe('strategies/main/strategy.md');

    await flush(() => { (view.query('[data-testid="strategy-doc-tab-signal"]') as HTMLButtonElement).click(); });
    expect(view.query('[data-testid="strategy-doc-tab-signal"]')?.getAttribute('aria-selected')).toBe('true');
    expect(view.query('[data-testid="strategy-doc-tab-document"]')?.getAttribute('aria-selected')).toBe('false');
    expect(view.query('.dsh-invest-strategy-markdown')?.textContent).toContain('plot(close > open');
    expect(view.query('.dsh-invest-strategy-md-path')?.textContent).toBe('strategies/main/signal.pine');
    expect(view.text()).toContain('trading.signal.meta|5:signal');
    view.unmount();
  });

  test('还没有 signal.pine 时说清楚,不是读取失败', async () => {
    const api = {
      async readStrategyDocument() {
        return { path: 'strategies/main/strategy.md', markdown: '# plan\n' };
      },
      async readStrategySignal() {
        return { configured: false };
      },
    } as never;
    const view = detail({ api });
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="strategy-doc-tab-signal"]') as HTMLButtonElement).click(); });
    expect(view.text()).toContain('trading.signal.empty');
    expect(view.query('.dsh-invest-strategy-retry')).toBeNull();
    view.unmount();
  });

  test('信号脚本读取失败可重试,且不把 strategy.md 页签也变成错误', async () => {
    let calls = 0;
    const api = {
      async readStrategyDocument() {
        return { path: 'strategies/main/strategy.md', markdown: '# plan\n' };
      },
      async readStrategySignal() {
        calls += 1;
        if (calls === 1) throw new Error('signal down');
        return {
          configured: true,
          path: 'strategies/main/signal.pine',
          script: 'plot(open)\n',
          config: { timeframe: '1', plot: 'signal' },
        };
      },
    } as never;
    const view = detail({ api });
    await flush(() => {});
    expect(view.query('.dsh-invest-strategy-markdown')?.textContent).toContain('# plan');

    await flush(() => { (view.query('[data-testid="strategy-doc-tab-signal"]') as HTMLButtonElement).click(); });
    expect(view.text()).toContain('signal down');
    const retry = view.query('[data-testid="strategy-signal-retry"]') as HTMLButtonElement;
    expect(retry).not.toBeNull();
    await flush(() => { retry.click(); });
    await flush(() => {});
    expect(view.text()).not.toContain('signal down');
    expect(view.query('.dsh-invest-strategy-markdown')?.textContent).toContain('plot(open)');
    view.unmount();
  });

  test('旧 host 没有信号路由时如实说没有接口,不画空脚本', async () => {
    const view = detail();
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="strategy-doc-tab-signal"]') as HTMLButtonElement).click(); });
    expect(view.text()).toContain('trading.signal.unavailable');
    expect(view.query('.dsh-invest-strategy-markdown')).toBeNull();
    view.unmount();
  });

  test('左右箭头在页签间切换,Home/End 到头', async () => {
    const view = detail();
    await flush(() => {});
    const documentTab = view.query('[data-testid="strategy-doc-tab-document"]') as HTMLButtonElement;
    await flush(() => { documentTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(view.query('[data-testid="strategy-doc-tab-signal"]')?.getAttribute('aria-selected')).toBe('true');
    await flush(() => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); });
    expect(view.query('[data-testid="strategy-doc-tab-document"]')?.getAttribute('aria-selected')).toBe('true');
    await flush(() => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); });
    expect(view.query('[data-testid="strategy-doc-tab-signal"]')?.getAttribute('aria-selected')).toBe('true');
    view.unmount();
  });
});

test('Runs 表点击 JSONL 会话时走页面栈入口', async () => {
  const onOpenJsonlExecutorSession = vi.fn();
  const view = detail({ onOpenJsonlExecutorSession });
  await flush(() => { (view.query('[data-testid="detail-session-r1"]') as HTMLButtonElement).click(); });
  expect(onOpenJsonlExecutorSession).toHaveBeenCalledWith('r1', 'Executor Session 1');
  view.unmount();
});

test('Runs 表的已关联会话可直接跳到 agent session', async () => {
  const openSession = vi.fn();
  setUiWorkspace({ openSession });
  try {
    const view = detail();
    await flush(() => { (view.query('[data-testid="detail-session-agent-r1"]') as HTMLButtonElement).click(); });
    expect(openSession).toHaveBeenCalledWith('sess-1');
    view.unmount();
  } finally {
    setUiWorkspace(undefined);
  }
});
