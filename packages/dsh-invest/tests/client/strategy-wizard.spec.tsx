// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ReactElement } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { StrategyWizard } from '../../src/client/components/strategy-wizard.tsx';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import type { ReconcilePolicyInfo, RiskRuleInfo, TradingApi, TradingState } from '../../src/client/trading-api.ts';
import type { TradingAccount } from '../../src/shared/trading/index.ts';
import type { StrategyView } from '../../src/client/trading-workspace.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

/**
 * 创建向导是 portal 弹层:断言面必须跟着它落到 document.body 上,容器里只剩空壳。
 * 这条与回测/编辑器弹窗同源(交易页根开了 container-type,成了 fixed 后代的包含块)。
 */
function mountWizard(element: ReactElement): Mounted {
  return mount(element);
}

/* 失败时 portal 会留在 body 里,下一条用例的 bodyQuery 会读到上一条的节点。 */
afterEach(() => { document.body.innerHTML = ''; });

/** key 原样返回(便于断言步骤/空态);带参数的 key 走真字典,错误句里才有原文。 */
const t = (key: string, params?: Record<string, string | number>): string => {
  if (params === undefined) return key;
  const template = (DICT_ZH as Record<string, string>)[key] ?? '';
  const rendered = template.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : match));
  return `${key}:${rendered}`;
};

function account(id = 'a1', label = 'Paper'): TradingAccount {
  return {
    id, label, executorId: 'paper', mode: 'paper', defaultRiskRuleId: 'full-access',
     createdAt: 1, updatedAt: 1,
  };
}

const DEFAULT_LIMITS = {
  maxOrderNotional: 1000, maxDailyNotional: 10000, maxDailyOrders: 20, maxPositionNotional: 300,
  symbolAllowlist: [], reduceOnlyWhenStale: true, maxDailyLoss: 100, maxDrawdownPct: 10,
  pauseAfterConsecutiveLosses: 3, maxSlippageBps: 50,
};

interface Stub {
  readonly api: TradingApi;
  readonly readState: ReturnType<typeof vi.fn>;
  readonly createStrategy: ReturnType<typeof vi.fn>;
  readonly writeStrategyDocument: ReturnType<typeof vi.fn>;
  readonly deleteStrategy: ReturnType<typeof vi.fn>;
  readonly readStrategyDocument: ReturnType<typeof vi.fn>;
}

/**
 * 造一个可观察的交易客户端。
 * `create` 的返回值可换成 undefined:host 的响应形状不该是向导的唯一依赖。
 */
function stub(options: {
  revision?: number;
  created?: unknown;
  readState?: () => Promise<TradingState>;
  create?: (input: unknown) => Promise<unknown>;
  write?: (id: string, markdown: string) => Promise<{ path: string; markdown: string }>;
  remove?: (id: string, revision: number) => Promise<unknown>;
  withoutWriter?: boolean;
  withoutDelete?: boolean;
  /** 旧 host 没有读正文的接口(模板模式只能明说不可用)。 */
  withoutReader?: boolean;
  /** 读模板正文的动作;默认返回一段可复制的 markdown。 */
  read?: (id: string) => Promise<{ path: string; markdown: string }>;
  templateMarkdown?: string;
  listRiskRules?: () => Promise<readonly RiskRuleInfo[]>;
  listReconcilePolicies?: () => Promise<readonly ReconcilePolicyInfo[]>;
  withoutPolicies?: boolean;
} = {}): Stub {
  const readState = vi.fn(options.readState ?? (async () => ({
    accounts: { items: [], revision: 0 },
    strategies: { items: [], revision: options.revision ?? 4 },
    executorSessions: [],
  }) as unknown as TradingState));
  const createStrategy = vi.fn(options.create ?? (async () => options.created ?? { value: {}, revision: (options.revision ?? 4) + 1 }));
  const writeStrategyDocument = vi.fn(options.write ?? (async (id: string, markdown: string) => ({ path: `strategies/${id}/strategy.md`, markdown })));
  const deleteStrategy = vi.fn(options.remove ?? (async () => ({ revision: (options.revision ?? 4) + 2 })));
  const readStrategyDocument = vi.fn(options.read ?? (async (id: string) => ({ path: `strategies/${id}/strategy.md`, markdown: options.templateMarkdown ?? `## copied from ${id}\n` })));
  const listRiskRules = vi.fn(options.listRiskRules ?? (async () => [
    { id: 'full-access', label: 'Full access', builtin: true },
    { id: 'human-approval', label: 'Human approval', builtin: true },
  ]));
  const api = {
    readState,
    createStrategy,
    ...(options.withoutReader === true ? {} : { readStrategyDocument }),
    ...(options.withoutWriter === true ? {} : { writeStrategyDocument }),
    ...(options.withoutDelete === true ? {} : { deleteStrategy }),
    ...(options.withoutPolicies === true ? {} : { listRiskRules }),
    ...(options.listReconcilePolicies === undefined ? {} : { listReconcilePolicies: vi.fn(options.listReconcilePolicies) }),
  } as unknown as TradingApi;
  return { api, readState, createStrategy, writeStrategyDocument, deleteStrategy, readStrategyDocument };
}

function bodyQuery(selector: string): Element | null {
  return document.body.querySelector(selector);
}

function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

async function type(selector: string, value: string): Promise<void> {
  await flush(() => {
    const element = bodyQuery(selector) as HTMLInputElement | HTMLTextAreaElement;
    setValue(element, value);
  });
}

async function click(selector: string): Promise<void> {
  await flush(() => { (bodyQuery(selector) as HTMLButtonElement).click(); });
}

