// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 从 venue manifest 推导 catalog slot。
 *
 * slot 是 `venue × market`；节奏、保留、字段需求都从 manifest 的资产类别、
 * 市场时钟与目录能力推导，不在 provider 里重复声明。
 *
 * @module dsh-invest/host/catalog/slots
 */

import type { MarketKey } from '../../shared/invest/identity.ts';
import { marketKey } from '../../shared/invest/identity.ts';
import { assetClassOfMarket } from '../../shared/invest/asset-class.ts';
import type {
  CatalogCadence,
  CatalogField,
  CatalogMergePolicy,
  CatalogSlotDecl,
  CatalogRetention,
} from '../../shared/invest/catalog.ts';
import { CATALOG_DEFAULT_LIMITS, catalogSlotId } from '../../shared/invest/catalog.ts';
import type { VenueManifest } from '../../shared/invest/manifest.ts';
import { periodOfTimeframes } from './clock.ts';

/** 推导参数。 */
export interface DeriveSlotOptions {
  /** manifest 是否有湖切面；有则默认 overlay。 */
  readonly hasLake?: boolean;
  /** 所有目录源都不联网（静态种子）。 */
  readonly staticSources?: boolean;
}

const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;

/** 连续市场的节奏。 */
function intervalCadence(softTtlMs: number): CatalogCadence {
  return { kind: 'interval', softTtlMs };
}

/** 默认保留：soft 的 4 倍，最多 7 天。 */
function retentionOf(softTtlMs: number): CatalogRetention {
  return {
    softTtlMs,
    hardTtlMs: Math.min(7 * DAY, Math.max(softTtlMs * 4, 48 * HOUR)),
    keepGenerations: 3,
  };
}

/** 一个市场的日更节奏；没有时钟时返回 undefined。 */
function dailyCadenceOf(
  manifest: VenueManifest,
  market: MarketKey,
): Extract<CatalogCadence, { kind: 'daily' }> | undefined {
  const decl = manifest.markets.find((one) => {
    try {
      return marketKey(one.family, one.contract) === market;
    } catch {
      return false;
    }
  });
  const clock = decl?.clock;
  if (clock === undefined || clock.sessions.length === 0) return undefined;
  // 单段 00:00–24:00 表示连续市场（外汇/加密）：没有「收盘后」可等，按 1 天间隔。
  if (
    clock.sessions.length === 1
    && clock.sessions[0]!.open === '00:00'
    && (clock.sessions[0]!.close === '24:00' || clock.sessions[0]!.close === '00:00')
  ) {
    return undefined;
  }
  const close = clock.sessions[clock.sessions.length - 1]!.close;
  return {
    kind: 'daily',
    close,
    delayMs: 15 * 60_000,
    timezone: clock.timezone,
    ...(clock.holidays === undefined ? {} : { holidays: [...clock.holidays] }),
  };
}

/**
 * 默认字段需求。
 * @param manifest - venue manifest。
 * @returns `ticker/assetClass`，声明了 names 时加 `name`。
 */
export function defaultNeedsOf(manifest: VenueManifest): readonly CatalogField[] {
  const needs: CatalogField[] = ['ticker', 'assetClass'];
  if (manifest.facets.catalog?.caps.names === true) needs.push('name');
  return needs;
}

/**
 * 一个 manifest 的全部 catalog slot。
 * @param manifest - venue manifest。
 * @param marketKeys - 已校验的 market keys。
 * @param options - 湖/静态源提示。
 * @returns 顺序与 marketKeys 一致。
 */
