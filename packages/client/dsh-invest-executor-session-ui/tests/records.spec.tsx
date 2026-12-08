// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { registerExecutorUi } from 'dsh-invest-executor-ui';
import { RecordsView, recordDateKey, type RecordFilters, type RecordKind } from '../src/RecordsView.tsx';
import { HM } from './helpers.ts';
import { flush, mount, sessionView, withManyFills, withManyOrders } from './helpers.ts';

/** 记录页只持有过滤器草稿；这里把它包成真实的有状态使用者。 */
function Records(props: {
  readonly kind: RecordKind;
  readonly view: ReturnType<typeof sessionView>;
  readonly pageSize?: number;
  readonly accounts?: readonly string[];
}) {
  const [filters, setFilters] = useState<RecordFilters>({});
  return (
    <RecordsView
      view={props.view}
      kind={props.kind}
      filters={filters}
      onFilters={setFilters}
      pageSize={props.pageSize}
      {...(props.accounts === undefined ? {} : { visibleAccountIds: props.accounts })}
    />
  );
}

/**
 * jsdom 没有布局。这里用「一行 40px + 100px 内边距」模拟内容高度：
 * 追加一页，scrollHeight 跟着长，预加载才会像真实 DOM 一样停在填满之后。
 */
function measureRows(shell: ReturnType<typeof mount>, clientHeight: number): HTMLElement {
  const element = shell.query('[data-records]') as HTMLElement;
  Object.defineProperty(element, 'scrollHeight', {
    configurable: true,
    get: () => 100 + shell.queryAll('[data-record-row]').length * 40,
  });
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: clientHeight });
  Object.defineProperty(element, 'scrollTop', { configurable: true, value: 0, writable: true });
  return element;
}

async function scrollTo(element: HTMLElement, scrollTop: number): Promise<void> {
  element.scrollTop = scrollTop;
  await flush(() => { element.dispatchEvent(new Event('scroll', { bubbles: true })); });
}

function rowIds(shell: ReturnType<typeof mount>): readonly (string | null)[] {
  return shell.queryAll('[data-record-row]').map((row) => row.getAttribute('data-record-id'));
}

it('首屏自动加载最新一页，离底部一屏内才预加载下一页', async () => {
  const view = withManyOrders(45, sessionView());
  const shell = mount(<Records kind="orders" view={view} pageSize={10} />);

  expect(rowIds(shell)).toHaveLength(10);
  expect(shell.query('[data-record-count]')?.textContent).toBe('45 笔');
  expect(shell.query('[data-record-progress]')?.textContent).toBe('已加载 10');
  // 新到旧：最后生成的一条（索引 44）排第一。
  expect(rowIds(shell)[0]).toBe('c045');
  expect(rowIds(shell).at(-1)).toBe('c036');
  expect(shell.query('[data-record-more]')?.textContent).toContain('还有 35 笔更早的记录');

  // 视口 100px、一页内容 500px：离底部 400px，还不该加载。
  const element = measureRows(shell, 100);
  await scrollTo(element, 0);
  expect(rowIds(shell)).toHaveLength(10);

  // 滚到离底部 200px（进入 240px 预加载区）：先追加一页，用户还没到底就拿到了下一页。
  await scrollTo(element, 200);
  expect(rowIds(shell)).toHaveLength(20);
  expect(shell.query('[data-record-progress]')?.textContent).toBe('已加载 20');

  // 继续贴着底部：无限加载逐页追加，直到全部加载。
  await scrollTo(element, 600);
  expect(rowIds(shell)).toHaveLength(30);
  await flush(() => { (shell.query('[data-load-more]') as HTMLButtonElement).click(); });
  await flush(() => { (shell.query('[data-load-more]') as HTMLButtonElement).click(); });
  expect(rowIds(shell)).toHaveLength(45);
  expect(shell.query('[data-record-more]')).toBeNull();
  expect(shell.query('[data-record-end]')?.textContent).toBe('已加载全部 45 笔');
});

it('列表撑不满一屏时自动补页，不用用户先制造滚动条', async () => {
  const shell = mount(<Records kind="orders" view={withManyOrders(25, sessionView())} pageSize={10} />);
  expect(rowIds(shell)).toHaveLength(10);
  // 一页 500px、视口 600px：这一页撑不满，用户没有滚动条可拉。
  measureRows(shell, 600);
  // 来了一笔新记录触发重算；自动加载把窗口补到两页，内容长到 900px 后停下。
  shell.rerender(<Records kind="orders" view={withManyOrders(26, sessionView())} pageSize={10} />);
  expect(rowIds(shell)).toHaveLength(20);
});