/** 第 1 步填完来源与身份，再走到风控步骤。 */
async function reachRiskStep(
  api: TradingApi,
  overrides: {
    name?: string; description?: string; tags?: string;
    sources?: readonly string[];
    templates?: readonly StrategyView[];
    mode?: 'prompt' | 'template';
    templateId?: string;
    onClose?: () => void; onCreated?: (id: string) => void;
  } = {},
): Promise<Mounted> {
  const view = mountWizard(
    <StrategyWizard
      t={t}
      api={api}
      sources={overrides.sources ?? []}
      templates={overrides.templates}
      onClose={overrides.onClose ?? vi.fn()}
      onCreated={overrides.onCreated ?? vi.fn()}
    />,
  );
  await flush(() => {});
  if (overrides.mode === 'template') {
    await click('[data-testid="wizard-choice-template"]');
    await click('[data-testid="wizard-template-trigger"]');
    await click(`[data-testid="wizard-template-${overrides.templateId ?? ''}"]`);
  } else {
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'Buy when the 4h close breaks the prior high.');
  }
  await type('[data-testid="wizard-name"]', overrides.name ?? 'My Strategy');
  if (overrides.description !== undefined) await type('[data-testid="wizard-description"]', overrides.description);
  if (overrides.tags !== undefined) await type('[data-testid="wizard-tags"]', overrides.tags);
  await click('[data-testid="wizard-next"]');
  // 第 2 步是数据源(可以空着),再下一步才是风控。
  await click('[data-testid="wizard-next"]');
  return view;
}

