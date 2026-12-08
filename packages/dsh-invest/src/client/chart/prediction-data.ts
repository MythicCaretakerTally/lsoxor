/**
 * 预测市场的目录行：按标的所在事件读一次。
 *
 * 图表只需要「同一个事件的其它 outcome」，不需要整个 venue 的目录。宿主按
 * `venue:ticker` 找到事件，再回该事件的全部行（事件字段缺席时退到同一 question）。
 *
 * @module dsh-invest/client/chart/prediction-data
 */

import { withSessionHeader } from '../session.ts';
import type { PredictionSymbolRow } from './prediction-view.ts';

/**
 * 读一个标的同事件（或同 question）的目录行。
 * @param venue - venue id。
 * @param ticker - 源侧 ticker（不带 venue 前缀）。
 * @param market - 规范市场键；多市场 venue 用它缩小范围。
 * @returns 目录行；宿主不认识这个标的时为空数组。
 */
export async function loadPredictionRows(
  venue: string,
  ticker: string,
  market?: string,
): Promise<readonly PredictionSymbolRow[]> {
  const query = new URLSearchParams({ venue, ticker });
  if (market !== undefined) query.set('market', market);
  const response = await fetch(`/dsh-invest/catalog/event?${query.toString()}`, {
    headers: withSessionHeader({ accept: 'application/json' }),
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`读取同事件 outcome 失败(HTTP ${response.status})`);
  const payload = await response.json() as { rows?: unknown };
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const out: PredictionSymbolRow[] = [];
  for (const raw of rows) {
    if (typeof raw !== 'object' || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const rowTicker = typeof row['ticker'] === 'string' ? row['ticker'].trim() : '';
    if (rowTicker === '') continue;
    out.push({
      ticker: rowTicker,
      ...(typeof row['description'] === 'string' ? { description: row['description'] } : {}),
      ...(typeof row['type'] === 'string' ? { type: row['type'] } : {}),
      ...(typeof row['price'] === 'number' ? { price: row['price'] } : {}),
      ...(typeof row['eventId'] === 'string' ? { eventId: row['eventId'] } : {}),
      ...(typeof row['eventTitle'] === 'string' ? { eventTitle: row['eventTitle'] } : {}),
      ...(typeof row['outcomeIndex'] === 'number' ? { outcomeIndex: row['outcomeIndex'] } : {}),
    });
  }
  return out;
}
