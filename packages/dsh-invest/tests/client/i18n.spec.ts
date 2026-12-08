// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 字典本身能守住的与守不住的两件事。
 *
 * key 集合的奇偶性是**编译期**不变量(`DICT_EN` 声明为 `satisfies Record<DictKey, string>`),
 * 所以这里不重复测它。类型看不见的是:值非空、占位符一致、以及本地回退翻译
 * 与 harness 的 translate 给出同样的结果 —— 后者决定「装没装 locale 插件」会不会
 * 改变文案的渲染。
 * @module tests/client/i18n
 */

import { createElement } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TradingWorkspacePage } from '../../src/client/components/trading-workspace-page.tsx';
import { ALL_DICT_ZH, DICT_EN, DICT_ZH, fallbackTranslate, interpolate, pluralKey } from '../../src/client/i18n.ts';
import { DICT_EN as ACTION_EN, DICT_ZH as ACTION_ZH } from 'dsh-invest-executor-action-ui';
import { DICT_EN as SESSION_UI_EN, DICT_ZH as SESSION_UI_ZH } from 'dsh-invest-executor-session-ui';
import { DICT_EN as TICKET_EN, DICT_ZH as TICKET_ZH } from 'dsh-invest-executor-ticket';
import type { TradingApi } from '../../src/client/trading-api.ts';
import { flush, mount } from './helpers/kit.ts';
import { TestLocale } from './helpers/harness.ts';
import { createPages } from '../../src/client/invest/pages.ts';
import { EXECUTOR_SESSION_PAGE } from '../../src/client/pages/executor-session-page.tsx';

afterEach(() => { vi.unstubAllGlobals(); });

/** 抽出一段模板里的占位符名。 */
function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((one) => one[1]!).sort();
}

/** 用真字典翻译;缺 key 时保留 key 本身,和回退路径同一套语义。 */
function translate(dict: Record<string, string>) {
  return (key: string, params?: Record<string, string | number>): string => interpolate(dict[key] ?? key, params);
}

/**
 * 一个能走完「列表 → 详情 → Executor Session」的假客户端。
 *
 * 只喂真字典渲染需要的最小数据:文字里出现原始 key 才是这条用例的判据,
 * 数字与业务正确性由各自的组件用例负责。
 */
function tradingApi(): TradingApi {
  const executorSession = {
    id: 'r1', slug: 'r1', name: 'Executor Session 1', strategyId: 'main',
    execution: { kind: 'backtest', initialCash: 1000 },
    sessionId: '', status: 'running', riskRuleId: 'full-access',  createdAt: 2,
    startedAt: Date.UTC(2026, 9, 19, 8, 2),
  };
  return {
    async readState() {
      return {
        accounts: { revision: 1, items: [{ id: 'a1', label: 'Paper', executorId: 'paper', mode: 'paper', limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] }, defaultRiskRuleId: 'full-access',  createdAt: 1, updatedAt: 1 }] },
        strategies: { revision: 1, items: [{ id: 'main', slug: 'main', name: 'Main', createdAt: 1, updatedAt: Date.UTC(2026, 9, 19) }] },
        sessionSummaries: [{
          executorSessionId: 'r1', strategyId: 'main', status: 'running', title: 'Executor Session 1',
          mode: 'backtest', riskRuleId: 'full-access', createdAt: 2, startedAt: Date.UTC(2026, 9, 19, 8, 2),
        }],
      } as never;
    },
    async readExecutorSessionSummaries() {
      return { r1: { executorSessionId: 'r1', pnl: 12, pnlPct: 1.2, orders: 1, trades: 1, fees: 0.1, durationMs: 723_000 } };
    },
    async accountPositions() { return []; },
    async accountSummary() { return { cash: 1000, positionsValue: 0, equity: 1000, pnl: 0, dayPnl: 0 }; },
    async readExecutorSessionReport() { return { metrics: { trades: 1 } }; },
    async readExecutorSessionJournal() { return { records: [{ type: 'decision', signal: { digest: 'signal one' } }], lastSeq: 1, badTail: false }; },
    async listTriggers() { return []; },
    async listTriggerStates() { return []; },
    async openOrders() { return []; },
  } as unknown as TradingApi;
}

/** 正文里任何原始 key 都长成 `trading.xxx`;字面文本里不该出现它。 */
const RAW_KEY = /\btrading\.[a-z]/;


