/**
 * 模板判定：显式 > match 链 > assetClass > venue 投影 > catalog > default。
 *
 * 纯函数 + 两个注入端口；所有外部读取都有超时，失败一律落 `default`。
 * 判定结果按 `venue:ticker` 缓存（512 条），所以反复打开同一只标的不会重复
 * 打 `/sources` 或 catalog。
 *
 * @module dsh-invest/client/instrument/resolution
 */

import type { AssetClass } from '../../shared/market/ids.ts';
import { marketOfKey, type MarketFamily, type MarketIdentity } from '../../shared/invest/identity.ts';
import { marketIdentityIn } from '../chart/venue-market.ts';
import { detailIdentityOf } from '../detail-model.ts';
import type {
  CatalogPort,
  InstrumentDetailTarget,
  InstrumentDetailTemplate,
  TemplateResolution,
  TemplateResolvedBy,
  VenueInfoPort,
} from './types.ts';

/** 一次判定的入参。 */
export interface ResolveTemplateOptions {
  readonly target: InstrumentDetailTarget;
  readonly explicit?: string;
  readonly templates: readonly InstrumentDetailTemplate[];
  readonly venueInfo?: VenueInfoPort;
  readonly catalog?: CatalogPort;
  /** 外部读取的等待上限；缺省 600ms。 */
  readonly timeoutMs?: number;
  /** 注入缓存（测试用）；`false` 关闭缓存。 */
  readonly cache?: Map<string, TemplateResolution> | false;
}

interface Facts {
  readonly assetClass?: AssetClass;
  readonly family?: string;
  readonly source: 'target' | 'venue' | 'catalog' | 'none';
}

const CACHE_LIMIT = 512;
const DEFAULT_CACHE = new Map<string, TemplateResolution>();

function cacheKey(target: InstrumentDetailTarget, templates: readonly InstrumentDetailTemplate[]): string {
  const { venue, ticker } = detailIdentityOf(target);
  // 同一标的的 hint（market/assetClass/provider）会改变匹配结果；模板表变化也要失效。
  return [
    venue,
    ticker,
    target.assetClass ?? '',
    target.market ?? '',
    target.provider ?? '',
    templates.map((template) => template.id).join(','),
  ].join('|');
}

function cacheOf(options: ResolveTemplateOptions): Map<string, TemplateResolution> | undefined {
  if (options.cache === false) return undefined;
  return options.cache ?? DEFAULT_CACHE;
}

