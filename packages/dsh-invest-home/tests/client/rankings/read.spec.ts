// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { parseRankingViews, readRankingCategories } from '../../../src/client/rankings/read.ts';

const entry = (id: string, category: string, order = 0) => ({
  id,
  label: { zh: id, en: id },
  order,
  category,
  dataset: { id: 'demo:x' },
  row: { idPath: 'id', namePath: 'name' },
  columns: [{ key: 'c', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent' }],
});

const panel = (ranking: unknown) => Object.assign(() => null, { ranking });

describe('榜单账本读取', () => {
  it('按 category 分组，同 id 取 priority 最低的一条', () => {
    const categories = readRankingCategories([
      { options: { id: 'a', priority: 0 }, component: panel(entry('a', 'a-share', 20)) },
      { options: { id: 'a', priority: -1 }, component: panel(entry('a', 'a-share', 10)) },
      { options: { id: 'b', priority: 0 }, component: panel(entry('b', 'a-share', 30)) },
    ]);
    expect(categories).toHaveLength(1);
    expect(categories[0]?.id).toBe('a-share');
    expect(categories[0]?.rankings.map((one) => one.entry.id)).toEqual(['a', 'b']);
    expect(categories[0]?.rankings[0]?.priority).toBe(-1);
  });

  it('描述符塞在 options 里、组件上没有 ranking 时跳过并 warn', () => {
    const warn = vi.fn();
    const categories = readRankingCategories([
      { options: { id: 'x', dataset: { id: 'demo:x' } }, component: () => null },
    ], new Map(), warn);
    expect(categories).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });

  it('未知类目缺 categoryLabel/categoryOrder 时跳过', () => {
    const categories = readRankingCategories([
      { options: { id: 'z', priority: 0 }, component: panel(entry('z', 'unknown')) },
    ]);
    expect(categories).toEqual([]);
  });

  it('未知类目自带 label/order 也能加进来', () => {
    const categories = readRankingCategories([
      {
        options: { id: 'z', priority: 0 },
        component: panel({
          ...entry('z', 'acme:crypto'),
          categoryLabel: { zh: '加密', en: 'Crypto' },
          categoryOrder: 80,
        }),
      },
    ]);
    expect(categories.map((one) => one.id)).toEqual(['acme:crypto']);
  });

  it('宿主视图覆盖类目/标签/顺序；不可用的榜跳过', () => {
    const view = {
      id: 'a',
      category: 'sector',
      label: { zh: '宿主标签', en: 'Host label' },
      order: 3,
      itemsPath: 'rows',
      dataset: { id: 'demo:x' },
      available: true,
      resolved: { id: 'home:ranking:a', params: { limit: 5 }, via: 'scene' as const },
      minIntervalMs: 3000,
    };
    const categories = readRankingCategories([
      { options: { id: 'a', priority: 0 }, component: panel(entry('a', 'a-share', 20)) },
      {
        options: { id: 'b', priority: 0 },
        component: panel(entry('b', 'a-share', 30)),
      },
    ], new Map([
      ['a', view],
      ['b', { ...view, id: 'b', available: false }],
    ]));
    expect(categories.map((one) => one.id)).toEqual(['sector']);
    expect(categories[0]?.label).toEqual({ zh: '板块', en: 'Sectors' });
    expect(categories[0]?.rankings.map((one) => one.entry.id)).toEqual(['a']);
    expect(categories[0]?.rankings[0]?.view?.resolved?.via).toBe('scene');
  });

  it('控制 dataset 的目录只认完整条目', () => {
    const views = parseRankingViews({
      entries: [
        {
          id: 'a',
          category: 'a-share',
          label: { zh: '涨幅', en: 'Gainers' },
          order: 10,
          itemsPath: 'rows',
          dataset: { id: 'demo:rows', params: { limit: 5 } },
          available: true,
          resolved: { id: 'home:ranking:a', params: { limit: 5 }, via: 'scene' },
        },
        { id: 'broken' },
      ],
    });
    expect(views.get('a')?.resolved?.id).toBe('home:ranking:a');
    expect(views.has('broken')).toBe(false);
  });
});
