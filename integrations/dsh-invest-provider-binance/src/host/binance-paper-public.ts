// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * paper 执行器的**公开市场数据**面。
 *
 * paper 和 live 的价格/估值/过滤器应当来自同一批公开端点；paper 只该在撮合和
 * 账本上不同。这个模块只做三件事：
 *
 *  - `filters()`：`exchangeInfo` 的 tick/step/minQty/minNotional/contractSize；
 *  - `markPrice()`：永续的 `premiumIndex.markPrice`、现货的 `ticker/price.price`；
 *  - 失败时返回空/undefined，由执行器回落到旧路径，不伪造一个数字。
 *
 * 端点都是公开的，不需要 API Key；代理仍走宿主的 `scope.egress`。
 *
 * @module dsh-invest-provider-binance/host/binance-paper-public
 */

import type { EgressFetch, TradingAccount } from 'dsh-invest';
import { createBinanceRest, fieldNumber, symbolFiltersOf, type SymbolFilters } from './binance-rest.ts';

/** paper 的三种市场。 */
export type BinancePaperPublicKind = 'spot' | 'usdm' | 'coinm';

const BASES: Readonly<Record<BinancePaperPublicKind, string>> = {
  spot: 'https://api.binance.com',
  usdm: 'https://fapi.binance.com',
  coinm: 'https://dapi.binance.com',
};

const EXCHANGE_INFO: Readonly<Record<BinancePaperPublicKind, string>> = {
  spot: '/api/v3/exchangeInfo',
  usdm: '/fapi/v1/exchangeInfo',
  coinm: '/dapi/v1/exchangeInfo',
};

const TICKER: Readonly<Record<BinancePaperPublicKind, { readonly path: string; readonly field: string }>> = {
  spot: { path: '/api/v3/ticker/price', field: 'price' },
  usdm: { path: '/fapi/v1/premiumIndex', field: 'markPrice' },
  coinm: { path: '/dapi/v1/premiumIndex', field: 'markPrice' },
};

/** 一个不需要凭据的合成账户：`createBinanceRest` 只拿它选 origin/环境前缀。 */
const PUBLIC_ACCOUNT: TradingAccount = {
  id: 'binance-paper-public',
  label: 'Binance paper public data',
  executorId: 'paper:binance:public',
  mode: 'paper',
  defaultRiskRuleId: 'full-access',
  createdAt: 0,
  updatedAt: 0,
};

/** paper 执行器真正用到的公开数据面。 */
export interface BinancePaperPublic {
  /** 交易所过滤器；拿不到时返回空对象（调用方回退旧路径）。 */
  filters(symbol: string): Promise<SymbolFilters>;
  /** 标记价（永续）或最新价（现货）；拿不到时 undefined。 */
  markPrice(symbol: string): Promise<number | undefined>;
}

/** 构造参数。 */
export interface BinancePaperPublicOptions {
  /** 出站面（宿主按代理设置注入）。 */
  readonly egress: () => Promise<EgressFetch>;
  readonly kind: BinancePaperPublicKind;
  /** 诊断出口；每类失败只报一次，避免 paper 的 tick 循环刷屏。 */
  readonly warn?: (message: string) => void;
}

/** 过滤器里是否至少有一个对撮合/取整有意义的字段。 */
function usefulFilters(filters: SymbolFilters): boolean {
  return filters.tickSize !== undefined
    || filters.stepSize !== undefined
    || filters.marketStepSize !== undefined
    || filters.minQty !== undefined
    || filters.marketMinQty !== undefined
    || filters.minNotional !== undefined
    || filters.contractSize !== undefined;
}

/**
 * 造一个公开数据读取器。
 * @param options - 出站面、市场与诊断出口。
 * @returns `filters` 与 `markPrice`。
 */
export function createBinancePaperPublic(options: BinancePaperPublicOptions): BinancePaperPublic {
  const rest = createBinanceRest({
    fetchOf: async () => await options.egress(),
    baseUrlOf: () => BASES[options.kind],
    // 空前缀 = 不读任何环境变量；公开端点本来也不签名。
    credentialPrefixOf: () => '',
    now: () => Date.now(),
  });
  const filterCache = new Map<string, SymbolFilters>();
  let warnedFilters = false;
  let warnedMark = false;

  return {
    async filters(symbol) {
      const cached = filterCache.get(symbol);
      if (cached !== undefined) return cached;
      try {
        const body = await rest.request(PUBLIC_ACCOUNT, 'GET', EXCHANGE_INFO[options.kind], { symbol });
        const filters = symbolFiltersOf(body, symbol);
        // 空过滤器是「上游回了个空表」，不缓存：下一次 tick 还能重试。
        if (usefulFilters(filters)) filterCache.set(symbol, filters);
        return filters;
      } catch (error) {
        if (!warnedFilters) {
          warnedFilters = true;
          options.warn?.(`[binance-paper] 读取 exchangeInfo 失败，暂用旧过滤器：${error instanceof Error ? error.message : String(error)}`);
        }
        return {};
      }
    },

    async markPrice(symbol) {
      try {
        const body = await rest.request(PUBLIC_ACCOUNT, 'GET', TICKER[options.kind].path, { symbol });
        const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
        const price = fieldNumber(record, TICKER[options.kind].field);
        return price !== undefined && price > 0 ? price : undefined;
      } catch (error) {
        if (!warnedMark) {
          warnedMark = true;
          options.warn?.(`[binance-paper] 读取 mark price 失败，暂用最后一根 bar：${error instanceof Error ? error.message : String(error)}`);
        }
        return undefined;
      }
    },
  };
}
