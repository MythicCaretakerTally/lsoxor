// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页行 → 打开详情的结构化目标。
 *
 * 行情页对 A 股统一用腾讯的 K 线，板块/指数有各自的模板；这层把「行」与
 * 「打开策略」放在一起，行创建时算一次，点击只传目标。
 *
 * @module dsh-invest-market/client/instrument-target
 */

import type { OpenInstrumentTarget } from './types.ts';

/** 一行 A 股/指数所需的字段。 */
export interface AShareTargetRow {
  readonly ticker: string;
  readonly name: string;
  readonly price?: number;
  readonly changePct?: number;
}

/** 一行板块所需的字段。 */
export interface BoardTargetRow {
  readonly code: string;
  readonly name: string;
  readonly price?: number;
  readonly changePct?: number;
}

/**
 * A 股个股 → 腾讯个股模板。
 * @param row - 行的代码/名称/可选报价。
 * @returns 结构化目标；不是 6 位代码时 undefined。
 */
export function aShareStockTargetOf(row: AShareTargetRow): OpenInstrumentTarget | undefined {
  if (!/^\d{6}$/.test(row.ticker)) return undefined;
  return {
    venue: 'tencent',
    ticker: row.ticker,
    template: 'stock',
    name: row.name,
    ...(row.price === undefined ? {} : { price: row.price }),
    ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
  };
}

/**
 * 东财板块代码 → 板块模板。
 * @param row - 行的代码/名称/可选报价。
 * @returns 结构化目标；不是 `BKxxxx` 时 undefined。
 */
export function boardTargetOf(row: BoardTargetRow): OpenInstrumentTarget | undefined {
  if (!/^BK\d{4}$/i.test(row.code)) return undefined;
  return {
    venue: 'eastmoney.board',
    ticker: row.code.toUpperCase(),
    template: 'market:board',
    assetClass: 'index',
    name: row.name,
    ...(row.price === undefined ? {} : { price: row.price }),
    ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
  };
}

/**
 * 指数 ticker → 腾讯指数模板。
 * @param ticker - 指数源侧 ticker（`sh000001` / `sz399001`）。
 * @param name - 显示名。
 * @returns 结构化目标。
 */
export function indexTargetOf(ticker: string, name: string): OpenInstrumentTarget {
  return {
    venue: 'tencent.index',
    ticker,
    template: 'index',
    assetClass: 'index',
    name,
  };
}
