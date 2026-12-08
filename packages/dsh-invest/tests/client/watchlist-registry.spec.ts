// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.invest.watchlist` 的注册表语义。
 *
 * 最值钱的三条与核心其它注册表一致:同 id 第二次注册**抛**,disposer **幂等且做
 * 身份检查**,订阅者抛错**被隔离**。这里多一条:`requires` 不满足时抛
 * `unsupported feature`,由调用方在 `ctx.effect` 里决定降级。
 */

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import {
  createWatchlistRegistry,
  watchlistText,
  type WatchlistColumnContribution,
} from '../../src/client/invest/watchlist.ts';
import { WATCHLIST_FEATURES } from '../../src/shared/watchlist.ts';
import type { DetailContext, DetailTabContribution } from '../../src/client/instrument/types.ts';

/** 一列。 */
function column(patch: Partial<WatchlistColumnContribution> = {}): WatchlistColumnContribution {
  return {
    id: 'alert:pe',
    title: 'PE',
    width: 72,
    cell: () => createElement('span', null, '—'),
    ...patch,
  };
}

describe('能力清单', () => {
  it('默认就是共享契约里的五个', () => {
    expect(createWatchlistRegistry().features).toEqual(WATCHLIST_FEATURES);
  });

  it('可以覆盖(模拟老核心),覆盖后 requires 会真的拒绝', () => {
    const registry = createWatchlistRegistry({ features: [] });
    expect(registry.features).toEqual([]);
    expect(() => registry.registerColumn(column({ requires: ['watchlist:columns'] })))
      .toThrow('unsupported feature');
  });
});

describe('列', () => {
  it('注册后出现在快照里,disposer 幂等', () => {
    const registry = createWatchlistRegistry();
    let changes = 0;
    const stop = registry.subscribe(() => { changes += 1; });
    const dispose = registry.registerColumn(column());
    expect(registry.snapshot().columns.map((one) => one.id)).toEqual(['alert:pe']);
    expect(changes).toBe(1);
    dispose();
    dispose();
    expect(registry.snapshot().columns).toEqual([]);
    expect(changes).toBe(2);
    stop();
    registry.registerColumn(column({ id: 'alert:pb' }));
    expect(changes).toBe(2);
  });

  it('列可以声明字段；坏字段/超限被拒', () => {
    const registry = createWatchlistRegistry();
    const dispose = registry.registerColumn(column({ data: ['turnover', 'pe'] }));
    expect(registry.snapshot().columns[0]?.data).toEqual(['turnover', 'pe']);
    dispose();
    expect(() => registry.registerColumn(column({ data: ['Price'] }))).toThrow();
    expect(() => registry.registerColumn(column({
      data: Array.from({ length: 17 }, (_, index) => `f${index}`),
    }))).toThrow();
  });

  it('同 id 第二次注册被拒,不覆盖第一条', () => {
    const registry = createWatchlistRegistry();
    registry.registerColumn(column());
    expect(() => registry.registerColumn(column({ title: '覆盖' }))).toThrow('已经注册过了');
    expect(registry.snapshot().columns[0]?.title).toBe('PE');
  });

  it('id 必须带命名空间', () => {
    const registry = createWatchlistRegistry();
    expect(() => registry.registerColumn(column({ id: 'pe' }))).toThrow('没有命名空间');
  });

  it('cell 与 width 是必需的', () => {
    const registry = createWatchlistRegistry();
    expect(() => registry.registerColumn(column({ cell: undefined as never }))).toThrow('缺少 cell');
    for (const width of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => registry.registerColumn(column({ width }))).toThrow('width 必须是正数');
    }
  });

  it('订阅者抛错被隔离,注册仍然成功', () => {
    const warnings: string[] = [];
    const registry = createWatchlistRegistry({ warn: (message) => { warnings.push(message); } });
    registry.subscribe(() => { throw new Error('boom'); });
    registry.registerColumn(column());
    expect(registry.snapshot().columns).toHaveLength(1);
    expect(warnings.join('\n')).toContain('订阅者抛错');
  });
});