it('过滤条件作用在全部记录上，候选值只来自账户作用域', async () => {
  const view = withManyOrders(20, sessionView());
  const shell = mount(<Records kind="orders" view={view} pageSize={10} accounts={['a1']} />);
  expect(rowIds(shell)).toHaveLength(10);

  // 执行器候选值只有当前账户里出现过的那个。
  await flush(() => { (shell.query('[data-filter="executor"]') as HTMLButtonElement).click(); });
  const executorOptions = [...document.querySelectorAll('[data-filter-option]')]
    .map((option) => option.getAttribute('data-filter-option'));
  expect(executorOptions).toEqual(['', HM]);
  await flush(() => { (document.querySelector('[data-filter-option=""]') as HTMLButtonElement).click(); });

  // 方向候选值来自全部记录，不是当前页。
  await flush(() => { (shell.query('[data-filter="side"]') as HTMLButtonElement).click(); });
  const sideOptions = [...document.querySelectorAll('[data-filter-option]')]
    .map((option) => option.getAttribute('data-filter-option'));
  expect(sideOptions).toEqual(['', 'buy']);
});

it('方向过滤、清除与分页一起工作', async () => {
  const view = withManyOrders(20, sessionView());
  const shell = mount(<Records kind="orders" view={view} pageSize={10} />);

  await flush(() => { (shell.query('[data-filter="side"]') as HTMLButtonElement).click(); });
  await flush(() => { (document.querySelector('[data-filter-option="sell"]') as HTMLButtonElement).click(); });

  expect(shell.query('[data-record-count]')?.textContent).toBe('10 笔');
  expect(shell.queryAll('[data-record-row]')).toHaveLength(10);
  for (const row of shell.queryAll('[data-record-row]')) expect(row.textContent).toContain('卖出');
  expect(shell.query('[data-filter="side"]')?.getAttribute('data-filter-active')).toBe('true');

  await flush(() => { (shell.query('[data-filter-clear]') as HTMLButtonElement).click(); });
  expect(shell.query('[data-record-count]')?.textContent).toBe('20 笔');
  expect(shell.query('[data-filter="side"]')?.getAttribute('data-filter-active')).toBeNull();
});

it('日期过滤排除没有时间的记录，并按本地日期分天', () => {
  const view = withManyOrders(30, sessionView());
  const newest = view.orders.at(-1)!;
  const day = recordDateKey(newest.time!);
  const withUnknownTime = {
    ...view,
    orders: [...view.orders, { ...newest, clientOrderId: 'c-unknown', time: undefined }],
  };
  const shell = mount(
    <RecordsView view={withUnknownTime} kind="orders" filters={{ date: day }} onFilters={() => {}} pageSize={10} />,
  );
  expect(shell.query('[data-record-count]')?.textContent).toBe('10 笔');
  expect(rowIds(shell)).toHaveLength(10);
  expect(rowIds(shell)).not.toContain('c-unknown');
});

it('成交按标的过滤用的是 instrument，不是 orderId', () => {
  const view = withManyFills(30, sessionView());
  const shell = mount(
    <RecordsView view={view} kind="fills" filters={{ symbol: '0700.HK' }} onFilters={() => {}} pageSize={10} />,
  );
  expect(shell.query('[data-record-count]')?.textContent).toBe('20 笔');
  for (const row of shell.queryAll('[data-record-row]')) {
    expect(row.textContent).toContain('0700.HK');
    expect(row.textContent).not.toContain('BTCUSDT');
  }
});

it('成交历史画共享回单卡，来源、手续费与展开详情都保留', async () => {
  const shell = mount(<Records kind="fills" view={withManyFills(4, sessionView())} pageSize={10} />);
  const rows = shell.queryAll('[data-record-row]');
  expect(rows).toHaveLength(4);
  expect(shell.queryAll('[data-executor-ui-slot="fill"]')).toHaveLength(4);
  for (const row of rows) expect(row.getAttribute('data-record-custom')).toBe('true');

  // 夹具里每隔四条有一条外部成交；回单卡要把它和本会话成交分开。
  const external = rows.find((row) => row.querySelector('[data-fill-source="external"]') !== null);
  expect(external).not.toBeUndefined();
  expect(external?.textContent).toContain('外部成交');
  expect(rows[1]?.textContent).toContain('手续费');

  const first = rows[0]!;
  expect(first.querySelector('[data-record-detail]')).toBeNull();
  await flush(() => { (first.querySelector('[data-record-toggle]') as HTMLElement).click(); });
  const detail = first.querySelector('[data-record-detail]');
  expect(detail?.textContent).toContain('成交号');
  expect(detail?.textContent).toContain('来源');
  expect(detail?.textContent).toContain('手续费');
});

