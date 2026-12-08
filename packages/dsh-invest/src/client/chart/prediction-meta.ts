// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 预测市场的结算事实。
 *
 * 目录行只带问题/价格/事件，不带结算时间；这里读 provider 的 profile 段里的
 * 结构化 `prediction` 字段，面板倒计时和图上结算标记共用同一份。
 *
 * @module dsh-invest/client/chart/prediction-meta
 */

import { createDetailApi } from '../detail-api.ts';

export interface PredictionMeta {
  /** 结算时刻（epoch ms）；上游没给日期时缺席。 */
  readonly endDate?: number;
  /** 市场已关闭（等待或已完成结算）。 */
  readonly closed: boolean;
}

export interface PredictionProfile {
  /** 事件问题；目录还没到时面板先用它。 */
  readonly title?: string;
  readonly meta?: PredictionMeta;
}

const CACHE = new Map<string, { at: number; profile: PredictionProfile }>();
const TTL_MS = 60_000;

/**
 * 读一个 outcome 的结算事实。
 * @param venue - venue id。
 * @param ticker - 源侧 ticker（不带 venue 前缀）。
 * @returns 结算事实；provider 没给或读取失败时 undefined。
 */
export async function loadPredictionProfile(
  venue: string,
  ticker: string,
): Promise<PredictionProfile> {
  const key = `${venue}\u0000${ticker}`;
  const hit = CACHE.get(key);
  if (hit !== undefined && Date.now() - hit.at < TTL_MS) return hit.profile;
  try {
    const response = await createDetailApi({ timeoutMs: 15_000 }).profile({
      venue,
      ticker,
      locale: 'en',
    });
    const profile: PredictionProfile = response.ok
      ? {
        ...(response.data.title === '' ? {} : { title: response.data.title }),
        ...(response.data.prediction === undefined ? {} : { meta: response.data.prediction }),
      }
      : {};
    CACHE.set(key, { at: Date.now(), profile });
    return profile;
  } catch {
    CACHE.set(key, { at: Date.now(), profile: {} });
    return {};
  }
}
