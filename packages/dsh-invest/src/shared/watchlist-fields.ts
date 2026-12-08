// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 自选字段目录：语义字段与呈现类型；标题在界面字典里。 */
export type WatchlistFieldKind = 'price' | 'percent' | 'ratio' | 'number';

export interface WatchlistFieldDecl {
  readonly id: string;
  readonly kind: WatchlistFieldKind;
  readonly precision?: number;
}

export const WATCHLIST_FIELD_CATALOG: readonly WatchlistFieldDecl[] = [
  { id: 'open', kind: 'price' },
  { id: 'high', kind: 'price' },
  { id: 'low', kind: 'price' },
  { id: 'volume', kind: 'number' },
  { id: 'amount', kind: 'number' },
  { id: 'turnover', kind: 'percent' },
  { id: 'vr', kind: 'ratio' },
  { id: 'pe', kind: 'ratio' },
  { id: 'pe-static', kind: 'ratio' },
  { id: 'pb', kind: 'ratio' },
  { id: 'market-cap', kind: 'number' },
  { id: 'float-market-cap', kind: 'number' },
  { id: 'funding', kind: 'percent', precision: 4 },
];

export function watchlistFieldCatalog(supported: Iterable<string>): readonly WatchlistFieldDecl[] {
  const ids = new Set(supported);
  return WATCHLIST_FIELD_CATALOG.filter((field) => ids.has(field.id));
}