describe('字典', () => {
  test('两个语言的值都是非空字符串', () => {
    for (const dict of [DICT_ZH, DICT_EN]) {
      for (const [key, value] of Object.entries(dict)) {
        expect(typeof value, key).toBe('string');
        expect(value.trim().length, key).toBeGreaterThan(0);
      }
    }
  });

  test('两个语言的 key 集合一致(编译期已保证,这里留一条运行时兜底)', () => {
    expect(Object.keys(DICT_EN).sort()).toEqual(Object.keys(DICT_ZH).sort());
  });

  test('每条文案的插值占位符在两种语言之间一致', () => {
    // 不一致的表现是「英文文案里少了一个数字」,而类型看不出来。
    for (const key of Object.keys(DICT_ZH) as Array<keyof typeof DICT_ZH>) {
      expect(placeholders(DICT_ZH[key]), key).toEqual(placeholders(DICT_EN[key]));
    }
  });

  test('带占位符的 key 确实存在(避免测试变成空转)', () => {
    const withPlaceholders = Object.entries(DICT_ZH).filter(([, value]) => placeholders(value).length > 0);
    expect(withPlaceholders.length).toBeGreaterThan(0);
  });
});

describe('interpolate', () => {
  test('替换已知占位符', () => {
    expect(interpolate('v{v} · 静态数据', { v: '0.1.0' })).toBe('v0.1.0 · 静态数据');
  });

  test('同一个占位符出现多次时全部替换', () => {
    expect(interpolate('{a}-{a}', { a: 'x' })).toBe('x-x');
  });

  test('未知占位符原样保留(便于一眼看出漏传)', () => {
    expect(interpolate('v{v} · {missing}', { v: '0.1.0' })).toBe('v0.1.0 · {missing}');
  });

  test('没有参数时原样返回', () => {
    expect(interpolate('无占位符')).toBe('无占位符');
    expect(interpolate('有 {v} 但没传')).toBe('有 {v} 但没传');
  });

  test('数字参数被转成字符串', () => {
    expect(interpolate('{n} 项', { n: 3 })).toBe('3 项');
  });

  test('不匹配原型链上的属性(hostile key 不会读出 Object.prototype)', () => {
    expect(interpolate('{toString}', {})).toBe('{toString}');
  });
});

describe('fallbackTranslate', () => {
  test('取默认语言(英文)的值', () => {
    expect(fallbackTranslate('tab.invest')).toBe(DICT_EN['tab.invest']);
  });

  test('保留插值', () => {
    expect(fallbackTranslate('page.chip', { v: '9.9.9' })).toBe('v9.9.9 · static data');
  });

  test('未知 key 返回 key 本身(不返回空串)', () => {
    expect(fallbackTranslate('nope.missing')).toBe('nope.missing');
  });
});

describe('本地回退与 harness 的 translate 给出同样的结果', () => {
  test('注册了字典且活动语言是英文时,两条路径一致', () => {
    const locale = new TestLocale();
    locale.register('dsh-invest', { zh: DICT_ZH, en: DICT_EN });
    const t = locale.bind('dsh-invest');
    for (const key of Object.keys(DICT_EN)) {
      expect(t(key), key).toBe(fallbackTranslate(key));
    }
  });

  test('同一条带占位符的文案也一致', () => {
    const locale = new TestLocale();
    locale.register('dsh-invest', { zh: DICT_ZH, en: DICT_EN });
    const t = locale.bind('dsh-invest');
    expect(t('page.chip', { v: '1.2.3' })).toBe(fallbackTranslate('page.chip', { v: '1.2.3' }));
  });
});

