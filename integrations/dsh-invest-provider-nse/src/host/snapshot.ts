// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 24 小时截面:读最近一个交易日的全市场文件。
 *
 * 归档里没有「最新报价」接口,所以从今天往回找最近一个 200 的文件(最多看 7 天)。
 * 涨跌幅用文件里的 `PREV_CLOSE` 算,成交额是 `TURNOVER_LACS` 拉卡(1 拉卡 = 10 万卢比)。
 *
 * @module dsh-invest-provider-nse/host/snapshot
 */

import type { EgressPort, SnapshotFacet, SnapshotPage, SnapshotTicker } from 'dsh-invest';
import { isWeekend, istDateOf, previousDate } from '../shared/descriptor.ts';
import { createDayFiles, type DayFiles } from './days.ts';
import { NseError, classifyNseError } from './errors.ts';

/** 往回最多找几天。 */
const LOOKBACK_DAYS = 7;

/** 快照的可注入面。 */
export interface SnapshotOptions {
  /** 整日文件的读取面;缺省按默认参数造一个。 */
  readonly days?: DayFiles;
  /** 时钟;测试注入。 */
  readonly now?: () => number;
}

/**
 * 造快照切面。
 * @param options - 整日文件面与时钟(测试)。
 * @returns `SnapshotFacet`。
 */
export function nseSnapshotFacet(options: SnapshotOptions = {}): SnapshotFacet {
  const days = options.days ?? createDayFiles();
  const now = options.now ?? (() => Date.now());

  return {
    caps: {},

    async read(port: EgressPort): Promise<SnapshotPage> {
      const latest = await (async (): Promise<Awaited<ReturnType<DayFiles['load']>>> => {
        let cursor = istDateOf(now());
        for (let back = 0; back < LOOKBACK_DAYS; back += 1) {
          if (!isWeekend(cursor)) {
            const rows = await days.load(cursor, port);
            if (rows !== undefined) return rows;
          }
          cursor = previousDate(cursor);
        }
        return undefined;
      })();
      if (latest === undefined) {
        throw new NseError('upstream-error', 'NSE 最近 7 天都没有全市场文件');
      }

      const tickers: SnapshotTicker[] = [];
      for (const row of latest.values()) {
        if (row.close === undefined || row.close <= 0) continue;
        const changePct = row.prevClose !== undefined && row.prevClose > 0
          ? ((row.close - row.prevClose) / row.prevClose) * 100
          : undefined;
        tickers.push({
          ticker: row.symbol,
          price: row.close,
          ...(changePct === undefined ? {} : { changePct }),
          ...(row.prevClose === undefined ? {} : { prevClose: row.prevClose }),
          ...(row.open === undefined ? {} : { open: row.open }),
          ...(row.high === undefined ? {} : { high: row.high }),
          ...(row.low === undefined ? {} : { low: row.low }),
          ...(row.volume === undefined ? {} : { volume: row.volume }),
          ...(row.turnoverLacs === undefined ? {} : { quoteVolume: row.turnoverLacs * 100_000 }),
        });
      }
      return { tickers, asOf: now() };
    },

    classifyError: classifyNseError,
  };
}