it('成交找不到执行器或账户时退回通用紧凑行，而不是整行消失', () => {
  const view = withManyFills(3, sessionView());
  const orphaned = { ...view, fills: view.fills.map((fill) => ({ ...fill, executorId: 'missing-executor' })) };
  const shell = mount(<Records kind="fills" view={orphaned} pageSize={10} />);
  expect(shell.queryAll('[data-record-row]')).toHaveLength(3);
  expect(shell.queryAll('[data-executor-ui-slot="fill"]')).toHaveLength(0);
  expect(shell.text()).toContain('本会话');
});

it('过滤器可以清空没有匹配记录的状态', () => {
  const shell = mount(
    <RecordsView
      view={withManyOrders(5, sessionView())}
      kind="orders"
      filters={{ executor: 'missing-executor' }}
      onFilters={() => {}}
      pageSize={10}
    />,
  );
  expect(shell.query('[data-record-empty]')?.textContent).toContain('没有匹配的订单');
  expect(shell.query('[data-record-clear]')).not.toBeNull();
});

it('没有记录时说还没有，而不是没有匹配', () => {
  const shell = mount(
    <RecordsView view={{ ...sessionView(), orders: [] }} kind="orders" filters={{}} onFilters={() => {}} pageSize={10} />,
  );
  expect(shell.query('[data-record-empty]')?.textContent).toContain('还没有订单');
  expect(shell.query('[data-record-clear]')).toBeNull();
});

it('按本地日期把记录分组，并给当天笔数', () => {
  const shell = mount(<Records kind="orders" view={withManyOrders(30, sessionView())} pageSize={40} />);
  expect(shell.queryAll('[data-record-row]')).toHaveLength(30);
  const days = shell.queryAll('[data-record-day]');
  expect(days).toHaveLength(3);
  expect(days[0]?.textContent).toContain(recordDateKey(new Date(2026, 10, 20, 12, 9, 0).getTime()));
  expect(days[1]?.textContent).toContain(recordDateKey(new Date(2026, 10, 19, 12, 9, 0).getTime()));
  expect(days[2]?.textContent).toContain(recordDateKey(new Date(2026, 10, 18, 12, 9, 0).getTime()));
  for (const day of days) expect(day.textContent).toContain('10 笔');
});

