import { describe, expect, it } from 'vitest';
import type { DatasetInfo, SceneInfo } from 'dsh-invest';
import { createHomeRankingCatalog } from '../../src/host/ranking-catalog.ts';
import type { HomeRankingSeed } from '../../src/shared/rankings.ts';

const SEED: readonly HomeRankingSeed[] = [
  {
    id: 'demo:rows',
    category: 'a-share',
    label: { zh: '涨幅', en: 'Gainers' },
    order: 10,
    itemsPath: 'rows',
    dataset: { id: 'demo:rows', scene: 'home:ranking:demo.rows', params: { limit: 5 } },
  },
  {
    id: 'demo:fallback',
    category: 'a-share',
    label: { zh: '兜底', en: 'Fallback' },
    order: 20,
    itemsPath: 'rows',
    dataset: { id: 'demo:fallback', scene: 'home:ranking:demo.fallback' },
  },
];

const dataset = (id: string, minIntervalMs = 5000): DatasetInfo => ({
  id,
  title: { zh: id, en: id },
  description: { zh: id, en: id },
  params: {},
  minIntervalMs,
} as unknown as DatasetInfo);

const scene = (id: string, candidates: string[]): SceneInfo => ({
  id,
  version: 1,
  title: { zh: id, en: id },
  candidates,
  minIntervalMs: 3000,
});

describe('榜单宿主目录', () => {
  it('场景有可用的候选时解析到场景，并带场景的刷新下限', () => {
    const catalog = createHomeRankingCatalog({ seed: SEED });
    const views = catalog.views([dataset('demo:rows', 9000)], [scene('home:ranking:demo.rows', ['demo:rows'])]);
    expect(views[0]?.resolved).toEqual({ id: 'home:ranking:demo.rows', params: { limit: 5 }, via: 'scene' });
    expect(views[0]?.minIntervalMs).toBe(3000);
    expect(views[0]?.available).toBe(true);
    catalog.dispose();
  });

  it('没有场景候选时退回 dataset；两者都没有就不可用', () => {
    const catalog = createHomeRankingCatalog({ seed: SEED });
    const views = catalog.views([dataset('demo:fallback')], [scene('home:ranking:demo.rows', ['missing:rows'])]);
    expect(views[1]?.resolved).toEqual({ id: 'demo:fallback', via: 'dataset' });
    expect(views[1]?.minIntervalMs).toBe(5000);
    expect(views[0]?.available).toBe(false);
    catalog.dispose();
  });

  it('下游注册新榜，释放后消失', () => {
    const catalog = createHomeRankingCatalog({ seed: SEED });
    const views: unknown[] = [];
    const off = catalog.subscribe(() => views.push(1));
    const dispose = catalog.register({
      id: 'acme:custom',
      category: 'acme:crypto',
      categoryLabel: { zh: '加密', en: 'Crypto' },
      categoryOrder: 90,
      label: { zh: '市值', en: 'Market cap' },
      itemsPath: 'rows',
      dataset: { id: 'acme:coins', params: { limit: 10 } },
    });
    expect(catalog.views([dataset('acme:coins')], [])[2]?.resolved).toEqual({
      id: 'acme:coins',
      params: { limit: 10 },
      via: 'dataset',
    });
    expect(views.length).toBe(1);
    dispose();
    expect(catalog.views([dataset('acme:coins')], []).length).toBe(2);
    off();
    catalog.dispose();
  });
});