describe('交易页用真字典渲染', () => {
  test('DICT_EN:列表、详情与 Executor Session 页正文都不出现原始 key', async () => {
    /*
     * 详情页的 Runs 表只认 session.jsonl：把这条会话投影回去，才能走到
     * Executor Session 页（否则点击目标根本不存在）。
     */
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [{ executorSessionId: 'r1', status: 'running', createdAt: 2, strategyId: 'main', title: 'Executor Session 1' }],
    } as unknown as Response)));
    const pages = createPages();
    pages.register({ kind: EXECUTOR_SESSION_PAGE, component: () => null });
    const view = mount(createElement(TradingWorkspacePage, { t: translate(DICT_EN), api: tradingApi(), locale: 'en', pages }));
    await flush(() => {});
    expect(view.query('[data-testid="strategy-row-main"]')).not.toBeNull();
    expect(view.text()).not.toMatch(RAW_KEY);
    // 真字典确实被用了:表头是英文文案而不是 key。
    expect(view.text()).toContain(DICT_EN['trading.strategies.risk']);

    await flush(() => { (view.query('[data-testid="strategy-open-main"]') as HTMLButtonElement).click(); });
    expect(view.text()).not.toMatch(RAW_KEY);
    expect(view.text()).toContain(DICT_EN['trading.sessions.duration']);

    /*
     * 编辑器也走真字典:它曾经整片引用不存在的 `trading.strategy.editTitle` 之类,
     * 而组件测试的替身 t 回显 key,把漏译藏了起来。这里连标题与动作一起断言。
     */
    await flush(() => { (view.query('[data-testid="trading-edit-strategy"]') as HTMLButtonElement).click(); });
    expect(document.body.textContent).toContain(DICT_EN['trading.strategy.editTitle']);
    expect(document.body.textContent).toContain(DICT_EN['trading.strategy.save']);
    expect(document.body.textContent).not.toMatch(RAW_KEY);
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(document.body.querySelector('.dsh-invest-editor-card')).toBeNull();

    await flush(() => { (view.query('[data-testid="detail-session-r1"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    /*
     * 执行会话是宿主页面栈上的整页(D-18),不再由本页内联渲染:这里只断言它真的
     * 压了一层、带对了 id。页面正文的英文覆盖在 executor-session-page-view 的用例里。
     */
    const pushed = pages.stack().at(-1);
    expect(pushed?.kind).toBe(EXECUTOR_SESSION_PAGE);
    expect((pushed?.params as { executorSessionId?: string } | undefined)?.executorSessionId).toBe('r1');
    expect(view.text()).not.toMatch(RAW_KEY);
    view.unmount();
  });

  test('DICT_ZH:列表页正文不出现原始 key', async () => {
    const view = mount(createElement(TradingWorkspacePage, { t: translate(DICT_ZH), api: tradingApi(), locale: 'zh' }));
    await flush(() => {});
    expect(view.text()).not.toMatch(RAW_KEY);
    // 卡片标题就是「策略」,不是「全部策略」;列表页头部还有同名的面包屑,
    // 所以只看标题节点,避免被面包屑蒙混过关。
    expect(view.query('.dsh-invest-strategy-list-title')?.textContent).toBe(DICT_ZH['trading.strategies.title']);
    expect(view.text()).toContain(DICT_ZH['trading.strategies.risk']);
    view.unmount();
  });
});

describe('交易页字典的 key 契约', () => {
  test('Task 12 的 key 两份字典都有', () => {
    const required = [
      'trading.breadcrumb',
      'trading.sessions.count.one',
      'trading.sessions.count.other',
      'trading.strategy.sessionCount.one',
      'trading.strategy.sessionCount.other',
      'trading.strategies.risk',
      'trading.sessions.type',
      'trading.sessions.account',
      'trading.sessions.duration',
      'trading.sessions.orders',
      'trading.sessions.trades',
      'trading.sessions.session',
      'trading.files.loading',
      'trading.files.lastChange',
      'trading.files.description',
      'trading.order.pendingSubmitted',
      'trading.trigger.kind.priceCross',
      'trading.trigger.kind.pctChange',
      'trading.trigger.direction.above',
      'trading.trigger.direction.below',
    ];
    for (const key of required) {
      expect(DICT_EN[key as keyof typeof DICT_EN], key).toBeTruthy();
      expect(DICT_ZH[key as keyof typeof DICT_ZH], key).toBeTruthy();
    }
  });

  test('风控策略标题只有一组 key,不存在的 `trading.risk.policies` 不会被渲染', () => {
    expect(DICT_EN).not.toHaveProperty('trading.risk.policies');
    expect(DICT_ZH).not.toHaveProperty('trading.risk.policies');
    expect(DICT_EN['trading.risk.none']).toBeTruthy();
    expect(DICT_ZH['trading.risk.none']).toBeTruthy();
  });

  test('风险文案不声称暂停的 Executor Session 还能下单', () => {
    expect(DICT_EN['trading.order.risk.paused']).toContain('cannot place manual orders');
    expect(DICT_ZH['trading.order.risk.paused']).toContain('不能手动下单');
    expect(DICT_EN['trading.order.risk.paused']).not.toMatch(/paused[^.]*can place/i);
  });
});


