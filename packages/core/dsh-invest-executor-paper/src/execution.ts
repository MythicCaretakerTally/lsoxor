/** 把 provider 明确选定的现金市场接到宿主的模拟行情和会话账本。 */
import type { ExecutionFacet, LocalizedText, PaperMarketRef } from 'dsh-invest';
import { ashareCodeOf, ashareEtfIsT0, ashareQuantityRuleOf, isChiNext, isStarMarket } from './ashare.ts';
import { createCashPaperExecutor, type CashPaperInstrumentRef, type CashPaperRules } from './cash-paper.ts';

export interface CashPaperMarket {
  readonly market: 'stock' | 'etf' | 'fx' | 'spot' | 'prediction';
  readonly currency: string;
  /** 必须返回本源可以再次读取的规范代码。无法按账户币种交易时返回 undefined。 */
  readonly tickerOf: (raw: string) => string | undefined;
  /** 只有日线的数据源需固定周期，并允许使用最近一个交易日的 bar。 */
  readonly daily?: boolean;
  readonly lotSize?: number;
  readonly maxPrice?: number;
}

/** 沪深京和港股使用模拟费率，其余市场按零费用记账。标的规格可覆盖数量步长。 */
function rulesOf(spec: CashPaperMarket): CashPaperRules {
  // 与现有港股模拟盘使用相同的默认手数和双向印花税假设。
  if (spec.currency === 'HKD' && spec.market === 'stock') {
    return {
      lotSize: spec.lotSize ?? 100, t1: false,
      fee: { commissionBps: 3, commissionMin: 5, stampDutyBps: 10, stampDutyOnSellOnly: false },
    };
  }
  if (spec.currency !== 'CNY' || (spec.market !== 'stock' && spec.market !== 'etf')) {
    return {
      lotSize: spec.lotSize ?? 1, t1: false, fee: { commissionBps: 0, commissionMin: 0 },
      maxPrice: spec.maxPrice,
    };
  }
  const common = { lotSize: 100, t1: true, priceLimitBps: 1_000 };
  if (spec.market === 'etf') {
    return {
      ...common,
      mixedSettlement: true,
      t1Of: (ref, name) => !ashareEtfIsT0(ref.code, name),
      fee: { commissionBps: 3, commissionMin: 5 },
    };
  }
  return {
    ...common,
    quantityRuleOf: (ref) => ashareQuantityRuleOf(ref.code),
    priceLimitBpsOf(ref, name) {
      if (/^(?:4|8|92)/.test(ashareCodeOf(ref.code) ?? '')) return 3_000;
      if (isStarMarket(ref.code) || isChiNext(ref.code)) return 2_000;
      return /^\*?ST/i.test(name?.trim() ?? '') ? 500 : 1_000;
    },
    priceCageBpsOf: spec.daily ? undefined : () => 200,
    fee: { commissionBps: 3, commissionMin: 5, transferBps: 0.1, stampDutyBps: 5, stampDutyOnSellOnly: true },
  };
}

function descriptionOf(venue: string, spec: CashPaperMarket): LocalizedText {
  const { currency, market } = spec;
  if (market === 'prediction') return {
    zh: `${venue} 模拟盘（${currency}），只按行情估值，不自动兑付`,
    en: `${venue} paper trading (${currency}), marked to market without automatic payouts`,
  };
  if (market === 'fx' || market === 'spot') return {
    zh: `${venue} 现金模拟盘，仅支持 ${currency} 计价的交易对`,
    en: `${venue} cash paper trading for ${currency}-quoted pairs only`,
  };
  return {
    zh: `${venue} 现金模拟盘（${currency}）${spec.daily ? '，按日线撮合' : ''}`,
    en: `${venue} cash paper trading (${currency})${spec.daily ? ', daily bars' : ''}`,
  };
}

/** 每个市场一个 paper 工厂。线上和回放都从 scope 取行情，绝不直接读上游或交易凭据。 */
export function cashPaperExecution(venue: string, ...markets: readonly CashPaperMarket[]): ExecutionFacet {
  return {
    perMarket: true,
    caps: {
      modes: ['paper'],
      markets: markets.map((spec) => spec.market),
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    },
    credential: [],
    createIn(mode, market, scope) {
      const spec = markets.find((one) => one.market === market);
      if (mode !== 'paper' || spec === undefined) throw new Error(`Unsupported executor: ${mode}:${venue}:${market}`);
      const prefix = `${venue}:${market}:`;
      const refOf = (ticker: string): CashPaperInstrumentRef | undefined => {
        const code = spec.tickerOf(ticker);
        if (!code) return undefined;
        return { key: prefix + code, code, exchange: venue };
      };
      const query = (ref: CashPaperInstrumentRef): PaperMarketRef => ({
        venue, marketType: market, exchange: ref.exchange, ticker: ref.code,
      });
      return createCashPaperExecutor({
        scope, id: `paper:${venue}:${market}`, venue, marketType: market,
        settleCurrency: spec.currency,
        rules: rulesOf(spec),
        label: descriptionOf(venue, spec),
        instrumentOf({ instrument }) {
          if (instrument?.venue !== venue || (instrument.market !== undefined && instrument.market !== market)) return undefined;
          return refOf(instrument.ticker);
        },
        refOfKey: (key) => key.startsWith(prefix) ? refOf(key.slice(prefix.length)) : undefined,
        async barOf(ref) {
          const bar = await scope.paper?.bar(spec.daily ? { ...query(ref), timeframe: '1d' } : query(ref));
          if (bar === undefined) return undefined;
          // 异常高低价也会触发限价单撮合，须与收盘价一起检查。
          const prices = [bar.open, bar.high, bar.low, bar.close];
          return prices.every((p) => Number.isFinite(p) && p >= 0 && p <= (spec.maxPrice ?? Infinity))
            && bar.close > 0 ? bar : undefined;
        },
        flowOf: spec.daily ? undefined : async (ref) => scope.paper?.orderFlow?.(query(ref)),
        metaOf: async (ref) => scope.paper?.instrument(query(ref)),
        sessionOf: async (ref) => scope.paper?.session?.(query(ref), scope.now()),
        requireFreshBar: !spec.daily,
      });
    },
  };
}
