// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createRankingDataset, rankingScenes } from '../../src/host/ranking-dataset.ts';
import { HOME_RANKING_SEED, RANKING_DATASET_ID } from '../../src/shared/rankings.ts';
import type { InvestHomeRankingsService } from '../../src/host/ranking-catalog.ts';

describe('榜单控制 dataset 与场景声明', () => {
  it('每条内置榜一个有 itemsPath 校验的场景', () => {
    const scenes = rankingScenes();
    expect(scenes).toHaveLength(HOME_RANKING_SEED.length);
    const first = scenes[0]!;
    const seed = HOME_RANKING_SEED[0]!;
    expect(first.id).toBe(seed.dataset.scene);
    expect(first.validate({ [seed.itemsPath]: [] })).toBe(true);
    expect(first.validate({})).toContain(seed.itemsPath);
  });

  it('多源榜把候选顺序写进场景声明', () => {
    const byId = new Map(rankingScenes().map((scene) => [scene.id, scene]));
    expect(byId.get('home:ranking:eastmoney.a-share-losers')?.order)
      .toEqual(['eastmoney:a-share-movers', 'sina:a-share-losers']);
    expect(byId.get('home:ranking:dsh-invest-home.crypto-gainers')?.order)
      .toEqual(['coingecko:top-coins', 'binance:top-tickers']);
    expect(byId.get('home:ranking:eastmoney.sector-concept')?.order)
      .toEqual(['eastmoney:hotspots', 'sina:concept-boards']);
    expect(byId.get('home:ranking:eastmoney.hk-gainers')?.order)
      .toEqual(['eastmoney:hk-movers', 'sina:hk-gainers']);
    expect(byId.get('home:ranking:dsh-invest-home.futures-czce')?.order)
      .toEqual(['czce:futures-daily', 'sina:futures-movers']);
  });

  it('场景标题写成界面路径，类目与榜名都在', () => {
    const titles = new Map(rankingScenes().map((scene) => [scene.id, scene.title]));
    expect(titles.get('home:ranking:eastmoney.a-share-gainers')).toEqual({
      zh: '主页 > 榜单 > A股 > 涨幅',
      en: 'Home > Rankings > A-shares > Gainers',
    });
    expect(titles.get('home:ranking:sina.world-indices')).toEqual({
      zh: '主页 > 榜单 > 全球 > 全球指数',
      en: 'Home > Rankings > Global > World indices',
    });
    for (const title of titles.values()) {
      expect(title.zh.startsWith('主页 > 榜单 > ')).toBe(true);
      expect(title.en.startsWith('Home > Rankings > ')).toBe(true);
    }
  });

  it('控制 dataset 读出当前视图', async () => {
    const service: InvestHomeRankingsService = {
      register: () => () => {},
      views: () => [],
      subscribe: () => () => {},
      features: ['rankings'],
    };
    const provider = createRankingDataset(service);
    expect(provider.id).toBe(RANKING_DATASET_ID);
    expect(provider.plugin).toBe('dsh-invest-home');
    expect(provider.control).toBe(true);
    expect(await provider.read!({ params: {} } as never)).toEqual({ entries: [] });
  });
});
