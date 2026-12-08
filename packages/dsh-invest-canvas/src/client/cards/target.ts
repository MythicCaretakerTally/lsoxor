// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * K 线卡标的的**唯一边界**。
 *
 * 卡片配置里只存结构化 {@link CanvasOpenTarget};`VENUE[:MARKET]:TICKER` 串只活在
 * 编辑框的草稿里,用户按「应用」的那一刻由 {@link parseOpenTarget} 解析一次。展示、
 * 报价与打开详情都从 target 读,不再反解任何字符串 —— 旧文档的 `instrumentId`
 * 因此自然失效。
 *
 * @module dsh-invest-canvas/client/cards/target
 */

import { instrumentSymbolOf, parseInstrumentRef } from 'dsh-invest/identity';
import type { CanvasKlineCardConfig, CanvasOpenTarget } from '../card-contract.ts';

/**
 * 用户手输的 `VENUE[:MARKET]:TICKER` → 结构化目标。
 *
 * **这是本包唯一允许调 `parseInstrumentRef` 的地方。** 空串与解析不了的输入都
 * 返回 undefined(卡片据此回到「未设置」),不拿裸 ticker 兜底:没有 venue 的
 * 目标既打不开详情,也订阅不到报价。
 * @param raw - 编辑框里的草稿。
 * @returns 结构化目标;输入为空或不合法时 undefined。
 */
export function parseOpenTarget(raw: string): CanvasOpenTarget | undefined {
  const text = raw.trim();
  if (text === '') return undefined;
  const ref = parseInstrumentRef(text);
  if (ref === undefined) return undefined;
  return {
    venue: ref.venue,
    ticker: ref.ticker,
    ...(ref.market === undefined ? {} : { market: ref.market }),
  };
}

/**
 * 读配置里已经存好的 target(只校验形状,不解析串)。
 * @param value - `card.config.target`。
 * @returns 结构化目标;缺席/形状不符时 undefined。
 */
export function openTargetOf(value: unknown): CanvasOpenTarget | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const venue = record['venue'];
  const ticker = record['ticker'];
  if (typeof venue !== 'string' || venue.trim() === '') return undefined;
  if (typeof ticker !== 'string' || ticker.trim() === '') return undefined;
  const market = record['market'];
  return {
    venue: venue.trim(),
    ticker: ticker.trim(),
    ...(typeof market === 'string' && market.trim() !== '' ? { market: market.trim() } : {}),
  };
}

/**
 * 结构化目标 → 编辑框回显的 `VENUE[:MARKET]:TICKER`。
 *
 * 只用于表单草稿;配置、报价与打开详情都读结构字段,不经过这个串。
 * @param target - 结构化目标。
 * @returns 编辑框里的写法。
 */
export function instrumentRefOf(target: CanvasOpenTarget): string {
  return instrumentSymbolOf({
    venue: target.venue,
    ticker: target.ticker,
    ...(target.market === undefined || target.market === '' ? {} : { market: target.market }),
  });
}

/**
 * 读 K 线卡的配置。
 * @param config - `card.config`(磁盘上的任意 JSON)。
 * @returns 结构化配置;缺 timeframe 时按 `1d`。
 */
export function klineConfigOf(config: Readonly<Record<string, unknown>>): CanvasKlineCardConfig {
  const target = openTargetOf(config['target']);
  const raw = config['timeframe'];
  return {
    ...(target === undefined ? {} : { target }),
    timeframe: typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : '1d',
  };
}
