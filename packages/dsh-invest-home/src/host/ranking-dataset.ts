/**
 * `dsh-invest-home:rankings` —— 榜单目录的控制 dataset。
 *
 * 浏览器拿到的每条榜都已经过宿主解析：`resolved` 是实际要订阅的场景/dataset，
 * `minIntervalMs` 是有效轮询下限。客户端不自己解析场景，也不猜可用性。
 *
 * @module dsh-invest-home/host/ranking-dataset
 */

import type {
  DatasetProvider,
  DatasetReadContext,
  DatasetSubscription,
  DatasetSubscribeContext,
  SceneDeclaration,
} from 'dsh-invest';
import {
  HOME_RANKING_SEED,
  RANKING_CATEGORIES,
  RANKING_DATASET_ID,
  RANKING_SCENE_VERSION,
  rankingSceneTitle,
  type HomeRankingView,
} from '../shared/rankings.ts';
import type { InvestHomeRankingsService } from './ranking-catalog.ts';

/** 控制 dataset 的载荷。 */
export interface RankingCatalogPayload {
  readonly entries: readonly HomeRankingView[];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function rowsAt(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.split('.')) {
    const record = asRecord(current);
    if (record === undefined) return undefined;
    current = record[part];
  }
  return current;
}

/**
 * 把榜单服务投影成控制 dataset。
 * @param service - 榜单服务。
 * @returns provider。
 */
export function createRankingDataset(service: InvestHomeRankingsService): DatasetProvider {
  return {
    id: RANKING_DATASET_ID,
    plugin: 'dsh-invest-home',
    title: { zh: '榜单目录', en: 'Ranking catalog' },
    description: {
      zh: '榜单的解析后订阅身份、可用性与刷新下限；控制数据',
      en: 'Resolved ranking sources, availability and refresh floors; control data',
    },
    control: true,
    minIntervalMs: 0,
    cacheTtlMs: 0,

    async read(_ctx: DatasetReadContext): Promise<RankingCatalogPayload> {
      return { entries: service.views() };
    },

    subscribe(ctx: DatasetSubscribeContext, emit: (data: unknown) => void): DatasetSubscription {
      let stopped = false;
      let last = '';
      const push = (force = false): void => {
        if (stopped) return;
        const payload = { entries: service.views() } satisfies RankingCatalogPayload;
        const next = JSON.stringify(payload);
        if (!force && next === last) return;
        last = next;
        emit(payload);
      };
      const off = service.subscribe(() => push());
      // 场景/dataset 注册没有订阅面；榜单依赖的 provider 可能晚于首帧，短轮询补齐。
      const timer = setInterval(() => push(), 2_000);
      const stop = (): void => {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        off();
        ctx.signal.removeEventListener('abort', stop);
      };
      ctx.signal.addEventListener('abort', stop, { once: true });
      if (ctx.signal.aborted) {
        stop();
        return { stop };
      }
      push(true);
      return { stop };
    },
  };
}

/**
 * 内置榜的场景声明。
 * @param seed - 内置目录。
 * @returns 场景声明。
 */
export function rankingScenes(seed = HOME_RANKING_SEED): readonly SceneDeclaration[] {
  const categoryLabels = new Map(RANKING_CATEGORIES.map((one) => [one.id, one.label]));
  const scenes: SceneDeclaration[] = [];
  for (const entry of seed) {
    const scene = entry.dataset.scene;
    if (scene === undefined) continue;
    scenes.push({
      id: scene,
      version: RANKING_SCENE_VERSION,
      title: rankingSceneTitle(categoryLabels.get(entry.category), entry.label),
      validate: (data) => {
        const rows = rowsAt(data, entry.itemsPath);
        return Array.isArray(rows) ? true : `榜单载荷缺少 ${entry.itemsPath} 数组`;
      },
      ...(entry.sceneOrder === undefined ? {} : { order: entry.sceneOrder }),
    });
  }
  return scenes;
}
