// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import type { CcxtExchangeInfo } from '../src/host/discovery.ts';
import { exchangeIdOfVenue, SOURCES, type CcxtSource } from '../src/shared/descriptor.ts';
import { ccxtLongTailManifests, ccxtManifests } from '../src/shared/manifest.ts';

/*
 * 每个 manifest 都跑一遍核心的一致性套件（`dsh-invest/testing`）。
 * 失败时用例名会指明是哪条不变量；新增 provider 时按这一份模板即可。
 *
 * 这里传的是**运行时真实参数**：curated 带发现后的 `execution`（adapter 的
 * `executorIds` 与 manifest 投影必须对得上），另加一条长尾，覆盖多市场。
 * 不传空构造，否则 V6（adapter 声明的执行器）会空转成永远绿。
 */

/** 发现阶段的假元数据；`marketTypes` 必须与 curated 的市场身份一致。 */
function fakeInfo(id: string, marketTypes: readonly string[]): CcxtExchangeInfo {
  return {
    id,
    timeframes: ['1m', '1h', '1d'],
    hasFetchOHLCV: true,
    sandbox: true,
    marketTypes,
    spot: marketTypes.includes('spot'),
    perp: marketTypes.some((marketType) => marketType !== 'spot'),
    has: {
      createOrder: true,
      // 这个假交易所不支持条件单；条件单能力由各自的执行器用例覆盖。
      createStopOrder: false,
      createStopLimitOrder: false,
      createStopMarketOrder: false,
      createTakeProfitOrder: false,
      createTrailingPercentOrder: false,
      createPostOnlyOrder: false,
      cancelOrder: true,
      fetchBalance: true,
      fetchPositions: true,
      fetchOrders: true,
      fetchMyTrades: true,
      setLeverage: true,
      setMarginMode: true,
    },
    requiredCredentials: ['apiKey', 'secret'],
    rateLimitMs: 200,
    apiUrl: 'https://ccxt.test/api',
  };
}

/*
 * 发现结果按**上游交易所 id** 建表(venue 是 `ccxt.<id>`);用 venue id 当键会让
 * curated 的 execution 切面整段缺席,V6 空转成永远绿。
 */
const infos = new Map<string, CcxtExchangeInfo>(
  SOURCES.map((source: CcxtSource) => {
    const exchangeId = exchangeIdOfVenue(source.id) ?? source.id;
    return [exchangeId, fakeInfo(exchangeId, [source.market])];
  }),
);
infos.set('mixed', fakeInfo('mixed', ['spot', 'linear-usdt']));

const manifests = [
  ...ccxtManifests(SOURCES, infos),
  ...ccxtLongTailManifests([infos.get('mixed')!]),
];

const existing: ExistingVenue[] = [];
for (const manifest of manifests) {
  // 用例是延后执行的：每次循环必须快照「此前已注册的」，否则所有 manifest 都会看到彼此。
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}
