// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 真实 ccxt 的 105 所构造矩阵（**不联网**）。
 *
 * 前面的合同测试都用假 ccxt;这一条回答的是另一个问题:真的 ccxt 表里每个交易所
 * 能不能被我们实例化、读能力、造出 venue / 湖驱动 / 执行器工厂。构造函数不联网,
 * 所以这里不产生任何请求;`loadMarkets`/`fetchOHLCV` 留给网络烟测。
 *
 * @module tests/real-ccxt
 */

import { describe, expect, it } from 'vitest';
import { canonicalMarketKeyOf, discoverExchanges } from '../src/host/discovery.ts';
import { ccxtExecutorModes, createCcxtExchangeAdapter } from '../src/host/exchange.ts';
import { ccxtExecutorMarkets, createCcxtExecutorFactory } from '../src/host/executors.ts';
import { createCcxtBarSource } from '../src/host/lake.ts';
import { ccxtVenue } from '../src/host/venue.ts';
import { ccxtLongTailManifests, ccxtManifests } from '../src/shared/manifest.ts';
import { CURATED_IDS, NATIVE_VENUE_IDS } from '../src/shared/catalog.ts';
import { exchangeIdOfVenue, venueIdOfExchange } from '../src/shared/descriptor.ts';

const http = async () => ({ status: 200, body: {} });

/**
 * 发现输出只允许**本 provider 能注册**的市场身份：spot 与带明确 settle 的永续。
 * future / option 的 expiry / strike 不在静态元数据里，settle 未知的永续也不能
 * 写一个假键 —— 两者都不该出现在这里（provider 能力边界，见 shared/manifest）。
 */
const MARKET_TYPE_PATTERN = /^(?:spot|(?:linear|inverse)-[a-z0-9]+)$/;

