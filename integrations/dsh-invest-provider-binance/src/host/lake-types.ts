// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情湖驱动需要的类型与纯函数副本。
 *
 * 核心的 `BarSource` 契约会通过 `import type` 进来(擦除);但 `bar()` /
 * `TF_MS` / `instrumentFileOf()` 是**值**,不能运行期 import 核心 —— 那会把核心
 * 打进本包产物。它们很短、且被测试钉住,所以这里保留一份本地实现。
 *
 * @module dsh-invest-provider-binance/host/lake-types
 */

import type { Bar, InstrumentFile, Timeframe } from 'dsh-invest';

export type { Bar, Timeframe };

/** 周期毫秒数。 */
export const TF_MS: Readonly<Record<string, number>> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '8h': 28_800_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
};

/** 有限正毫秒时间戳;非正/非数抛错。核心的 `EpochMs` 是 branded number,这里只做一次断言。 */
function epochMs(value: number): Bar['eventTime'] {
  if (!Number.isFinite(value) || value <= 0) throw new TypeError(`不是合法时间戳:${String(value)}`);
  return Math.floor(value) as unknown as Bar['eventTime'];
}

/** 造一根 Bar。 */
export function bar(
  eventTime: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume?: number,
  amount?: number,
  openInterest?: number,
): Bar {
  return {
    eventTime: epochMs(eventTime),
    open,
    high,
    low,
    close,
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { amount }),
    ...(openInterest === undefined ? {} : { openInterest }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalNumber(record: Record<string, unknown>, name: string): number | undefined | null {
  const value = record[name];
  if (value === undefined) return undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * 结构校验 `instrument.json`;失败返回 `undefined`。
 *
 * 与核心 `instrumentFileOf` 同一份判据(逐字段)。驱动只产出这一种形状,
 * 校验放在这里是为了让「上游换了字段」在写盘前就被挡住。
 */
export function instrumentFileOf(raw: unknown): InstrumentFile | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw['schemaVersion'] !== 1) return undefined;
  for (const key of ['venue', 'marketType', 'symbol', 'status']) {
    if (typeof raw[key] !== 'string' || raw[key] === '') return undefined;
  }
  if (!Array.isArray(raw['listings'])) return undefined;
  const listings: { validFrom: number; validTo?: number }[] = [];
  for (const item of raw['listings']) {
    if (!isRecord(item) || typeof item['validFrom'] !== 'number') return undefined;
    const validTo = item['validTo'];
    if (validTo !== undefined && typeof validTo !== 'number') return undefined;
    listings.push({ validFrom: item['validFrom'], ...(validTo === undefined ? {} : { validTo }) });
  }
  if (listings.length === 0) return undefined;

  const numbers: Record<string, number | undefined> = {};
  for (const name of ['tickSize', 'stepSize', 'minQty', 'minNotional', 'pricePrecision', 'quantityPrecision', 'contractSize', 'listedAt']) {
    const value = optionalNumber(raw, name);
    if (value === null) return undefined;
    if (value !== undefined) numbers[name] = value;
  }

  return {
    schemaVersion: 1,
    venue: raw['venue'] as string,
    marketType: raw['marketType'] as string,
    symbol: raw['symbol'] as string,
    status: raw['status'] as string,
    ...numbers,
    listings,
    ...(Array.isArray(raw['adjustments'])
      ? { adjustments: raw['adjustments'].filter(isRecord) as Record<string, unknown>[] }
      : {}),
  } as InstrumentFile;
}

/** 周期毫秒数；调用方只传自己声明的周期。 */
export function timeframeMs(timeframe: string): number {
  const ms = TF_MS[timeframe];
  if (ms === undefined) throw new TypeError(`未知周期:${timeframe}`);
  return ms;
}
