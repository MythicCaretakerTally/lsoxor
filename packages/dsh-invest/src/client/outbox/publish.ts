// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表脚本提醒 → outbox。
 *
 * Vela 的 `alert` 事件只带脚本消息与指标名；这里把它折成一条可持久化的消息。
 * 页面还没启动 outbox（单测、精简装配）时是空操作。
 *
 * @module dsh-invest/client/outbox/publish
 */

import type { ChartInstrument } from '../../shared/document.ts';
import { OUTBOX_TITLE_MAX } from '../../shared/invest/outbox.ts';
import { outboxStore } from './singleton.ts';

/** 一条图表提醒。 */
export interface ChartAlertInput {
  /** Vela 的 alert id；用于幂等。 */
  readonly id?: string;
  readonly message: string;
  readonly title?: string;
  readonly indicator?: string;
  readonly instrument?: ChartInstrument;
  readonly symbol: string;
  readonly timeframe: string;
  readonly chartSlug?: string;
  readonly at?: number;
}

function alertKeyOf(id: string, at: number | undefined): string {
  let hash = 2_166_136_261;
  const text = `${id}:${String(at ?? 0)}`;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16_777_619);
  }
  return `chart-${(hash >>> 0).toString(36)}-${String(at ?? 0)}`;
}

function firstLine(text: string): string {
  const line = text.split(/\r?\n/)[0]?.trim() ?? '';
  return line.length > OUTBOX_TITLE_MAX ? `${line.slice(0, OUTBOX_TITLE_MAX - 1)}…` : line;
}

/**
 * 发布一条图表提醒。
 * @param input - Vela 事件与当前市场。
 */
export function publishChartAlert(input: ChartAlertInput): void {
  const store = outboxStore();
  if (!store.isStarted()) return;
  const key = input.id === undefined || input.at === undefined ? undefined : alertKeyOf(input.id, input.at);
  const title = (input.title ?? '').trim() || firstLine(input.message) || input.indicator?.trim() || 'Chart alert';
  const body = [input.indicator, `${input.symbol} ${input.timeframe}`]
    .filter((part): part is string => part !== undefined && part.trim() !== '')
    .join(' · ');
  void store.publish({
    /* 本地 id 由 alert id + 时刻决定：同一脚本提醒重复触发时宿主按 id 幂等。 */
    ...(key === undefined ? {} : { id: key }),
    kind: 'chart-alert',
    severity: 'info',
    title,
    ...(body === '' ? {} : { body }),
    ...(input.at === undefined ? {} : { at: new Date(input.at).toISOString() }),
    source: 'dsh-invest/chart',
    refs: {
      ...(input.instrument?.venue === undefined ? {} : { venue: input.instrument.venue }),
      ...(input.instrument?.ticker === undefined ? {} : { ticker: input.instrument.ticker }),
      ...(input.instrument?.market === undefined ? {} : { market: input.instrument.market }),
      ...(input.chartSlug === undefined ? {} : { chartSlug: input.chartSlug }),
    },
    ...(key === undefined ? {} : { dedupeKey: key }),
  });
}
