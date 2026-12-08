/**
 * 新浪注册到首页「热榜」的可转债榜单。
 *
 * @module tests/client/rankings
 */

import { describe, expect, it } from 'vitest';
import type { RankingEntry } from 'dsh-invest-home/client/service';
import { RANKING_IDS, registerRankings } from '../../src/client/rankings.ts';

const SLOT = 'dsh-invest-home.rankings';

interface Registered {
  readonly spec: Record<string, unknown>;
  readonly component: { readonly ranking?: RankingEntry };
}

function makeSlots(): { readonly entries: Registered[]; readonly slots: {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries(): unknown;
} } {
  const entries: Registered[] = [];
  return {
    entries,
    slots: {
      inject(_name, fn) { fn(); return () => {}; },
      register(spec, component) {
        entries.push({ spec, component: component as Registered['component'] });
        return () => {};
      },
      entries: () => [],
    },
  };
}

describe('新浪可转债榜单', () => {
  it('注册涨幅/成交额/跌幅三条榜', () => {
    const host = makeSlots();
    registerRankings(host.slots);
    const rankings = host.entries.filter((entry) => entry.spec['name'] === SLOT);
    expect(rankings.map((entry) => entry.spec['id'])).toEqual(RANKING_IDS);
    // 同一槽位还有黄金白银与全球指数两条只读榜；可转债这一组只看三条。
    const convertibles = rankings.filter((entry) =>
      String(entry.spec['id']).startsWith('sina:convertible-'));
    expect(convertibles.map((entry) => entry.component.ranking?.category)).toEqual([
      'convertible', 'convertible', 'convertible',
    ]);
    expect(convertibles.map((entry) => entry.component.ranking?.dataset.params)).toEqual([
      { limit: 100, sort: 'gainers' },
      { limit: 100, sort: 'amount' },
      { limit: 100, sort: 'losers' },
    ]);
  });

  it('转债行点击映射到东财 stock venue + market:bond', () => {
    const host = makeSlots();
    registerRankings(host.slots);
    const entry = host.entries
      .find((one) => one.spec['id'] === 'sina:convertible-gainers')
      ?.component.ranking;
    expect(entry?.instrumentOf?.({ code: '113050', name: '南银转债' })).toEqual({
      id: '113050',
      target: { venue: 'eastmoney.sh.stock', ticker: '113050' },
      template: 'market:bond',
      name: '南银转债',
    });
    expect(entry?.instrumentOf?.({ code: '123001', name: '蓝盾转债' })).toEqual({
      id: '123001',
      target: { venue: 'eastmoney.sz.stock', ticker: '123001' },
      template: 'market:bond',
      name: '蓝盾转债',
    });
    expect(entry?.instrumentOf?.({ code: 'abc' })).toBeUndefined();
  });
});
