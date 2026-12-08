// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 永续的**线上**资金费历史。
 *
 * paper 的成交价已经改成线上；资金费也必须同源，否则「没下载过资金费」的
 * paper 永续会系统性少算/多算持仓成本。湖里的 funding 序列只服务 replay。
 *
 * 两条公开端点：
 *  - USDⓈ-M：`GET https://fapi.binance.com/fapi/v1/fundingRate`
 *  - COIN-M：`GET https://dapi.binance.com/dapi/v1/fundingRate`
 *
 * 返回字段两边一致（`fundingTime` / `fundingRate` / 可选 `markPrice`），所以解析
 * 复用湖驱动里的同一份 `toFundingRecord`：线上与湖不会各写一套数字口径。
 *
 * @module dsh-invest-provider-binance/host/binance-online-funding
 */

import type { EgressFetch, PaperFundingRecord } from 'dsh-invest';
import { toFundingRecord } from './binance-usdm-funding.ts';

/** 两条永续市场的线上资金费端点。 */
export type BinanceFundingKind = 'usdm' | 'coinm';

const BASES: Readonly<Record<BinanceFundingKind, { readonly base: string; readonly prefix: string }>> = {
  usdm: { base: 'https://fapi.binance.com', prefix: 'fapi' },
  coinm: { base: 'https://dapi.binance.com', prefix: 'dapi' },
};

/** 单次请求上限；Binance 两边的硬上限都是 1000。 */
const MAX_LIMIT = 1_000;

/**
 * 资金费历史 URL。
 * @param kind - USDⓈ-M 或 COIN-M。
 * @param symbol - 交易所侧 symbol（`BTCUSDT` / `BTCUSD_PERP`）。
 * @param from - 起点（毫秒，含）。
 * @param to - 终点（毫秒，含）。
 * @param limit - 条数上限。
 * @returns 请求 URL。
 */
export function onlineFundingUrl(
  kind: BinanceFundingKind,
  symbol: string,
  from: number,
  to: number,
  limit = MAX_LIMIT,
): string {
  const target = BASES[kind];
  const params = new URLSearchParams({
    symbol,
    startTime: String(Math.floor(from)),
    endTime: String(Math.floor(to)),
    limit: String(Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)))),
  });
  return `${target.base}/${target.prefix}/v1/fundingRate?${params.toString()}`;
}

/** 一次线上读取的依赖。 */
export interface BinanceOnlineFundingOptions {
  /** 出站面（每次现取，代理设置随时会改）。 */
  readonly egress: () => Promise<EgressFetch>;
  readonly kind: BinanceFundingKind;
  /** 诊断出口；HTTP/解析失败只报一次。 */
  readonly warn?: (message: string) => void;
}

/**
 * 造一个线上资金费读取器。
 *
 * 失败返回 `undefined`：由执行器决定「保留游标、下次重试」，而不是把空数组当成
 * 「这段没有结算」——那会永久吞掉一笔资金费记录。
 * @param options - 出站面、市场与诊断出口。
 * @returns `(symbol, from, to) => records | undefined`。
 */
export function createBinanceOnlineFunding(
  options: BinanceOnlineFundingOptions,
): (symbol: string, from: number, to: number) => Promise<readonly PaperFundingRecord[] | undefined> {
  let warned = false;
  return async (symbol, from, to) => {
    if (!(to > from)) return [];
    try {
      const egress = await options.egress();
      const response = await egress(onlineFundingUrl(options.kind, symbol, from, to));
      if (!response.ok) {
        if (!warned) {
          warned = true;
          options.warn?.(`[binance-paper] 资金费线上读取失败（HTTP ${response.status}）；保留游标待重试`);
        }
        return undefined;
      }
      const body = await response.json();
      if (!Array.isArray(body)) {
        if (!warned) {
          warned = true;
          options.warn?.('[binance-paper] 资金费线上响应不是数组；保留游标待重试');
        }
        return undefined;
      }
      const records: PaperFundingRecord[] = [];
      for (const row of body) {
        const record = toFundingRecord(row);
        if (record === undefined) continue;
        // 上游的区间是闭区间；再按本地游标夹一次，避免未来/区间外记录混进来。
        if (record.eventTime < from || record.eventTime > to) continue;
        records.push({
          at: record.eventTime,
          rate: record.fundingRate,
          ...(record.markPrice === undefined ? {} : { markPrice: record.markPrice }),
        });
      }
      return records.sort((left, right) => left.at - right.at);
    } catch (error) {
      if (!warned) {
        warned = true;
        options.warn?.(`[binance-paper] 资金费线上读取失败；保留游标待重试：${error instanceof Error ? error.message : String(error)}`);
      }
      return undefined;
    }
  };
}