describe('StrategyWizard', () => {
  test('portals to body, starts on step 1, focuses the first control, and gates Next on a source choice', async () => {
    const close = vi.fn();
    const view = mountWizard(<StrategyWizard t={t} api={stub().api} sources={[]} onClose={close} onCreated={vi.fn()} />);
    await flush(() => {});

    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    const dialog = bodyQuery('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(bodyQuery('[data-testid="wizard-step-title"]')?.textContent).toBe('trading.wizard.identity.title');
    expect(document.activeElement).toBe(bodyQuery('[data-testid="wizard-choice-template"]'));
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);

    // 第 1 步同时要来源与内容:只选「提示词」还不够。
    await click('[data-testid="wizard-choice-prompt"]');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);
    await type('[data-testid="wizard-prompt"]', 'Buy breakouts.');
    // 名称会跟着提示词给一个建议;用户仍可改名。
    expect((bodyQuery('[data-testid="wizard-name"]') as HTMLInputElement).value).toBe('Buy breakouts');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(false);

    // 已经填了内容:Esc 先问「放弃创建?」,不直接关。
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(close).not.toHaveBeenCalled();
    expect(bodyQuery('[data-testid="wizard-keep"]')).not.toBeNull();
    await flush(() => { (bodyQuery('[data-testid="wizard-keep"]') as HTMLButtonElement).click(); });
    expect(bodyQuery('[data-testid="wizard-keep"]')).toBeNull();
    expect(close).not.toHaveBeenCalled();

    // 再次 Esc → 放弃 → 真正关闭。
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await flush(() => { (bodyQuery('[data-testid="wizard-discard"]') as HTMLButtonElement).click(); });
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('prompt flow previews the slug, writes strategy.md and reports the created id', async () => {
    const created = vi.fn();
    const client = stub();
    const view = mountWizard(<StrategyWizard t={t} api={client.api} sources={[]} onClose={vi.fn()} onCreated={created} />);
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');

    // 第 1 步:提示词为空时不能继续。
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);
    await type('[data-testid="wizard-prompt"]', 'Buy breakouts.');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(false);

    // 名称在同一屏:改名后 slug 与路径立即跟上。
    await type('[data-testid="wizard-name"]', 'My Breakout!');
    expect(bodyQuery('[data-testid="wizard-path"]')?.textContent).toContain('strategies/my-breakout/strategy.md');
    await type('[data-testid="wizard-description"]', 'A simple breakout.');
    await type('[data-testid="wizard-tags"]', 'trend, btc');
    await click('[data-testid="wizard-next"]');

    // 第 2 步只选数据源:没有数据源时明说,仍允许 Next(只有文档的策略也合法),并给一句总结。
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('trading.wizard.noSources');
    expect(bodyQuery('[data-testid="wizard-bindings-summary"]')?.textContent).toContain('trading.wizard.bindings.summaryEmpty');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(false);
    await click('[data-testid="wizard-next"]');

    // 第 3 步:风控模式与硬上限。默认 human-approval。
    expect((bodyQuery('[data-testid="wizard-rule-human-approval"]') as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
    await click('[data-testid="wizard-next"]');

    // 第 4 步:确认摘要之后才能创建。
    expect(bodyQuery('[data-testid="wizard-confirm-path"]')?.textContent).toBe('strategies/my-breakout/strategy.md');
    expect((bodyQuery('[data-testid="wizard-create"]') as HTMLButtonElement).disabled).toBe(false);
    await click('[data-testid="wizard-create"]');
    await flush(() => {});

    // 创建前读一次 revision:props 里没有它,而 host 的 create 要求 baseRevision。
    expect(client.readState).toHaveBeenCalledTimes(1);
    expect(client.createStrategy).toHaveBeenCalledWith(expect.objectContaining({
      id: 'my-breakout', name: 'My Breakout!', slug: 'my-breakout',
      description: 'A simple breakout.', tags: ['trend', 'btc'],
      sourceIds: [], baseRevision: 4,
      riskRuleId: 'human-approval',
      riskRuleConfig: { limits: expect.objectContaining({ maxOrderNotional: 1000, maxDailyNotional: 10000, symbolAllowlist: [] }) },
    }));
    expect(client.writeStrategyDocument).toHaveBeenCalledWith('my-breakout', '# My Breakout!\n\nBuy breakouts.\n');
    expect(created).toHaveBeenCalledWith('my-breakout');
    expect(client.deleteStrategy).not.toHaveBeenCalled();
    view.unmount();
  });

  test('template mode without a template says so instead of drawing an empty picker', async () => {
    const view = mountWizard(<StrategyWizard t={t} api={stub().api} sources={[]} onClose={vi.fn()} onCreated={vi.fn()} />);
    await flush(() => {});
    await click('[data-testid="wizard-choice-template"]');
    // 没有可复制的策略:画一句空态,并说清楚为什么还不能继续。
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('trading.wizard.template.empty');
    expect(bodyQuery('[data-testid="wizard-template-base"]')).toBeNull();
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);
    expect(bodyQuery('[data-testid="wizard-reason"]')?.textContent).toBe('trading.wizard.reason.template');
    view.unmount();
  });

  test('template flow copies an existing strategy config and document', async () => {
    const created = vi.fn();
    const client = stub({ created: {}, templateMarkdown: '# Base Strategy\n\n## Copied thesis\n' });
    const source = {
      id: 'base', slug: 'base', name: 'Base Strategy',
      strategy: {
        id: 'base', slug: 'base', name: 'Base Strategy', createdAt: 1, updatedAt: 1,
        riskRuleId: 'full-access',
        riskRuleConfig: { limits: { ...DEFAULT_LIMITS, maxOrderNotional: 250, maxDailyNotional: 500, symbolAllowlist: [{ venue: 'binance', ticker: 'ETH/USDT' }] } },
      },
      accounts: [account('a1', 'Paper')], executorSessions: [], dataProviderIds: ['binance'],
      status: 'created', lastActivityAt: 1,
    } as unknown as StrategyView;
    const view = mountWizard(
      <StrategyWizard t={t} api={client.api} sources={['binance']} sourceLabels={{ binance: 'Binance Spot' }} templates={[source]} onClose={vi.fn()} onCreated={created} />,
    );
    await flush(() => {});
    await click('[data-testid="wizard-choice-template"]');

    // 选了来源但还没选复制对象,不能继续。
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);
    await click('[data-testid="wizard-template-trigger"]');
    await click('[data-testid="wizard-template-base"]');
    // 选中后身份字段自动填好,目录换成不撞原策略的 copy 目录。
    expect(bodyQuery('[data-testid="wizard-path"]')?.textContent).toContain('strategies/base-copy/strategy.md');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(false);
    await type('[data-testid="wizard-name"]', 'Fade The Move');
    await click('[data-testid="wizard-next"]');

    // 模板复制带上数据源,并且第 2 步的自然语言总结跟着变。账户不在这里:策略不绑账户。
    expect((bodyQuery('[data-testid="wizard-source-binance"]') as HTMLInputElement).checked).toBe(true);
    expect(bodyQuery('[data-testid="wizard-account-a1"]')).toBeNull();
    expect(bodyQuery('[data-testid="wizard-bindings-summary"]')?.textContent).toContain('trading.wizard.bindings.sourcesSummary');
    // 复选框与总结都说设置里的名字,不说 id。
    expect(bodyQuery('[data-testid="wizard-source-binance"]')?.closest('label')?.textContent).toContain('Binance Spot');
    expect(bodyQuery('[data-testid="wizard-bindings-summary"]')?.textContent).toContain('Binance Spot');
    // 勾选是可逆的:去掉再勾回来,总结仍应回到有市场的句子。
    await click('[data-testid="wizard-source-binance"]');
    expect((bodyQuery('[data-testid="wizard-source-binance"]') as HTMLInputElement).checked).toBe(false);
    await click('[data-testid="wizard-source-binance"]');
    expect((bodyQuery('[data-testid="wizard-source-binance"]') as HTMLInputElement).checked).toBe(true);
    await click('[data-testid="wizard-next"]');

    // 风控模式与硬上限也一并复制。
    expect((bodyQuery('[data-testid="wizard-rule-full-access"]') as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
    expect((bodyQuery('[data-testid="wizard-max-order"]') as HTMLInputElement).value).toBe('250');
    expect((bodyQuery('[data-testid="wizard-max-daily"]') as HTMLInputElement).value).toBe('500');
    expect(bodyQuery('[data-testid="wizard-allowlist-items"]')?.textContent).toContain('ETH/USDT');
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});

    expect(client.readStrategyDocument).toHaveBeenCalledWith('base');
    expect(client.createStrategy).toHaveBeenCalledWith(expect.objectContaining({
      id: 'fade-the-move', name: 'Fade The Move', slug: 'fade-the-move',
      sourceIds: ['binance'], baseRevision: 4,
      riskRuleId: 'full-access',
      riskRuleConfig: { limits: expect.objectContaining({ maxOrderNotional: 250, maxDailyNotional: 500, symbolAllowlist: [{ venue: 'binance', ticker: 'ETH/USDT' }] }) },
    }));
    // 模板正文被复制到新策略的 strategy.md,但旧标题不会跟着复制(否则两个 H1)。
    const markdown = client.writeStrategyDocument.mock.calls[0]?.[1] as string;
    expect(markdown).toContain('# Fade The Move');
    expect(markdown).toContain('## Copied thesis');
    expect(markdown).not.toContain('# Base Strategy');
    expect(created).toHaveBeenCalledWith('fade-the-move');
    view.unmount();
  });

  test('rejects a too-short slug before calling the host', async () => {
    const view = mountWizard(<StrategyWizard t={t} api={stub().api} sources={[]} onClose={vi.fn()} onCreated={vi.fn()} />);
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'x');
    await type('[data-testid="wizard-name"]', 'AB');
    expect(bodyQuery('[data-testid="wizard-path"]')?.textContent).toContain('strategies/ab/strategy.md');
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('trading.wizard.slugInvalid');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);
    // 改名后同一个按钮恢复可用。
    await type('[data-testid="wizard-name"]', 'ABC');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
  });

  test('a failed strategy create is shown and nothing is rolled back', async () => {
    const onCreated = vi.fn();
    const client = stub({ create: async () => { throw new Error('strategy down'); } });
    const view = await reachRiskStep(client.api, { onCreated });
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});
    expect(bodyQuery('[role="alert"]')?.textContent).toContain('strategy down');
    expect(onCreated).not.toHaveBeenCalled();
    expect(client.writeStrategyDocument).not.toHaveBeenCalled();
    expect(client.deleteStrategy).not.toHaveBeenCalled();
    // 失败不关闭:用户可以改完再试。
    expect(bodyQuery('[data-testid="strategy-wizard"]')).not.toBeNull();
    view.unmount();
  });

  test('a failed document write rolls the strategy back and keeps the dialog open', async () => {
    const onCreated = vi.fn();
    const client = stub({ created: undefined, write: async () => { throw new Error('write down'); } });
    const view = mountWizard(<StrategyWizard t={t} api={client.api} sources={[]} onClose={vi.fn()} onCreated={onCreated} />);
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'hello');
    await type('[data-testid="wizard-name"]', 'Rollback Me');
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});

    // 没有 revision 的响应按「创建前 revision + 1」删除。
    expect(client.deleteStrategy).toHaveBeenCalledWith('rollback-me', 5);
    expect(bodyQuery('[role="alert"]')?.textContent).toContain('write down');
    expect(bodyQuery('[role="alert"]')?.textContent).toContain('trading.wizard.rolledBack');
    expect(onCreated).not.toHaveBeenCalled();
    expect(bodyQuery('[data-testid="strategy-wizard"]')).not.toBeNull();
    view.unmount();
  });

  test('a failed state read before create is shown without touching the strategy', async () => {
    const client = stub({ readState: async () => { throw new Error('state down'); } });
    const view = await reachRiskStep(client.api);
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});
    expect(client.createStrategy).not.toHaveBeenCalled();
    expect(bodyQuery('[role="alert"]')?.textContent).toContain('state down');
    view.unmount();
  });

  test('an occupied name is reported before create instead of becoming a host 500', async () => {
    const onCreated = vi.fn();
    const client = stub({
      readState: async () => ({
        accounts: { items: [], revision: 0 },
        strategies: { items: [{ id: 'taken', slug: 'taken', name: 'Taken', createdAt: 1, updatedAt: 1 }], revision: 3 },
        executorSessions: [],
      }) as never,
    });
    const view = await reachRiskStep(client.api, { name: 'Taken', onCreated });
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});
    expect(client.createStrategy).not.toHaveBeenCalled();
    expect(bodyQuery('[role="alert"]')?.textContent).toContain('trading.error.slugTaken');
    expect(onCreated).not.toHaveBeenCalled();
    view.unmount();
  });

  test('a failed rollback is reported instead of claiming the strategy was removed', async () => {
    const client = stub({
      write: async () => { throw new Error('write down'); },
      remove: async () => { throw new Error('delete down'); },
    });
    const view = await reachRiskStep(client.api);
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});
    const alert = bodyQuery('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('write down');
    expect(alert).toContain('delete down');
    expect(alert).toContain('trading.wizard.rollbackFailed');
    view.unmount();
  });

  test('an old host without delete or document-write support is called out honestly', async () => {
    const readless = stub({ withoutWriter: true });
    const view = await reachRiskStep(readless.api);
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});
    // 先确认能写再建 Strategy:否则会留下一个没有策略文档的空壳。
    expect(readless.createStrategy).not.toHaveBeenCalled();
    expect(bodyQuery('[role="alert"]')?.textContent).toContain('trading.wizard.noWriter');
    view.unmount();

    const noDelete = stub({ withoutDelete: true, write: async () => { throw new Error('write down'); } });
    const other = await reachRiskStep(noDelete.api);
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});
    expect(noDelete.createStrategy).toHaveBeenCalledTimes(1);
    const alert = bodyQuery('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('write down');
    expect(alert).toContain('trading.wizard.rollbackUnavailable');
    other.unmount();
  });

  test('risk limits gate the confirm step, and cancel closes', async () => {
    const close = vi.fn();
    const client = stub();
    const view = await reachRiskStep(client.api, { onClose: close });
    // 第 3 步:上限非法时不能进入确认。
    await type('[data-testid="wizard-max-order"]', '0');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);
    await type('[data-testid="wizard-max-order"]', '500');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(false);
    // 持仓低于单笔是自相矛盾的配置：现金账户一手就是一笔整额。
    await type('[data-testid="wizard-max-position"]', '100');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);
    await type('[data-testid="wizard-max-position"]', '5000');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(false);
    await click('[data-testid="wizard-next"]');
    expect((bodyQuery('[data-testid="wizard-create"]') as HTMLButtonElement).disabled).toBe(false);
    // 有输入时关闭先确认放弃,确认之后才真的关。
    await flush(() => { (bodyQuery('[data-testid="wizard-close"]') as HTMLButtonElement).click(); });
    expect(close).not.toHaveBeenCalled();
    await flush(() => { (bodyQuery('[data-testid="wizard-discard"]') as HTMLButtonElement).click(); });
    expect(close).toHaveBeenCalled();
    expect(client.createStrategy).not.toHaveBeenCalled();
    view.unmount();
  });

  test('shows the target path while writing the prompt and explains why Next is blocked', async () => {
    const view = mountWizard(<StrategyWizard t={t} api={stub().api} sources={[]} onClose={vi.fn()} onCreated={vi.fn()} />);
    await flush(() => {});
    // footer 的说明跟着当前这一步缺什么走,不让用户去猜按钮为什么是灰的。
    expect(bodyQuery('[data-testid="wizard-reason"]')?.textContent).toBe('trading.wizard.reason.source');
    await click('[data-testid="wizard-choice-prompt"]');
    expect(bodyQuery('[data-testid="wizard-reason"]')?.textContent).toBe('trading.wizard.reason.content');
    // 名称还没填,先按提示词给一条预览路径;填了提示词后名称自动跟着来。
    expect(bodyQuery('[data-testid="wizard-path"]')?.textContent)
      .toBe('trading.wizard.prompt.path:将保存为 strategies/untitled-strategy/strategy.md');
    await type('[data-testid="wizard-prompt"]', 'Buy the breakout');
    expect(bodyQuery('[data-testid="wizard-path"]')?.textContent)
      .toBe('trading.wizard.prompt.path:将保存为 strategies/buy-the-breakout/strategy.md');
    expect(bodyQuery('[data-testid="wizard-reason"]')).toBeNull();
    view.unmount();
  });

  test('a backdrop click closes an empty wizard but not one with input', async () => {
    const close = vi.fn();
    const view = mountWizard(<StrategyWizard t={t} api={stub().api} sources={[]} onClose={close} onCreated={vi.fn()} />);
    await flush(() => {});

    // 点卡片本身不关。
    await flush(() => { (bodyQuery('.dsh-invest-wizard-card') as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(close).not.toHaveBeenCalled();

    // 没填内容:点遮罩直接关。
    await flush(() => { (bodyQuery('[data-testid="stub-modal-mask"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();

    // 填了内容:遮罩先收起「放弃创建?」,不连着把向导关掉。
    const typed = mountWizard(<StrategyWizard t={t} api={stub().api} sources={[]} onClose={close} onCreated={vi.fn()} />);
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'Buy breakouts.');
    await flush(() => { (bodyQuery('[data-testid="wizard-close"]') as HTMLButtonElement).click(); });
    expect(bodyQuery('[data-testid="wizard-keep"]')).not.toBeNull();
    await flush(() => { (bodyQuery('[data-testid="stub-modal-mask"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(close).toHaveBeenCalledTimes(1);
    expect(bodyQuery('[data-testid="wizard-keep"]')).toBeNull();
    typed.unmount();
  });

  test('step 2 opens settings for adding a data source', async () => {
    const openSettings = vi.fn();
    const view = mountWizard(
      <StrategyWizard t={t} api={stub().api} sources={[]} onOpenSettings={openSettings} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'Buy breakouts.');
    await type('[data-testid="wizard-name"]', 'Settings Shortcut');
    await click('[data-testid="wizard-next"]');

    // 第 2 步只剩数据源入口(账户不是策略的成员);它指向设置的「数据源」页签。
    expect(bodyQuery('[data-testid="wizard-add-account"]')).toBeNull();
    await flush(() => { (bodyQuery('[data-testid="wizard-add-source"]') as HTMLButtonElement).click(); });
    expect(openSettings).toHaveBeenLastCalledWith('providers');
    view.unmount();
  });

  test('drops selections that disappear while the settings dialog is open', async () => {
    const first = mountWizard(
      <StrategyWizard t={t} api={stub().api} sources={['binance']} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'Buy breakouts.');
    await type('[data-testid="wizard-name"]', 'Prune Me');
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-source-binance"]');
    expect(bodyQuery('[data-testid="wizard-bindings-summary"]')?.textContent).toContain('trading.wizard.bindings.sourcesSummary');

    // 设置里把它们删掉:props 变空之后,选择里不能还留着幽灵 id。
    first.rerender(
      <StrategyWizard t={t} api={stub().api} sources={[]} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    await flush(() => {});
    expect(bodyQuery('[data-testid="wizard-bindings-summary"]')?.textContent).toContain('trading.wizard.bindings.summaryEmpty');
    first.unmount();
  });

  test('a template whose document cannot be read is reported before anything is created', async () => {
    const source = {
      id: 'base', slug: 'base', name: 'Base Strategy',
      strategy: { id: 'base', slug: 'base', name: 'Base Strategy', createdAt: 1, updatedAt: 1 },
      accounts: [account('a1', 'Paper')], executorSessions: [], dataProviderIds: ['binance'],
      status: 'created', lastActivityAt: 1,
    } as unknown as StrategyView;

    /** 走完 1–4 步并点创建;失败说明必须停在滚动区外的 alert 里。 */
    const attempt = async (client: Stub, expected: string): Promise<void> => {
      const view = mountWizard(
        <StrategyWizard t={t} api={client.api} sources={['binance']} templates={[source]} onClose={vi.fn()} onCreated={vi.fn()} />,
      );
      await flush(() => {});
      await click('[data-testid="wizard-choice-template"]');
      await click('[data-testid="wizard-template-trigger"]');
      await click('[data-testid="wizard-template-base"]');
      await type('[data-testid="wizard-name"]', 'Copy Me');
      await click('[data-testid="wizard-next"]');
      await click('[data-testid="wizard-next"]');
      await click('[data-testid="wizard-next"]');
      await click('[data-testid="wizard-create"]');
      await flush(() => {});
      expect(client.createStrategy).not.toHaveBeenCalled();
      expect(bodyQuery('[role="alert"]')?.textContent).toContain(expected);
      view.unmount();
    };

    // 旧 host 没有读正文的接口:明说不可用,而不是建一个没有正文的空壳。
    await attempt(stub({ created: {}, withoutReader: true }), 'trading.files.unavailable');
    // 读失败:错误原样给出。
    await attempt(stub({ created: {}, read: async () => { throw new Error('doc down'); } }), 'doc down');
  });

  test('switching to a prompt drops the configuration copied from a template', async () => {
    const source = {
      id: 'base', slug: 'base', name: 'Base Strategy',
      strategy: {
        id: 'base', slug: 'base', name: 'Base Strategy', createdAt: 1, updatedAt: 1,
        riskRuleId: 'full-access',
        riskRuleConfig: { limits: { ...DEFAULT_LIMITS, maxOrderNotional: 250, maxDailyNotional: 500, symbolAllowlist: [{ venue: 'binance', ticker: 'ETH/USDT' }] } },
      },
      accounts: [account('a1', 'Paper')], executorSessions: [], dataProviderIds: ['binance'],
      status: 'created', lastActivityAt: 1,
    } as unknown as StrategyView;
    const view = mountWizard(
      <StrategyWizard t={t} api={stub({ created: {} }).api} sources={['binance']} templates={[source]} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    await flush(() => {});

    await click('[data-testid="wizard-choice-template"]');
    await click('[data-testid="wizard-template-trigger"]');
    await click('[data-testid="wizard-template-base"]');
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'Use my own prompt.');
    // 提示词正文不因切换来源丢掉:切到模板再切回来仍在。
    await click('[data-testid="wizard-choice-template"]');
    await click('[data-testid="wizard-choice-prompt"]');
    expect((bodyQuery('[data-testid="wizard-prompt"]') as HTMLTextAreaElement).value).toBe('Use my own prompt.');
    // 模板带来的身份字段在切换时被清掉;名称按提示词重新建议。
    expect((bodyQuery('[data-testid="wizard-name"]') as HTMLInputElement).value).toBe('Use my own prompt');
    await type('[data-testid="wizard-name"]', 'Own Prompt');
    await click('[data-testid="wizard-next"]');

    // 模板带来的数据源不应留在提示词流程里(用户没选过它)。
    expect((bodyQuery('[data-testid="wizard-source-binance"]') as HTMLInputElement).checked).toBe(false);
    expect(bodyQuery('[data-testid="wizard-account-a1"]')).toBeNull();
    await click('[data-testid="wizard-next"]');

    // 风控也回到默认,而不是上一个模板的 autonomous / 250 / ETH-USDT。
    expect((bodyQuery('[data-testid="wizard-rule-human-approval"]') as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
    expect((bodyQuery('[data-testid="wizard-max-order"]') as HTMLInputElement).value).toBe('1000');
    expect(bodyQuery('[data-testid="wizard-allowlist-items"]')).toBeNull();
    view.unmount();
  });

  test('keeps working when the host has no rule endpoint', async () => {
    const stubApi = stub({ withoutPolicies: true });
    await reachRiskStep(stubApi.api);
    expect(bodyQuery('[data-testid="wizard-rules-empty"]')).not.toBeNull();
    await click('[data-testid="wizard-next"]');
    await click('[data-testid="wizard-create"]');
    await flush(() => {});
    expect(stubApi.createStrategy.mock.calls[0]?.[0]).toMatchObject({ riskRuleId: 'human-approval' });
  });

  test('shows a retry when the rule list cannot be read', async () => {
    let calls = 0;
    const stubApi = stub({ listRiskRules: async () => {
      calls += 1;
      if (calls === 1) throw new Error('boom');
      return [{ id: 'full-access', builtin: true }, { id: 'human-approval', builtin: true }];
    } });
    await reachRiskStep(stubApi.api);
    expect(bodyQuery('[data-testid="wizard-rules-error"]')?.textContent).toContain('boom');
    await click('[data-testid="wizard-rules-retry"]');
    await flush(() => {});
    expect(bodyQuery('[data-testid="wizard-rule-full-access"]')).not.toBeNull();
  });

  test('shows loading and an empty state when no rules are registered', async () => {
    let release: (items: readonly RiskRuleInfo[]) => void = () => {};
    const pending = stub({ listRiskRules: () => new Promise((done) => { release = done; }) });
    await reachRiskStep(pending.api);
    expect(bodyQuery('[data-testid="wizard-rules-loading"]')).not.toBeNull();
    await flush(() => { release([]); });
    expect(bodyQuery('[data-testid="wizard-rules-empty"]')).not.toBeNull();
  });

  test('warns when full access is selected', async () => {
    await reachRiskStep(stub().api);
    await click('[data-testid="wizard-rule-full-access"]');
    expect(bodyQuery('.dsh-invest-wizard-danger')?.textContent).toContain('trading.wizard.risk.autonomousWarning');
  });

  test('falls back to the plugin id when the registry has no label', async () => {
    const template = {
      id: 'tpl3', name: 'Template', slug: 'template', dataProviderIds: [], executorSessions: [],
      strategy: { id: 'tpl3', slug: 'template', name: 'Template', riskRuleId: 'plugin:bare', createdAt: 1, updatedAt: 1 },
    } as unknown as StrategyView;
    await reachRiskStep(stub({ listRiskRules: async () => [{ id: 'plugin:bare' }] }).api, {
      templates: [template], mode: 'template', templateId: 'tpl3',
    });
    expect(bodyQuery('[data-testid="wizard-rule-plugin:bare"]')?.textContent).toContain('plugin:bare');
  });

  test('shows a plugin rule label from the registry', async () => {
    const template = {
      id: 'tpl2', name: 'Template', slug: 'template', dataProviderIds: [], executorSessions: [],
      strategy: { id: 'tpl2', slug: 'template', name: 'Template', riskRuleId: 'plugin:auto', createdAt: 1, updatedAt: 1 },
    } as unknown as StrategyView;
    await reachRiskStep(stub({ listRiskRules: async () => [{ id: 'plugin:auto', label: '自动审查' }] }).api, {
      templates: [template], mode: 'template', templateId: 'tpl2',
    });
    expect(bodyQuery('[data-testid="wizard-rule-plugin:auto"]')?.textContent).toContain('自动审查');
  });

  test('falls back to human approval when a template rule is gone', async () => {
    const template = {
      id: 'tpl1', name: 'Template', slug: 'template', dataProviderIds: [], executorSessions: [],
      strategy: { id: 'tpl1', slug: 'template', name: 'Template', riskRuleId: 'gone:test', createdAt: 1, updatedAt: 1 },
    } as unknown as StrategyView;
    await reachRiskStep(stub({ listRiskRules: async () => [{ id: 'human-approval', builtin: true }] }).api, {
      templates: [template], mode: 'template', templateId: 'tpl1',
    });
    expect(bodyQuery('[data-testid="wizard-rules-dropped"]')?.textContent).toContain('gone:test');
    expect(bodyQuery('[data-testid="wizard-rule-human-approval"]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('template picker pages in on scroll, searches, and fills identity from the pick', async () => {
    const templates = Array.from({ length: 30 }, (_, index) => {
      const id = `tpl-${index + 1}`;
      return {
        id,
        slug: id,
        name: `Template ${index + 1}`,
        strategy: {
          id, slug: id, name: `Template ${index + 1}`, createdAt: 1, updatedAt: 1,
          ...(index === 29 ? { description: 'Copied description', tags: ['copied', 'tag'] } : {}),
        },
        accounts: [], executorSessions: [], dataProviderIds: [], status: 'created', lastActivityAt: 1,
      } as unknown as StrategyView;
    });
    const view = mountWizard(
      <StrategyWizard t={t} api={stub().api} sources={[]} templates={templates} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    await flush(() => {});
    await click('[data-testid="wizard-choice-template"]');
    await click('[data-testid="wizard-template-trigger"]');

    // 第一页 12 条;滚到接近底部时自动补一页。
    expect(document.body.querySelectorAll('[data-testid^="wizard-template-tpl-"]').length).toBe(12);
    await flush(() => {
      const list = bodyQuery('[data-testid="wizard-template-list"]') as HTMLElement;
      Object.defineProperty(list, 'scrollTop', { configurable: true, value: 600 });
      Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 });
      Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 800 });
      list.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(document.body.querySelectorAll('[data-testid^="wizard-template-tpl-"]').length).toBe(24);

    // 搜索收窄到唯一一条。
    await type('[data-testid="wizard-template-search"]', 'Template 30');
    expect(document.body.querySelectorAll('[data-testid^="wizard-template-tpl-"]').length).toBe(1);

    // 选中后名称/描述/标签/路径一起变;目录用 copy 后缀避免撞原策略。
    await click('[data-testid="wizard-template-tpl-30"]');
    expect((bodyQuery('[data-testid="wizard-name"]') as HTMLInputElement).value)
      .toBe('Template 30 trading.wizard.template.copySuffix');
    expect((bodyQuery('[data-testid="wizard-description"]') as HTMLTextAreaElement).value).toBe('Copied description');
    expect((bodyQuery('[data-testid="wizard-tags"]') as HTMLInputElement).value).toBe('copied, tag');
    expect(bodyQuery('[data-testid="wizard-path"]')?.textContent).toContain('strategies/tpl-30-copy/strategy.md');
    view.unmount();
  });

  test('collapses a large public-feed group by default and expands it on demand', async () => {
    const sources = Array.from({ length: 25 }, (_, index) => `pub-${index}`);
    const sourceMeta = Object.fromEntries(sources.map((id) => [id, { kind: 'public' as const, market: 'spot' }]));
    const view = mountWizard(
      <StrategyWizard t={t} api={stub().api} sources={sources} sourceMeta={sourceMeta} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'Buy breakouts.');
    await click('[data-testid="wizard-next"]');

    // 大组默认折叠:标题与条数可见,行不画。
    expect(bodyQuery('[data-testid="wizard-source-group-title-public"]')?.textContent).toContain('trading.wizard.sources.public');
    expect(document.body.querySelectorAll('[data-testid^="wizard-source-row-pub-"]').length).toBe(0);
    // 超过 20 条的组不画「全选」,避免一次勾中一整屏。
    expect(bodyQuery('[data-testid="wizard-source-group-toggle-public"]')).toBeNull();

    await click('[data-testid="wizard-source-group-title-public"]');
    expect(document.body.querySelectorAll('[data-testid^="wizard-source-row-pub-"]').length).toBe(25);
    expect(bodyQuery('[data-testid="wizard-source-group-toggle-public"]')).toBeNull();
    view.unmount();
  });

  test('marks an occupied slug red before the host is called', async () => {
    const taken = {
      id: 'taken', slug: 'taken', name: 'Taken',
      strategy: { id: 'taken', slug: 'taken', name: 'Taken', createdAt: 1, updatedAt: 1 },
      accounts: [], executorSessions: [], dataProviderIds: [], status: 'created', lastActivityAt: 1,
    } as unknown as StrategyView;
    const view = mountWizard(
      <StrategyWizard t={t} api={stub().api} sources={[]} templates={[taken]} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'Buy breakouts.');
    await type('[data-testid="wizard-name"]', 'Taken');
    expect(bodyQuery('[data-testid="wizard-path"]')?.getAttribute('data-state')).toBe('taken');
    expect(bodyQuery('[data-testid="wizard-slug-taken"]')?.textContent).toContain('taken');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(true);
    await type('[data-testid="wizard-name"]', 'Taken Two');
    expect((bodyQuery('[data-testid="wizard-next"]') as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
  });

  test('groups, filters and searches sources, and allows live plus testnet together', async () => {
    const sources = ['binance-live', 'binance-testnet', 'okx-spot', 'tencent'];
    const sourceLabels = {
      'binance-live': 'Binance Spot',
      'binance-testnet': 'Binance Spot',
      'okx-spot': 'OKX Spot',
      tencent: 'Tencent Finance',
    };
    const sourceMeta = {
      'binance-live': { kind: 'exchange' as const, exchangeId: 'binance', exchangeLabel: 'Binance', market: 'spot', mode: 'live' as const },
      'binance-testnet': { kind: 'exchange' as const, exchangeId: 'binance', exchangeLabel: 'Binance', market: 'spot', mode: 'testnet' as const },
      'okx-spot': { kind: 'exchange' as const, exchangeId: 'okx', exchangeLabel: 'OKX', market: 'spot', mode: 'live' as const },
      tencent: { kind: 'public' as const, market: 'stock' },
    };
    const view = mountWizard(
      <StrategyWizard
        t={t}
        api={stub().api}
        sources={sources}
        sourceLabels={sourceLabels}
        sourceMeta={sourceMeta}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    );
    await flush(() => {});
    await click('[data-testid="wizard-choice-prompt"]');
    await type('[data-testid="wizard-prompt"]', 'Buy breakouts.');
    await click('[data-testid="wizard-next"]');

    // 默认按交易所分组:两条同名 Binance Spot 被市场/模式徽标区分开。
    expect(document.body.querySelectorAll('[data-testid^="wizard-source-row-"]').length).toBe(4);
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('Binance');
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('OKX');
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('Tencent Finance');
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('trading.wizard.sources.public');

    // 分组维度可切换:市场。
    await click('[data-testid="wizard-source-group"] button');
    const marketGroup = [...document.querySelectorAll('[role="menuitem"]')]
      .find((item) => item.textContent === 'trading.wizard.sources.group.market');
    await flush(() => { (marketGroup as HTMLButtonElement).click(); });
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('trading.market.spot');
    expect(bodyQuery('.dsh-invest-wizard-body')?.textContent).toContain('trading.market.stock');

    // 模式过滤是多选:测试网 + 实盘一起选,列表里就同时有这两类。
    await click('[data-testid="wizard-source-filter-mode"] button');
    const testnet = [...document.querySelectorAll('[role="menuitem"]')]
      .find((item) => item.textContent?.startsWith('trading.mode.testnet'));
    await flush(() => { (testnet as HTMLButtonElement).click(); });
    expect(document.body.querySelectorAll('[data-testid^="wizard-source-row-"]').length).toBe(1);
    // 宿主 Menu 在多选菜单里由拥有者决定是否保持打开;替身点一次就关,所以重新打开。
    await click('[data-testid="wizard-source-filter-mode"] button');
    const live = [...document.querySelectorAll('[role="menuitem"]')]
      .find((item) => item.textContent?.startsWith('trading.mode.live'));
    await flush(() => { (live as HTMLButtonElement).click(); });
    expect(document.body.querySelectorAll('[data-testid^="wizard-source-row-"]').length).toBe(3);

    // 同时选实盘与测试网:允许,并给一句「每个执行会话仍只落在一个账户上」的提示。
    await click('[data-testid="wizard-source-binance-live"]');
    await click('[data-testid="wizard-source-binance-testnet"]');
    expect(bodyQuery('[data-testid="wizard-sources-mixed-modes"]')).not.toBeNull();

    // 清除筛选后 4 条都回来;搜索再收窄。
    await click('[data-testid="wizard-source-clear-filters"]');
    expect(document.body.querySelectorAll('[data-testid^="wizard-source-row-"]').length).toBe(4);
    await type('[data-testid="wizard-source-search"]', 'okx');
    expect(document.body.querySelectorAll('[data-testid^="wizard-source-row-"]').length).toBe(1);
    view.unmount();
  });
});

test('selects a reconcile policy and passes the auto-review target', async () => {
  const client = stub({
    listReconcilePolicies: async () => [
      { id: 'record', label: 'Record only', builtin: true },
      { id: 'auto-review', label: 'Auto review', builtin: true },
      { id: 'halt', label: 'Pause and wait', builtin: true },
    ],
  });
  await reachRiskStep(client.api);
  expect(bodyQuery('[data-testid="wizard-reconcile-record"]')?.getAttribute('aria-checked')).toBe('true');
  await click('[data-testid="wizard-reconcile-auto-review"]');
  expect(bodyQuery('[data-testid="wizard-reconcile-auto-review"]')?.getAttribute('aria-checked')).toBe('true');
  // 只有 auto-review 才出现「交给谁」。
  expect(bodyQuery('[data-testid="wizard-reconcile-target"]')).not.toBeNull();
  await flush(() => {
    const select = bodyQuery('[data-testid="wizard-reconcile-target"]') as HTMLSelectElement;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'new');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('[data-testid="wizard-next"]');
  await click('[data-testid="wizard-create"]');
  await flush(() => {});
  expect(client.createStrategy).toHaveBeenCalledWith(expect.objectContaining({
    reconcilePolicyId: 'auto-review',
    reconcilePolicyConfig: { target: 'new' },
  }));
});
