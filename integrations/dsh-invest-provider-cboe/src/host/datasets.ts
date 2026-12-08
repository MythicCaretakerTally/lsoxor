// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Cboe 指数横截面 → `cboe:vix`。
 *
 * 只读 VIX / VVIX / SKEW 三份文件：它们覆盖「波动率水平 / 波动率的波动率 / 尾部偏度」
 * 三个方向，而把六个都拉一遍只是多花四倍流量。
 *
 * @module dsh-invest-provider-cboe/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DATASET_ID,
  DATASET_SYMBOLS,
  HOUR_MS,
  INDEX_LABEL,
  USER_AGENT,
  historyUrl,
  type DatasetIndex,
} from '../shared/descriptor.ts';
import type { IndexQuote, VixPayload } from '../shared/datasets.ts';
import { orderRows, parseCboeCsv, type CboeRow } from './csv.ts';
import { CboeError } from './errors.ts';

/** 收掉浮点尾巴：`26.8 - 28.29` 不该变成 `-1.490000000000002`。 */
function round(value: number): number {
  const rounded = Math.round(value * 1e4) / 1e4;
  return rounded === 0 ? 0 : rounded;
}

/** `00:00 UTC` 的 epoch ms → `YYYY-MM-DD`。 */
function isoDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * 把三份序列折成最新截面。
 * @param series - 每个指数的升序、去重后的行。
 * @returns 载荷。
 * @throws CboeError 三份文件都没有数据行时 `upstream-error`。
 */
export function vixPayload(
  series: ReadonlyMap<DatasetIndex, readonly CboeRow[]>,
): VixPayload {
  const indices: IndexQuote[] = [];
  let asOf: number | undefined;

  for (const symbol of DATASET_SYMBOLS) {
    const rows = series.get(symbol) ?? [];
    const latest = rows[rows.length - 1];
    if (latest === undefined) continue;
    asOf = asOf === undefined ? latest.time : Math.max(asOf, latest.time);

    /** 相对第 `back` 个交易日前收盘的差值；序列不够长就没有这一档。 */
    const change = (back: number): number | undefined => {
      const previous = rows[rows.length - 1 - back];
      return previous === undefined ? undefined : round(latest.close - previous.close);
    };
    const change1d = change(1);
    const change5d = change(5);
    const change20d = change(20);
    indices.push({
      symbol,
      label: INDEX_LABEL[symbol].en,
      close: round(latest.close),
      ...(change1d === undefined ? {} : { change1d }),
      ...(change5d === undefined ? {} : { change5d }),
      ...(change20d === undefined ? {} : { change20d }),
    });
  }

  if (asOf === undefined) {
    throw new CboeError('upstream-error', 'Cboe 的三份 CSV 都没有数据行。');
  }
  return { asOfDate: isoDay(asOf), indices };
}

/**
 * 造 dataset 面。
 * @param options - 出站与源站注入（测试）。
 * @returns 只含 `cboe:vix` 的列表。
 */
export function cboeDatasets(
  options: { readonly fetch?: EgressPort['fetchJson']; readonly base?: string } = {},
): readonly DatasetProvider[] {
  const fetchJson = options.fetch;

  const vix: DatasetProvider = {
    id: DATASET_ID,
    title: { zh: 'Cboe 波动率指数', en: 'Cboe volatility indices' },
    description: {
      zh: 'VIX / VVIX / SKEW 的最新收盘与 1 / 5 / 20 个交易日变化',
      en: 'Latest close and 1/5/20-session changes for VIX, VVIX and SKEW',
    },
    minIntervalMs: HOUR_MS,
    cacheTtlMs: HOUR_MS,

    async read(ctx) {
      const read = fetchJson ?? ctx.port.fetchJson;
      const responses = await Promise.all(DATASET_SYMBOLS.map((symbol) => read(
        historyUrl(symbol, options.base),
        { headers: { 'user-agent': USER_AGENT } },
      )));

      const series = new Map<DatasetIndex, readonly CboeRow[]>();
      for (let index = 0; index < DATASET_SYMBOLS.length; index += 1) {
        const symbol = DATASET_SYMBOLS[index]!;
        const response = responses[index]!;
        if (response.status === 429) {
          throw new CboeError('rate-limited', 'Cboe 限流（HTTP 429），请稍后再读。');
        }
        if (response.status < 200 || response.status >= 300) {
          throw new CboeError('upstream-error', `Cboe ${symbol}_History.csv 返回 HTTP ${response.status}`);
        }
        const rows = parseCboeCsv(response.body);
        if (rows === undefined) {
          throw new CboeError('upstream-error', `Cboe ${symbol}_History.csv 的 CSV 形状不认识。`);
        }
        series.set(symbol, orderRows(rows));
      }
      return vixPayload(series);
    },

    classifyError(error) {
      return error instanceof CboeError ? error.code : undefined;
    },
  };

  return [vix];
}