describe('行动作与详情页', () => {
  it('行动作:注册、可选 when、缺 run 被拒', () => {
    const registry = createWatchlistRegistry();
    const dispose = registry.registerRowAction({
      id: 'alert:notify',
      label: '提醒',
      when: () => true,
      run: () => { /* 空动作 */ },
    });
    expect(registry.snapshot().rowActions).toHaveLength(1);
    expect(() => registry.registerRowAction({
      id: 'alert:broken',
      label: '坏',
      run: undefined as never,
    })).toThrow('缺少 run');
    dispose();
    expect(registry.snapshot().rowActions).toEqual([]);
  });

  it('详情页:注册、缺 render 被拒、重复 id 被拒', () => {
    const registry = createWatchlistRegistry();
    registry.registerDetailTab({
      id: 'alert:notes',
      title: () => '笔记',
      render: () => createElement('div'),
    });
    expect(registry.snapshot().detailTabs).toHaveLength(1);
    expect(() => registry.registerDetailTab({
      id: 'alert:empty',
      title: '空',
      render: undefined as never,
    })).toThrow('缺少 render');
    expect(() => registry.registerDetailTab({
      id: 'alert:notes',
      title: '重复',
      render: () => createElement('div'),
    })).toThrow('已经注册过了');
  });

  it('详情页：旧 registerDetailTab 同时桥到核心详情，disposer 两边都撤', () => {
    let coreTabs: DetailTabContribution[] = [];
    const registry = createWatchlistRegistry({
      coreDetailTabs: {
        registerTab(tab) {
          coreTabs.push(tab);
          return () => { coreTabs = coreTabs.filter((one) => one !== tab); };
        },
      },
    });
    const seen: Array<{ item: { venue: string; ticker: string }; quote?: { price: number; pct: number } }> = [];
    const dispose = registry.registerDetailTab({
      id: 'alert:notes',
      title: () => '笔记',
      render: (props) => {
        seen.push(props as unknown as { item: { venue: string; ticker: string }; quote?: { price: number; pct: number } });
        return createElement('span', null, '笔记');
      },
    });
    expect(coreTabs).toHaveLength(1);
    expect(coreTabs[0]).toMatchObject({ id: 'alert:notes', templates: '*' });
    coreTabs[0]?.render({
      target: { venue: 'binance', ticker: 'BTCUSDT' },
      quoteHint: { price: 100, changePct: 2 },
    } as DetailContext);
    expect(seen[0]?.item).toMatchObject({ venue: 'binance', ticker: 'BTCUSDT' });
    expect(seen[0]?.quote).toMatchObject({ price: 100, pct: 2 });
    dispose();
    expect(coreTabs).toHaveLength(0);
    expect(registry.snapshot().detailTabs).toHaveLength(0);
  });

  it('详情页：核心桥接失败时旧 tab 仍在，并只 warn', () => {
    const warnings: string[] = [];
    const registry = createWatchlistRegistry({
      coreDetailTabs: { registerTab: () => { throw new Error('core says no'); } },
      warn: (message) => { warnings.push(message); },
    });
    const dispose = registry.registerDetailTab({
      id: 'alert:notes',
      title: '笔记',
      render: () => createElement('span', null, '笔记'),
    });
    expect(registry.snapshot().detailTabs).toHaveLength(1);
    expect(warnings.join('')).toContain('未桥接');
    dispose();
    expect(registry.snapshot().detailTabs).toHaveLength(0);
  });
});

describe('事件', () => {
  it('emit 把 payload 交给该事件的监听器,disposer 之后不再收到', () => {
    const registry = createWatchlistRegistry();
    const seen: unknown[] = [];
    const dispose = registry.on('select', (payload) => { seen.push(payload); });
    registry.emit('select', { itemId: 'i-1' });
    registry.emit('add', { itemId: 'i-2' });
    expect(seen).toEqual([{ itemId: 'i-1' }]);
    dispose();
    dispose();
    registry.emit('select', { itemId: 'i-3' });
    expect(seen).toHaveLength(1);
  });

  it('没有监听器时 emit 是空操作', () => {
    expect(() => { createWatchlistRegistry().emit('import', 1); }).not.toThrow();
  });

  it('监听器抛错被隔离,其它监听器照常收到', () => {
    const warnings: string[] = [];
    const registry = createWatchlistRegistry({ warn: (message) => { warnings.push(message); } });
    const seen: unknown[] = [];
    registry.on('remove', () => { throw new Error('boom'); });
    registry.on('remove', (payload) => { seen.push(payload); });
    registry.emit('remove', ['i-1']);
    expect(seen).toEqual([['i-1']]);
    expect(warnings.join('\n')).toContain("'remove' 的监听器抛错");
  });
});

describe('文案 thunk', () => {
  it('字符串与函数都取到当前值', () => {
    expect(watchlistText('固定')).toBe('固定');
    expect(watchlistText(() => '动态')).toBe('动态');
  });
});


describe('富自选面板视图', () => {
  it('注册/取最后视图/幂等 disposer;id 必须有命名空间', () => {
    const registry = createWatchlistRegistry();
    const first = { id: 'a:panel', mount: () => () => {} };
    const second = { id: 'b:panel', mount: () => () => {} };
    const offFirst = registry.registerPanelView(first);
    const offSecond = registry.registerPanelView(second);
    expect(registry.panelView()).toBe(second);
    expect(() => registry.registerPanelView({ id: 'nope', mount: () => () => {} }))
      .toThrow('没有命名空间');
    expect(() => registry.registerPanelView({ id: 'c:panel' } as never))
      .toThrow('缺少 mount');
    offSecond();
    expect(registry.panelView()).toBe(first);
    offFirst();
    expect(registry.panelView()).toBeUndefined();
  });
});