describe('复数 key', () => {
  test('en/zh 的 1 与 2 各自走 one/other', () => {
    expect(pluralKey('trading.sessions.count', 1)).toBe('trading.sessions.count.one');
    expect(pluralKey('trading.sessions.count', 0)).toBe('trading.sessions.count.other');
    expect(pluralKey('trading.sessions.count', 2)).toBe('trading.sessions.count.other');

    const en = translate(DICT_EN);
    expect(en(pluralKey('trading.sessions.count', 1), { count: 1 })).toBe('1 executor session');
    expect(en(pluralKey('trading.sessions.count', 2), { count: 2 })).toBe('2 executor sessions');
    expect(en(pluralKey('trading.strategy.sessionCount', 1), { count: 1 })).toBe('1 executor session');
    expect(en(pluralKey('trading.strategy.sessionCount', 2), { count: 2 })).toBe('2 executor sessions');

    const zh = translate(DICT_ZH);
    expect(zh(pluralKey('trading.sessions.count', 1), { count: 1 })).toBe('1 个执行会话');
    expect(zh(pluralKey('trading.sessions.count', 2), { count: 2 })).toBe('2 个执行会话');
    expect(zh(pluralKey('trading.strategy.sessionCount', 1), { count: 1 })).toBe('1 个执行会话');
    expect(zh(pluralKey('trading.strategy.sessionCount', 2), { count: 2 })).toBe('2 个执行会话');
  });
});

describe('executor 界面的三份字典', () => {
  const sources = [
    ['session-ui', SESSION_UI_ZH, SESSION_UI_EN],
    ['ticket', TICKET_ZH, TICKET_EN],
    ['action-ui', ACTION_ZH, ACTION_EN],
  ] as const;

  test('key 空间互不重叠（核心按前缀把它们并进同一个命名空间）', () => {
    const seen = new Map<string, string>();
    for (const [name, zh, en] of sources) {
      expect(Object.keys(zh).length, name).toBeGreaterThan(0);
      expect(Object.keys(en).length, name).toBe(Object.keys(zh).length);
      for (const key of Object.keys(zh)) {
        expect(seen.get(key), `${key} 同时出现在 ${seen.get(key) ?? ''} 与 ${name}`).toBeUndefined();
        seen.set(key, name);
      }
    }
    // 核心自己的 executor 页壳 key 也不能被覆盖。
    for (const key of Object.keys(DICT_ZH)) {
      if (key.startsWith('executor.')) expect(seen.get(key), key).toBeUndefined();
    }
  });

  test('每份字典的 zh/en 占位符集合一致', () => {
    for (const [name, zh, en] of sources) {
      for (const [key, template] of Object.entries(zh)) {
        expect(placeholders(en[key as keyof typeof en] ?? ''), `${name}:${key}`).toEqual(placeholders(template));
      }
    }
  });

  test('没有语言服务时离线回退也覆盖 executor 正文（不只核心页壳）', () => {
    expect(fallbackTranslate('executor.page.loading')).toBe('Loading executor session…');
    expect(fallbackTranslate('executor.tab.chat')).toBe('Chat');
    expect(fallbackTranslate('executor.ticket.submit.perpBuy')).toBe('Buy / Long');
    expect(fallbackTranslate('executor.approval.reject')).toBe('Reject');
  });

  test('common 词表只在离线回退里补一份，注册字典仍归宿主 common 所有', () => {
    // 在线：harness 的查找链在 dsh-invest 未命中后查 common；离线：这份本地副本。
    expect(fallbackTranslate('back')).toBe('Back');
    expect(fallbackTranslate('retry')).toBe('Retry');
    expect(ALL_DICT_ZH).not.toHaveProperty('back');
    expect(ALL_DICT_ZH).not.toHaveProperty('retry');
  });

  test('本地降级按命名空间合并，票据与审批卡不会渲染成裸 key', () => {
    const mergedZh = { ...DICT_ZH, ...SESSION_UI_ZH, ...TICKET_ZH, ...ACTION_ZH };
    expect(mergedZh['executor.ticket.submit.perpBuy']).toBe('买入 / 做多');
    expect(mergedZh['executor.approval.reject']).toBe('拒绝');
    expect(mergedZh['executor.tab.chat']).toBe('对话');
  });
});