describe('真实 ccxt 105 所矩阵', () => {
  it('发现 105 个交易所,能力字段形状正确', async () => {
    const infos = await discoverExchanges();
    expect(infos).toHaveLength(105);
    const ids = infos.map((info) => info.id);
    expect(new Set(ids).size).toBe(105);
    // curated 的公共身份是命名空间里的 venue id(`ccxt.<exchange>`),发现清单里
    // 出现的仍是上游交易所 id —— 用同一个反解析函数对回去。
    for (const curated of CURATED_IDS) {
      const exchangeId = exchangeIdOfVenue(curated);
      expect(exchangeId, curated).toBeDefined();
      expect(ids, curated).toContain(exchangeId);
    }

    for (const info of infos) {
      expect(info.id).toMatch(/^[a-z0-9]+$/);
      expect(Array.isArray(info.timeframes)).toBe(true);
      expect(typeof info.hasFetchOHLCV).toBe('boolean');
      expect(typeof info.sandbox).toBe('boolean');
      expect(Array.isArray(info.marketTypes)).toBe(true);
      expect(info.marketTypes.length).toBeGreaterThan(0);
      expect(typeof info.spot).toBe('boolean');
      expect(typeof info.perp).toBe('boolean');
      // 执行能力是 boolean 投影;ccxt 的 'emulated' 在发现阶段已折算成 true。
      expect(Object.keys(info.has).sort()).toEqual([
        'cancelOrder', 'createOrder', 'createPostOnlyOrder', 'createStopLimitOrder',
        'createStopMarketOrder', 'createStopOrder', 'createTakeProfitOrder', 'createTrailingPercentOrder',
        'fetchBalance', 'fetchMyTrades', 'fetchOrders', 'fetchPositions', 'setLeverage', 'setMarginMode',
      ]);
      for (const value of Object.values(info.has)) expect(typeof value).toBe('boolean');
      for (const marketType of info.marketTypes) {
        // 只允许规范身份;粗 `perp` 是这次要拆掉的东西。
        expect(marketType).toMatch(MARKET_TYPE_PATTERN);
        expect(marketType).not.toBe('perp');
        // future / option 是能力边界:它们不该出现在发现输出里（expiry/strike 静态读不到）。
        expect(marketType).not.toMatch(/^(?:future|option)-/);
      }
      expect(info.spot).toBe(info.marketTypes.includes('spot'));
      expect(Array.isArray(info.requiredCredentials)).toBe(true);
      expect(Number.isFinite(info.rateLimitMs)).toBe(true);
      expect(info.apiUrl).toMatch(/^https?:\/\//);
    }

    const capable = infos.filter((info) => info.hasFetchOHLCV);
    const conservative = infos.filter((info) => info.timeframes.length === 0);
    const spotOnly = infos.filter((info) => info.marketTypes.length === 1 && info.marketTypes[0] === 'spot');
    const derivativeOnly = infos.filter((info) => !info.marketTypes.includes('spot'));
    const mixed = infos.filter((info) => info.marketTypes.includes('spot') && info.marketTypes.length > 1);
    const marketTypeCounts = new Map<string, number>();
    for (const info of infos) {
      for (const marketType of info.marketTypes) {
        marketTypeCounts.set(marketType, (marketTypeCounts.get(marketType) ?? 0) + 1);
      }
    }
    const distribution = [...marketTypeCounts.entries()]
      .sort((left, right) => left[0].localeCompare(right[0]))
      .map(([marketType, count]) => `${marketType}:${count}`)
      .join(', ');
    console.info(
      `[real-ccxt] ${infos.length} exchanges | OHLCV ${capable.length}`
      + ` | spot ${infos.filter((info) => info.marketTypes.includes('spot')).length}`
      + ` | derivative ${infos.filter((info) => info.perp).length}`
      + ` | sandbox ${infos.filter((info) => info.sandbox).length}`
      + ` | credentials ${infos.filter((info) => info.requiredCredentials.length > 0).length}`
      + ` | 保守默认 ${conservative.length}${conservative.length === 0 ? '' : `: ${conservative.map((info) => info.id).join(',')}`}`
      + ` | marketTypes { ${distribution} }`,
    );
    // 真实表里现货-only、衍生品-only、两者都有三种都存在;过滤必须有可观察的三种结果。
    expect(spotOnly.length).toBeGreaterThan(0);
    expect(derivativeOnly.length).toBeGreaterThan(0);
    expect(mixed.length).toBeGreaterThan(0);
    // 结算币静态未知时是 unknown,但绝不能退化成粗 `perp`。
    expect(marketTypeCounts.has('perp')).toBe(false);
    // 绝大多数 ccxt 交易所都该有 K 线;如果这个数掉到一半,是 ccxt 版本形状变了。
    expect(capable.length).toBeGreaterThan(80);
  }, 60_000);

  it('每个交易所都能造出适配器 / venue / 湖驱动 / 执行器工厂', async () => {
    const infos = await discoverExchanges();
    let adapters = 0;
    let drivers = 0;
    let factories = 0;
    for (const info of infos) {
      const modes = ccxtExecutorModes(info);
      const adapter = createCcxtExchangeAdapter(info);
      const venueId = venueIdOfExchange(info.id);
      expect(adapter.id).toBe(info.id);
      expect(adapter.executorIds).toEqual(
        info.marketTypes.flatMap((marketType) => {
          const market = canonicalMarketKeyOf(marketType);
          return market === undefined
            ? []
            : ['paper', ...modes].map((mode) => `${mode}:${venueId}:${market}`);
        }),
      );
      adapters += 1;

      const venue = ccxtVenue({ id: venueId, market: 'any' });
      expect(venue.id).toBe(venueId);
      expect(venue.timeframes.length).toBeGreaterThan(0);

      const lakeMarkets = info.marketTypes.flatMap((marketType) => canonicalMarketKeyOf(marketType) ?? []);
      if (info.hasFetchOHLCV && lakeMarkets.length > 0) {
        const driver = createCcxtBarSource({
          id: venueId,
          http,
          rateLimitMs: info.rateLimitMs,
          marketTypes: lakeMarkets,
        });
        expect(driver.marketTypes).toEqual(lakeMarkets);
        expect(driver.limits.weightPerMinute).toBeGreaterThan(0);
        drivers += 1;
      }

      const markets = ccxtExecutorMarkets(info);
      for (const market of markets) {
        expect(market).toMatch(MARKET_TYPE_PATTERN);
        for (const mode of modes) {
          const factory = createCcxtExecutorFactory(info, market, mode);
          expect(factory.id).toBe(`${mode}:${venueId}:${market}`);
          expect(factory.venue).toBe(venueId);
          expect(factory.id.endsWith(':perp')).toBe(false);
          factories += 1;
        }
      }
    }
    expect(adapters).toBe(105);
    // 湖驱动只给「有 K 线且至少一个可注册市场」的交易所;其余是只有 settle 未知
    // 或 future / option 的交易所,按能力边界不注册。
    expect(drivers).toBeGreaterThan(60);
    /*
     * 有些交易所只有 settle 未知的永续或 future / option:它们没有任何可注册的
     * 执行器市场。这是 provider 的能力边界,不是漏注册。
     */
    const withoutMarkets = infos.filter((info) => ccxtExecutorMarkets(info).length === 0);
    expect(withoutMarkets.length).toBeGreaterThan(0);
    // 每个交易所 × 可注册 marketKey × 它支持的模式;不再有粗 spot/perp 两档。
    expect(factories).toBe(
      infos.reduce((count, info) => {
        return count + ccxtExecutorMarkets(info).length * ccxtExecutorModes(info).length;
      }, 0),
    );
    expect(factories).toBeGreaterThan(105);
  }, 60_000);

  it('有下单能力且有可注册市场的交易所都带 execution 切面', async () => {
    const infos = await discoverExchanges();
    const byId = new Map(infos.map((info) => [info.id, info]));
    const byVenue = new Map(
      [...ccxtManifests(undefined, byId), ...ccxtLongTailManifests(infos)].map((manifest) => [manifest.id, manifest]),
    );
    const missing = infos.filter((info) => {
      if (NATIVE_VENUE_IDS.includes(info.id) || !info.has.createOrder) return false;
      if (ccxtExecutorMarkets(info).length === 0) return false;
      const manifest = byVenue.get(venueIdOfExchange(info.id));
      return manifest !== undefined && manifest.facets.execution === undefined;
    });
    expect(missing.map((info) => info.id)).toEqual([]);
  }, 60_000);
});
