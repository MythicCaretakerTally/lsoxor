/**
 * 订阅宿主投影的榜单目录（解析后的订阅身份、可用性与刷新下限）。
 *
 * 控制 dataset 第一帧之前返回空表；页面退回客户端描述符里的 dataset，不空白。
 *
 * @module dsh-invest-home/client/rankings/views
 */

import { useEffect, useState } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { RANKING_DATASET_ID, type HomeRankingView } from '../../shared/rankings.ts';
import { parseRankingViews } from './read.ts';

/**
 * 订阅榜单目录。
 * @param data - 浏览器数据面；缺席时返回空表。
 * @returns id → 宿主视图。
 */
export function useRankingViews(
  data: InvestDataApi | undefined,
  active: boolean,
): ReadonlyMap<string, HomeRankingView> {
  const [views, setViews] = useState<ReadonlyMap<string, HomeRankingView>>(() => new Map());
  useEffect(() => {
    if (data === undefined || !active) return undefined;
    let stopped = false;
    let off: (() => void) | undefined;
    try {
      off = data.subscribe(
        RANKING_DATASET_ID,
        {},
        (event: { readonly data: unknown }) => {
          if (stopped) return;
          setViews(parseRankingViews(event.data));
        },
        () => { if (!stopped) setViews(new Map()); },
      );
    } catch {
      setViews(new Map());
    }
    return () => {
      stopped = true;
      off?.();
    };
  }, [data, active]);
  return views;
}