export function deriveCatalogSlots(
  manifest: VenueManifest,
  marketKeys: readonly MarketKey[],
  options: DeriveSlotOptions = {},
): readonly CatalogSlotDecl[] {
  const catalog = manifest.facets.catalog;
  if (catalog === undefined) return [];
  const capsMarkets = catalog.caps.markets;
  const needs = defaultNeedsOf(manifest);
  const venue = manifest.id;
  const out: CatalogSlotDecl[] = [];

  for (const market of marketKeys) {
    if (capsMarkets !== undefined && !capsMarkets.includes(market)) continue;
    const decl = manifest.markets.find((one) => {
      try {
        return marketKey(one.family, one.contract) === market;
      } catch {
        return false;
      }
    });
    if (decl === undefined) continue;

    const cadence = cadenceFor(manifest, market, options);
    const retention = cadence.kind === 'static'
      ? { ...retentionOf(DAY), keepGenerations: 3 }
      : cadence.kind === 'daily'
        ? retentionOf(DAY)
        : cadence.kind === 'interval'
          ? retentionOf(cadence.softTtlMs)
          : retentionOf(DAY);
    const caps = catalog.caps;
    const group = groupOf(manifest, decl);
    const maxGap = maxGapOf(manifest, caps.maxRefreshGapMs);
    out.push({
      id: catalogSlotId(venue, market),
      venue,
      market,
      assetClass: assetClassOfMarket(manifest, decl),
      title: {
        zh: `${manifest.display.zh} · ${decl.display.zh}`,
        en: `${manifest.display.en} · ${decl.display.en}`,
      },
      version: 1,
      needs,
      cadence,
      retention,
      merge: mergeOf(venue, market, options.hasLake === true),
      group,
      ...(caps.minRefreshIntervalMs === undefined ? {} : { minRefreshIntervalMs: caps.minRefreshIntervalMs }),
      ...(maxGap === undefined ? {} : { maxRefreshGapMs: maxGap }),
      /*
       * 预测市场是「事件全量」:一个 venue 的活跃市场就是它的全部目录,行数比
       * 交易所的现货列表高一个量级。上限按能装下全量给,不是产品层面的截断。
       */
      limits: manifest.assetClass === 'prediction'
        ? { maxRows: 1_000_000, maxBytes: 512 * 1024 * 1024, allowEmpty: true, minRows: 0 }
        : CATALOG_DEFAULT_LIMITS,
      ...(catalog.caps.timeoutMs === undefined ? {} : { timeoutMs: catalog.caps.timeoutMs }),
    });
  }
  return out;
}

/** 节奏推导：有时钟的市场跟收盘走，连续市场按资产类别给间隔。 */
function cadenceFor(
  manifest: VenueManifest,
  market: MarketKey,
  options: DeriveSlotOptions,
): CatalogCadence {
  if (options.staticSources === true) return { kind: 'static' };
  const daily = dailyCadenceOf(manifest, market);
  if (daily !== undefined) {
    const period = periodOfTimeframes(manifest.facets.history?.caps.timeframes);
    return { ...daily, period };
  }
  // 预测市场的活跃事件在盘中也变；其它连续市场按一天。
  return intervalCadence(manifest.assetClass === 'prediction' ? 6 * HOUR : DAY);
}

/** 同一上游交易所的分组；由声明覆盖或市场时钟推导。 */
function groupOf(manifest: VenueManifest, decl: VenueManifest['markets'][number]): string {
  const declared = manifest.facets.catalog?.caps.group?.trim();
  if (declared !== undefined && declared !== '') return declared;
  const clock = decl.clock;
  if (clock !== undefined && clock.sessions.length > 0) {
    const sessions = clock.sessions.map((session) => `${session.open}-${session.close}`).join(',');
    return `clock:${clock.timezone}|${sessions}`;
  }
  return `venue:${manifest.id}`;
}

/** 内容未变时的刷新上限；预测市场封在 24h。 */
function maxGapOf(manifest: VenueManifest, declared: number | undefined): number | undefined {
  if (manifest.assetClass !== 'prediction') return declared;
  const predictionCap = 24 * HOUR;
  return declared === undefined ? predictionCap : Math.min(declared, predictionCap);
}

/** 合并策略。 */
function mergeOf(
  venue: string,
  market: string,
  hasLake: boolean,
): CatalogMergePolicy {
  if (!hasLake) return { mode: 'single' };
  return {
    mode: 'overlay',
    fieldOrder: {
      status: [`lake:${venue}:${market}`],
      mintick: [`lake:${venue}:${market}`],
      name: [`provider:${venue}:${market}`],
      description: [`provider:${venue}:${market}`],
    },
    allowAdd: false,
  };
}
