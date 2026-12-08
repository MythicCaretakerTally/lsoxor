// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页「黄金白银」的第二源：`infoway.fx` 的最近两根日线。
 *
 * 只覆盖现货金银（XAUUSD / XAGUSD）；沪金、纽约金银与场内 ETF 其余六格进
 * `unavailable` —— 首页按缺格画灰行，不把整张卡说成失败。
 *
 * @module dsh-invest-provider-infoway/host/metals
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { resolveKey, type KeySourceOptions } from './auth.ts';
import { InfowayError } from './errors.ts';
import { createInfowayHistory, type HistoryOptions } from './history.ts';
import { venueSpecOf } from '../shared/markets.ts';

/** dataset id。 */
export const INFOWAY_METALS_DATASET = 'infoway:metals';

/** 首页黄金白银的一格。 */
export interface MetalQuote {
  readonly id: 'xau' | 'xag';
  readonly price: number;
  readonly changePct: number;
}

/** 载荷。 */
export interface MetalsPayload {
  readonly quotes: readonly MetalQuote[];
  readonly unavailable: readonly string[];
}

/** 两个代码与首页 id 的对应。 */
const METALS: readonly { readonly id: 'xau' | 'xag'; readonly symbol: string }[] = [
  { id: 'xau', symbol: 'XAUUSD' },
  { id: 'xag', symbol: 'XAGUSD' },
];

/** 保留两位小数。 */
function rounded(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * 造首页黄金白银的 dataset。
 * @param options - 凭据、客户端、源站与时钟（测试注入）。
 * @returns dataset。
 */
export function createMetalsDataset(options: HistoryOptions = {}): DatasetProvider {
  const now = options.now ?? Date.now;
  const spec = venueSpecOf('infoway.fx');
  return {
    id: INFOWAY_METALS_DATASET,
    title: { zh: 'Infoway 现货金银', en: 'Infoway spot metals' },
    description: {
      zh: 'XAUUSD / XAGUSD 的最近两根日线（需 Key；只覆盖现货金银）',
      en: 'Latest two daily bars for XAUUSD and XAGUSD (key required; spot metals only)',
    },
    minIntervalMs: 60_000,
    cacheTtlMs: 60_000,
    classifyError(error) {
      if (!(error instanceof InfowayError)) return undefined;
      if (error.code === 'rate-limited' || error.code === 'not-covered') {
        return error.code;
      }
      return undefined;
    },
    async read(ctx: DatasetReadContext): Promise<MetalsPayload> {
      if (spec === undefined) throw new InfowayError('not-covered', 'Infoway 没有 fx 市场。');
      const history = createInfowayHistory(spec, options);
      const to = now();
      // 只给 to 会按「to 往前两个交易日跨度」裁窗口；周末/周一早晨会把周五那根挤掉。
      const from = to - 7 * 86_400_000;
      const settled = await Promise.allSettled(METALS.map((one) => history.fetch({
        series: { venue: spec.id, family: 'fx', symbol: one.symbol, timeframe: '1d' },
        from,
        to,
        limit: 2,
      }, ctx.port)));
      const quotes: MetalQuote[] = [];
      const unavailable: string[] = [];
      METALS.forEach((one, index) => {
        const result = settled[index];
        const bars = result?.status === 'fulfilled' ? result.value.bars : [];
        const last = bars[bars.length - 1];
        const prev = bars[bars.length - 2];
        if (last === undefined || prev === undefined || prev.close === 0) {
          unavailable.push(one.id);
          return;
        }
        quotes.push({
          id: one.id,
          price: rounded(last.close),
          changePct: rounded((last.close / prev.close - 1) * 100),
        });
      });
      if (quotes.length === 0) {
        const first = settled.find((one) => one.status === 'rejected');
        throw first?.status === 'rejected'
          ? first.reason
          : new InfowayError('upstream-error', '现货金银两个产品都没有日线。');
      }
      return { quotes, unavailable };
    },
  };
}
