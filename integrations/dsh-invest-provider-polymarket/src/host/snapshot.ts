// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 24 小时快照:自选的列。
 *
 * 与目录共用同一次 Gamma 读取(同一组市场、同一组 ticker),所以自选里的标的
 * 与图表选择器里的标的永远是同一批 —— 两处各读一份会漂成两个集合。
 *
 * `changePct` 的口径:上游只给 `oneDayPriceChange`(YES 价的绝对差),换算成百分数
 * 需要前值;前值 ≤ 0 时不给数,而不是拿 0 除。NO 那一侧不给 `changePct` ——
 * 直接套用会得到反向的涨跌。
 *
 * @module dsh-invest-provider-polymarket/host/snapshot
 */

import type { EgressPort, SnapshotFacet, SnapshotTicker } from 'dsh-invest';
import { MARKET_KEY } from '../shared/descriptor.ts';
import { fetchMarketRows, type CatalogOptions } from './catalog.ts';
import { classifyPolymarketError } from './errors.ts';

/** 快照的构造参数。 */
export interface SnapshotOptions extends CatalogOptions {
  /** 时钟;测试注入固定值。 */
  readonly now?: () => number;
}

/**
 * 快照切面。
 * @param options - origin、页数与时钟。
 * @returns `snapshot` 切面。
 */
export function createPolymarketSnapshot(options: SnapshotOptions = {}): SnapshotFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: { markets: [MARKET_KEY] },
    async read(port: EgressPort) {
      const rows = await fetchMarketRows(port, options);
      const tickers: SnapshotTicker[] = [];
      for (const row of rows) {
        // 没有价格的行仍然在目录里(市场存在),但快照列没有可显示的数。
        if (row.price === undefined) continue;
        tickers.push({
          ticker: row.ticker,
          price: row.price,
          ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
          ...(row.quoteVolume === undefined ? {} : { quoteVolume: row.quoteVolume }),
        });
      }
      return { tickers, asOf: now() };
    },
    classifyError: classifyPolymarketError,
  };
}
