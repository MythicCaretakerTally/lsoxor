// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的语法与目录行的收窄。
 *
 * ticker **就是上游的原生写法**(`AAPL.US` / `00700.HK` / `600519.SH` /
 * `7203.JP` / `INFY.IN` / `005930.KS` / `2330.TW` / `BTCUSDT` / `EURUSD`):
 * 目录产出什么、`matches` 认什么、打上游时用什么,是同一个字符串。
 *
 * @module dsh-invest-provider-infoway/host/symbol
 */

import type { SymbolRow } from 'dsh-invest';
import type { MarketSpec, VenueSpec } from '../shared/markets.ts';
import { textOf } from './parse.ts';

/** 这个 venue 的哪个市场认这只标的。 */
export function marketOf(spec: VenueSpec, symbol: string): MarketSpec | undefined {
  return spec.markets.find((market) => market.matches(symbol));
}

/** 纯谓词:这个字符串是不是本 venue 的标的。 */
export function accepts(spec: VenueSpec, symbol: string): boolean {
  return symbol.trim() !== '' && marketOf(spec, symbol.trim()) !== undefined;
}

/** 名字的三个候选(简繁/当地语言),取第一个非空的。 */
function nameOf(row: Readonly<Record<string, unknown>>): string | undefined {
  return textOf(row['name_cn'])
    ?? textOf(row['name_en'])
    ?? textOf(row['name_hk'])
    ?? textOf(row['name_local']);
}

/**
 * 一行产品列表 → 宿主的标的一行。
 *
 * 坏行(缺 `symbol`)只丢那一行:一个没有代码的条目不该让整份目录失败。
 * `type` 用粗粒度词;股票列表里 `index: true` 的行标成 `index`,选择器据此
 * 区分指数与个股。
 *
 * @param row - `/basic/symbols` 的一行。
 * @param rowType - 这个市场的粗粒度类型(`stock` / `crypto` / `perp` / `fx`)。
 * @returns 标的行;缺代码时 undefined。
 */
export function symbolRowOf(row: Readonly<Record<string, unknown>>, rowType: string): SymbolRow | undefined {
  const ticker = textOf(row['symbol']);
  if (ticker === undefined) return undefined;
  const description = nameOf(row);
  const isIndex = rowType === 'stock' && row['index'] === true;
  return {
    ticker,
    ...(description === undefined ? {} : { description }),
    type: isIndex ? 'index' : rowType,
  };
}