function remember(cache: Map<string, TemplateResolution> | undefined, key: string, value: TemplateResolution): void {
  if (cache === undefined) return;
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => { resolve(undefined); }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } catch {
    return undefined;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function familyOfMarket(market: string | undefined): string | undefined {
  if (market === undefined || market.trim() === '') return undefined;
  return marketOfKey(market)?.family;
}

function familyOfVenue(info: {
  readonly marketType?: string;
  readonly markets?: readonly MarketIdentity[];
} | undefined): MarketFamily | undefined {
  if (info === undefined) return undefined;
  return marketIdentityIn(info, info.marketType)?.family ?? info.markets?.[0]?.family;
}

function buildMatches(
  template: InstrumentDetailTemplate,
  target: InstrumentDetailTarget,
  facts: Facts,
): boolean | undefined {
  const match = template.match;
  if (match === undefined) return undefined;
  const { venue } = detailIdentityOf(target);
  const declarative = match.assetClasses !== undefined || match.families !== undefined || match.venues !== undefined;
  if (match.venues !== undefined && !match.venues.includes(venue)) return false;
  if (match.assetClasses !== undefined) {
    if (facts.assetClass === undefined || !match.assetClasses.includes(facts.assetClass)) return false;
  }
  if (match.families !== undefined) {
    if (facts.family === undefined || !match.families.includes(facts.family)) return false;
  }
  const tested = match.test?.(target);
  if (tested === false) return false;
  if (tested === true) return true;
  return declarative ? true : undefined;
}

function pickMatch(
  templates: readonly InstrumentDetailTemplate[],
  target: InstrumentDetailTarget,
  facts: Facts,
): InstrumentDetailTemplate | undefined {
  const ranked = templates
    .map((template, index) => ({ template, index }))
    .filter(({ template }) => template.match !== undefined)
    .sort((left, right) => {
      const priority = (right.template.match?.priority ?? 0) - (left.template.match?.priority ?? 0);
      if (priority !== 0) return priority;
      return (left.template.order ?? 100) - (right.template.order ?? 100) || left.index - right.index;
    });
  for (const { template } of ranked) {
    if (buildMatches(template, target, facts) === true) return template;
  }
  return undefined;
}

function builtinId(facts: Facts): { id: string; resolvedBy: TemplateResolvedBy } | undefined {
  const by: TemplateResolvedBy = facts.source === 'venue' ? 'venue' : 'assetClass';
  if (facts.assetClass === 'equity') return { id: 'stock', resolvedBy: by };
  if (facts.assetClass === 'etf') return { id: 'etf', resolvedBy: by };
  if (facts.assetClass === 'index') return { id: 'index', resolvedBy: by };
  if (facts.assetClass === 'crypto') {
    if (facts.family === 'perp' || facts.family === 'future' || facts.family === 'option') {
      return { id: 'crypto-perp', resolvedBy: by };
    }
    return { id: 'crypto-spot', resolvedBy: by };
  }
  if (facts.family === 'stock') return { id: 'stock', resolvedBy: by };
  if (facts.family === 'etf') return { id: 'etf', resolvedBy: by };
  return undefined;
}

/**
 * 判定一个标的用哪个模板。
 * @param options - 目标、模板表与两个外部端口。
 * @returns 模板 id 与判定来源；永远不抛（除了模板表完全为空）。
 */
export async function resolveTemplate(options: ResolveTemplateOptions): Promise<TemplateResolution> {
  const templates = options.templates;
  const explicit = options.explicit;
  if (explicit !== undefined && templates.some((template) => template.id === explicit)) {
    return { id: explicit, resolvedBy: 'explicit' };
  }

  const cache = cacheOf(options);
  const key = cacheKey(options.target, templates);
  const cached = cache?.get(key);
  if (cached !== undefined) return cached;

  let facts: Facts = {
    ...(options.target.assetClass === undefined ? {} : { assetClass: options.target.assetClass }),
    ...(familyOfMarket(options.target.market) === undefined ? {} : { family: familyOfMarket(options.target.market)! }),
    source: 'target',
  };

  const withFacts = (result: TemplateResolution): TemplateResolution => (
    result.assetClass === undefined && facts.assetClass !== undefined
      ? { ...result, assetClass: facts.assetClass }
      : result
  );

  const firstMatch = pickMatch(templates, options.target, facts);
  if (firstMatch !== undefined) {
    const result = withFacts({ id: firstMatch.id, resolvedBy: 'match' });
    remember(cache, key, result);
    return result;
  }

  const timeoutMs = options.timeoutMs ?? 600;
  const { venue } = detailIdentityOf(options.target);
  if (facts.assetClass === undefined || facts.family === undefined) {
    const venueInfo = options.venueInfo === undefined
      ? undefined
      : await withTimeout(options.venueInfo.info(venue), timeoutMs);
    if (venueInfo !== undefined) {
      facts = {
        ...(venueInfo.assetClass === undefined ? {} : { assetClass: venueInfo.assetClass }),
        ...(familyOfVenue(venueInfo) === undefined ? {} : { family: familyOfVenue(venueInfo)! }),
        source: 'venue',
      };
    }
  }

  if (facts.assetClass === undefined) {
    const { ticker } = detailIdentityOf(options.target);
    const catalog = options.catalog === undefined
      ? undefined
      : await withTimeout(options.catalog.symbol(venue, ticker, options.target.market), timeoutMs);
    if (catalog !== undefined) {
      facts = {
        ...(catalog.assetClass === undefined ? {} : { assetClass: catalog.assetClass }),
        ...(familyOfMarket(catalog.market) === undefined ? {} : { family: familyOfMarket(catalog.market)! }),
        source: 'catalog',
      };
    }
  }

  if (facts.assetClass !== undefined || facts.family !== undefined) {
    const secondMatch = pickMatch(templates, options.target, facts);
    if (secondMatch !== undefined) {
      const result = withFacts({ id: secondMatch.id, resolvedBy: 'match' });
      remember(cache, key, result);
      return result;
    }
    const builtin = builtinId(facts);
    if (builtin !== undefined && templates.some((template) => template.id === builtin.id)) {
      const result = withFacts(builtin);
      remember(cache, key, result);
      return result;
    }
  }

  const fallback = templates.find((template) => template.id === 'default') ?? templates[0];
  if (fallback === undefined) throw new Error('详情模板: 没有注册任何模板（至少要有 default）');
  const result = withFacts({ id: fallback.id, resolvedBy: 'default' });
  remember(cache, key, result);
  return result;
}
