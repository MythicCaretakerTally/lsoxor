// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把多份目录贡献合并成一份可提交的行集。
 *
 * primary 决定行集；overlay 只能补空字段，默认不引入 primary 没有的 ticker。
 *
 * @module dsh-invest/host/catalog/merge
 */

import type {
  CatalogContributor,
  CatalogField,
  CatalogRow,
  CatalogSlotDecl,
} from '../../shared/invest/catalog.ts';

/** 一个源的贡献。 */
export interface CatalogContribution {
  readonly source: string;
  readonly rows: readonly CatalogRow[];
  readonly asOf: number;
}

/** 合并后的行集。 */
export interface PreparedCatalog {
  readonly rows: readonly CatalogRow[];
  readonly contributors: readonly CatalogContributor[];
  readonly missing: readonly CatalogField[];
}

/** 字段是否为空。 */
function empty(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/** 读一个字段。 */
function fieldOf(row: CatalogRow, field: CatalogField): unknown {
  switch (field) {
    case 'ticker': return row.ticker;
    case 'name': return row.name;
    case 'description': return row.description;
    case 'base': return row.base;
    case 'quote': return row.quote;
    case 'assetClass': return row.assetClass;
    case 'type': return row.type;
    case 'status': return row.status;
    case 'mintick': return row.mintick;
    case 'price': return row.price;
    case 'marketCap': return row.marketCap;
    case 'floatMarketCap': return row.floatMarketCap;
    case 'turnover': return row.turnover;
    case 'volume': return row.volume;
    case 'changePct': return row.changePct;
    case 'event': return row.eventId;
    default: return undefined;
  }
}

/** 写一个字段（只补空）。 */
function fill(row: CatalogRow, field: CatalogField, from: CatalogRow): CatalogRow {
  if (!empty(fieldOf(row, field)) || empty(fieldOf(from, field))) return row;
  switch (field) {
    case 'name': return { ...row, name: from.name };
    case 'description': return { ...row, description: from.description };
    case 'base': return { ...row, base: from.base };
    case 'quote': return { ...row, quote: from.quote };
    case 'type': return { ...row, type: from.type };
    case 'status': return { ...row, status: from.status };
    case 'mintick': return { ...row, mintick: from.mintick };
    case 'price': return { ...row, price: from.price };
    case 'marketCap': return { ...row, marketCap: from.marketCap };
    case 'floatMarketCap': return { ...row, floatMarketCap: from.floatMarketCap };
    case 'turnover': return { ...row, turnover: from.turnover };
    case 'volume': return { ...row, volume: from.volume };
    case 'changePct': return { ...row, changePct: from.changePct };
    case 'event': return { ...row, eventId: from.eventId, eventTitle: from.eventTitle };
    default: return row;
  }
}

/**
 * 合并贡献。
 * @param slot - slot 声明。
 * @param contributions - primary 在前。
 * @returns 可提交的行集；primary 为空时返回空。
 */
export function prepareCatalog(
  slot: CatalogSlotDecl,
  contributions: readonly CatalogContribution[],
): PreparedCatalog {
  const primary = contributions[0];
  if (primary === undefined || primary.rows.length === 0) {
    return { rows: [], contributors: [], missing: slot.needs };
  }
  const sourceRows = new Map<string, Map<string, CatalogRow>>();
  for (const contribution of contributions) {
    sourceRows.set(contribution.source, new Map(contribution.rows.map((row) => [row.ticker, row])));
  }
  let rows = primary.rows.map((row) => ({ ...row }));
  if (slot.merge.mode === 'overlay') {
    const byTicker = new Map(rows.map((row, index) => [row.ticker, index]));
    for (const [fieldText, order] of Object.entries(slot.merge.fieldOrder)) {
      const field = fieldText as CatalogField;
      for (const source of order ?? []) {
        const contribution = sourceRows.get(source);
        if (contribution === undefined) continue;
        for (const row of rows) {
          const candidate = contribution.get(row.ticker);
          if (candidate !== undefined) {
            const index = byTicker.get(row.ticker)!;
            rows[index] = fill(rows[index]!, field, candidate);
          }
        }
      }
    }
    if (slot.merge.allowAdd === true) {
      for (const contribution of contributions.slice(1)) {
        for (const row of contribution.rows) {
          if (byTicker.has(row.ticker)) continue;
          byTicker.set(row.ticker, rows.length);
          rows.push({ ...row });
        }
      }
    }
    rows = rows.sort((left, right) => (left.ticker < right.ticker ? -1 : left.ticker > right.ticker ? 1 : 0));
  }
  const missing = slot.needs.filter((field) =>
    rows.every((row) => empty(fieldOf(row, field))));
  const contributors: CatalogContributor[] = contributions.map((contribution) => ({
    source: contribution.source,
    rows: contribution.rows.length,
    asOf: contribution.asOf,
  }));
  return { rows, contributors, missing };
}