it('搜索单号或标的只留匹配的记录', async () => {
  const shell = mount(<Records kind="orders" view={withManyOrders(20, sessionView())} pageSize={40} />);
  const input = shell.query('[data-record-search]') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await flush(() => {
    setter.call(input, 'BTCUSDT');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(shell.queryAll('[data-record-row]')).toHaveLength(10);
  for (const row of shell.queryAll('[data-record-row]')) expect(row.textContent).toContain('BTCUSDT');

  await flush(() => {
    setter.call(input, 'c019');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(shell.queryAll('[data-record-row]')).toHaveLength(1);
  expect(shell.query('[data-record-row]')?.textContent).toContain('c019');
});

it('展开行显示完整字段并可复制单号', async () => {
  const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  const shell = mount(<Records kind="orders" view={withManyOrders(3, sessionView())} pageSize={10} />);
  const first = shell.queryAll('[data-record-row]')[0]!;
  expect(first.querySelector('[data-record-detail]')).toBeNull();
  await flush(() => { (first.querySelector('[data-record-toggle]') as HTMLElement).click(); });
  const detail = first.querySelector('[data-record-detail]');
  expect(detail).not.toBeNull();
  expect(detail?.textContent).toContain('c003');
  expect(detail?.textContent).toContain('paper:binance:linear-usdt · USDT');
  expect(detail?.textContent).toContain('BTCUSDT');
  await flush(() => { (detail?.querySelector('[data-record-copy]') as HTMLButtonElement).click(); });
  expect(clipboard.writeText).toHaveBeenCalledWith('c003');
  await flush(() => {});
  expect(first.querySelector('[data-record-copy]')?.textContent).toContain('已复制');
});

it('空账户集合表示一条都不留，并给出账户范围的下一步', () => {
  const shell = mount(<Records kind="orders" view={withManyOrders(5, sessionView())} pageSize={10} accounts={[]} />);
  expect(shell.queryAll('[data-record-row]')).toHaveLength(0);
  expect(shell.query('[data-record-empty]')?.textContent).toContain('当前账户范围没有订单');
  expect(shell.query('[data-record-empty]')?.textContent).toContain('把账户选回来');
});

it('筛选菜单项带 menuitem 角色，宿主的键盘遍历能走', async () => {
  const shell = mount(<Records kind="orders" view={withManyOrders(3, sessionView())} pageSize={10} />);
  await flush(() => { (shell.query('[data-filter="side"]') as HTMLButtonElement).click(); });
  const options = [...document.querySelectorAll('[data-filter-option]')];
  expect(options.length).toBeGreaterThan(0);
  for (const option of options) expect(option.getAttribute('role')).toBe('menuitem');
});

it('展示层收掉拖尾小数，但完整值仍在展开详情里', async () => {
  const view = withManyOrders(1, sessionView());
  const shell = mount(
    <RecordsView
      view={{ ...view, orders: [{ ...view.orders[0]!, qty: '0.001', price: '44483.225000000006' }] }}
      kind="orders"
      filters={{}}
      onFilters={() => {}}
      pageSize={10}
    />,
  );
  expect(shell.text()).toContain('44,483.225');
  expect(shell.text()).not.toContain('44483.225000000006');
  await flush(() => { (shell.query('[data-record-toggle]') as HTMLElement).click(); });
  expect(shell.query('[data-record-detail]')?.textContent).toContain('44,483.225');
});


it('菜单开合不重渲染未变化的行，展开只重渲染那一行', async () => {
  const executorId = 'perf:exec';
  const accountId = 'perf-account';
  const base = sessionView();
  const view = {
    ...base,
    executors: [{ executorId, pluginId: 'perf-venue', kind: 'spot', mode: 'paper' as const, accountId, venue: 'perf-venue', health: 'ok' as const }],
    accounts: [{ accountId, executorId, label: 'Perf', mode: 'paper' as const, venue: 'perf-venue', equity: '1000', currency: 'USDT' }],
    fills: [],
    orders: Array.from({ length: 3 }, (_, index) => ({
      clientOrderId: `perf-${String(index + 1)}`,
      executorId,
      accountId,
      mode: 'paper' as const,
      status: 'ack',
      qty: '1',
      price: String(100 + index),
      instrument: { venue: 'binance', ticker: 'BTCUSDT' },
      side: (index % 2 === 0 ? 'buy' : 'sell') as 'buy' | 'sell',
      time: Date.now() - index * 60_000,
    })),
  };
  let renders = 0;
  const dispose = registerExecutorUi({
    pluginId: 'perf-venue',
    kind: 'spot',
    OrderCard: () => { renders += 1; return <div data-perf-card />; },
  });
  try {
    const shell = mount(<Records kind="orders" view={view} pageSize={10} />);
    const initial = renders;
    expect(initial).toBe(3);

    await flush(() => { (shell.query('[data-filter="side"]') as HTMLButtonElement).click(); });
    expect(renders).toBe(initial);

    await flush(() => { (shell.query('[data-record-toggle]') as HTMLElement).click(); });
    expect(renders).toBe(initial + 1);
    shell.unmount();
  } finally {
    dispose();
  }
});

it.each(['orders', 'fills'] as const)('反向合约 %s 缺少面值时不以张数乘价格展示金额', async (kind) => {
  const base = sessionView();
  const view = {
    ...base,
    executors: base.executors.map((entry) => ({ ...entry, marketType: 'inverse-btc' })),
    accounts: base.accounts.map((entry) => ({ ...entry, currency: 'BTC' })),
    orders: [{ ...base.orders[0]!, qty: '2', price: '62500', instrument: { venue: 'binance', ticker: 'BTCUSD' } }],
    fills: [{ ...base.fills[0]!, qty: '2', price: '62500', instrument: { venue: 'binance', ticker: 'BTCUSD' } }],
  };
  const shell = mount(<Records view={view} kind={kind} />);
  try {
    await flush(() => { (shell.query('[data-record-toggle]') as HTMLElement).click(); });
    expect(shell.query('[data-record-detail]')?.textContent).toContain('BTCUSD');
    expect(shell.query('[data-record-row]')?.textContent).not.toContain('125,000');
  } finally {
    shell.unmount();
  }
});
