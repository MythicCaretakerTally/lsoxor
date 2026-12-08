/**
 * 主流标的的展示顺序：票据默认标的与标的选择面板共用一份。
 *
 * 只服务排序；不在表里的标的按代码/名称排在后面。
 *
 * @module dsh-invest/client/market-majors
 */

/** 加密里交易者最先看这几只。 */
export const MAJOR_BASES: readonly string[] = [
  'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'AVAX', 'LINK', 'LTC',
  'DOT', 'TRX', 'TON', 'SUI', 'HBAR', 'BCH', 'NEAR', 'UNI', 'APT', 'FIL',
  'ATOM', 'ARB', 'OP', 'INJ', 'TIA',
];

/**
 * 基础资产的展示名次。
 * @param base - 基础资产（`BTC` / `600519`…）。
 * @returns 表内下标；不在表里时 `MAJOR_BASES.length`。
 */
export function majorRankOfBase(base: string): number {
  const index = MAJOR_BASES.indexOf(base.trim().toUpperCase());
  return index === -1 ? MAJOR_BASES.length : index;
}
