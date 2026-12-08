/**
 * 东财注册到首页「热榜」的分类榜单：id、类目、dataset 与行点击映射。
 *
 * @module tests/client/rankings
 */

import { describe, expect, it } from 'vitest';
import type { RankingEntry } from 'dsh-invest-home/client/service';
import { apply } from '../../src/client/index.tsx';
import { RANKING_IDS } from '../../src/client/rankings.ts';

const SLOT = 'dsh-invest-home.rankings';

interface Registered {
  readonly spec: Record<string, unknown>;
  readonly component: { readonly ranking?: RankingEntry };
}

function register(): { readonly entries: Registered[]; readonly ctx: unknown } {
  const entries: Registered[] = [];
  const slots = {
    inject(_name: string, fn: () => (() => void) | void): () => void {
      fn();
      return () => {};
    },
    register(spec: Record<string, unknown>, component: unknown): () => void {
      entries.push({ spec, component: component as Registered['component'] });
      return () => {};
    },
    entries(): unknown {
      return entries.map((entry) => ({ options: entry.spec, component: entry.component }));
    },
  };
  const ctx = {
    effect(fn: () => (() => void) | void): unknown {
      return fn();
    },
    slots,
  };
  return { entries, ctx };
}

function rankingOf(entries: readonly Registered[], id: string): RankingEntry | undefined {
  return entries.find((entry) => entry.spec['id'] === id)?.component.ranking;
}

describe('东财榜单注册', () => {
  it('注册 14 条榜，id 与 slot 对齐', () => {
    const { entries, ctx } = register();
    apply(ctx as never);
    const rankings = entries.filter((entry) => entry.spec['name'] === SLOT);
    expect(rankings.map((entry) => entry.spec['id'])).toEqual(RANKING_IDS);
    expect(rankings.every((entry) => entry.component.ranking !== undefined)).toBe(true);
    expect(new Set(rankings.map((entry) => entry.component.ranking?.category))).toEqual(new Set([
      'a-share', 'sector', 'etf', 'hk', 'us', 'index',
    ]));
  });

  it('榜单的 dataset/params 与列口径', () => {
    const { entries, ctx } = register();
    apply(ctx as never);
    expect(rankingOf(entries, 'eastmoney:a-share-gainers')).toMatchObject({
      category: 'a-share',
      dataset: { id: 'eastmoney:hot-stocks', params: { limit: 100 } },
      itemsPath: 'rows',
    });
    expect(rankingOf(entries, 'eastmoney:etf-amount')).toMatchObject({
      dataset: { id: 'eastmoney:etf-quotes', params: { limit: 100, sort: 'amount' } },
    });
    expect(rankingOf(entries, 'eastmoney:sector-industry')).toMatchObject({
      section: 'industry',
      unavailablePath: 'unavailable',
    });
  });

  it('行点击映射：A 股 / ETF / 港股 / 美股 / 指数', () => {
    const { entries, ctx } = register();
    apply(ctx as never);
    expect(rankingOf(entries, 'eastmoney:a-share-gainers')?.instrumentOf?.({ ticker: '600000', name: '浦发银行' }))
      .toEqual({ id: '600000', target: { venue: 'eastmoney.sh.stock', ticker: '600000' }, name: '浦发银行' });
    expect(rankingOf(entries, 'eastmoney:etf-amount')?.instrumentOf?.({ code: '510300', name: '沪深300ETF' }))
      .toEqual({ id: '510300', target: { venue: 'eastmoney.sh.etf', ticker: '510300' }, name: '沪深300ETF' });
    expect(rankingOf(entries, 'eastmoney:hk-gainers')?.instrumentOf?.({ code: '00700', name: '腾讯控股' }))
      .toEqual({ id: '00700', target: { venue: 'eastmoney.hk.stock', ticker: '00700' }, name: '腾讯控股' });
    expect(rankingOf(entries, 'eastmoney:us-gainers')?.instrumentOf?.({ code: 'aapl', name: 'Apple' }))
      .toEqual({ id: 'AAPL', target: { venue: 'eastmoney.us.stock', ticker: 'AAPL' }, name: 'Apple' });
    expect(rankingOf(entries, 'eastmoney:index-quotes')?.instrumentOf?.({ ticker: '000001', name: '上证指数' }))
      .toEqual({ id: 'sh000001', target: { venue: 'tencent.index', ticker: 'sh000001' }, template: 'market:index', name: '上证指数' });
    expect(rankingOf(entries, 'eastmoney:index-quotes')?.instrumentOf?.({ ticker: '399001', name: '深证成指' }))
      .toEqual({ id: 'sz399001', target: { venue: 'tencent.index', ticker: 'sz399001' }, template: 'market:index', name: '深证成指' });
    for (const id of [
      'eastmoney:sector-gainers',
      'eastmoney:sector-industry',
      'eastmoney:sector-concept',
      'eastmoney:sector-flow',
    ]) {
      expect(rankingOf(entries, id)?.instrumentOf?.({ code: 'BK0475', name: '银行' }))
        .toEqual({ id: 'BK0475', target: { venue: 'eastmoney.board', ticker: 'BK0475' }, template: 'market:board', name: '银行' });
    }
    expect(rankingOf(entries, 'eastmoney:sector-gainers')?.instrumentOf?.({ code: '600000', name: '浦发银行' }))
      .toBeUndefined();
  });
});
