// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * text2sql 查询结果 → 结构化行。
 *
 * 校验与改写见 `./sqlsafe.ts`；这里只负责把 SQLite 结果行映射成目录行。
 *
 * @module dsh-invest/host/catalog/screen
 */

import { ASSET_CLASSES, type AssetClass } from '../../shared/market/ids.ts';
import {
  CATALOG_STATUSES,
  type CatalogInstrumentStatus,
  type CatalogScreenRow,
} from '../../shared/invest/catalog.ts';

/** text2sql 的一个可读失败。 */
export class CatalogScreenError extends Error {
  constructor(readonly code: 'invalid-sql', message: string) {
    super(message);
    this.name = 'CatalogScreenError';
  }
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function assetClassOf(value: unknown): AssetClass {
  const text = typeof value === 'string' ? value : '';
  return (ASSET_CLASSES as readonly string[]).includes(text) ? text as AssetClass : 'equity';
}

function statusOf(value: unknown): CatalogInstrumentStatus {
  const text = typeof value === 'string' ? value : '';
  return (CATALOG_STATUSES as readonly string[]).includes(text)
    ? text as CatalogInstrumentStatus
    : 'unknown';
}

/**
 * 一条 SQL 结果行 → {@link CatalogScreenRow}。
 * @param raw - SQLite 返回的原始行。
 * @returns 结构化行。
 */
export function screenRowOf(raw: Record<string, unknown>): CatalogScreenRow {
  const venue = textOf(raw['venue']);
  const ticker = textOf(raw['ticker']);
  if (venue === undefined || ticker === undefined) {
    throw new CatalogScreenError('invalid-sql', 'SQL 结果必须包含 venue 与 ticker 列');
  }
  const name = textOf(raw['name']) ?? textOf(raw['description']);
  const description = textOf(raw['description']);
  const base = textOf(raw['base']);
  const quote = textOf(raw['quote']);
  const type = textOf(raw['type']);
  const status = textOf(raw['status']);
  const price = numberOrUndefined(raw['price']);
  const marketCap = numberOrUndefined(raw['market_cap']);
  const floatMarketCap = numberOrUndefined(raw['float_market_cap']);
  const turnover = numberOrUndefined(raw['turnover']);
  const volume = numberOrUndefined(raw['volume']);
  const changePct = numberOrUndefined(raw['change_pct']);
  return {
    venue,
    ticker,
    market: textOf(raw['market']) ?? '',
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
    ...(base === undefined ? {} : { base }),
    ...(quote === undefined ? {} : { quote }),
    assetClass: assetClassOf(raw['asset_class']),
    ...(type === undefined ? {} : { type }),
    ...(status === undefined ? {} : { status: statusOf(status) }),
    ...(price === undefined ? {} : { price }),
    ...(marketCap === undefined ? {} : { marketCap }),
    ...(floatMarketCap === undefined ? {} : { floatMarketCap }),
    ...(turnover === undefined ? {} : { turnover }),
    ...(volume === undefined ? {} : { volume }),
    ...(changePct === undefined ? {} : { changePct }),
  };
}
