import { expect, it } from 'vitest';
import type { ExecutorScope, VenueManifest } from '../../../src/index.ts';
import { projectExecution } from '../../../src/host/invest/execution.ts';
import { adaptTradingExecutor } from '../../../src/host/trading/executor-adapter.ts';
import { kindOfExecutor } from '../../../src/host/trading/execution-kind.ts';
import { alpacaExecutionFacet } from '../../../../../integrations/dsh-invest-provider-alpaca/src/index.ts';
import { alpacaManifests } from '../../../../../integrations/dsh-invest-provider-alpaca/src/shared/manifest.ts';
import { binanceExecutionFacet } from '../../../../../integrations/dsh-invest-provider-binance/src/index.ts';
import { binanceManifests } from '../../../../../integrations/dsh-invest-provider-binance/src/shared/manifest.ts';
import { futuExecutionFacet } from '../../../../../integrations/dsh-invest-provider-futu/src/index.ts';
import { futuManifests } from '../../../../../integrations/dsh-invest-provider-futu/src/shared/manifest.ts';
import { kalshiManifests } from '../../../../../integrations/dsh-invest-provider-kalshi/src/shared/manifest.ts';
import { longbridgeExecutionFacet } from '../../../../../integrations/dsh-invest-provider-longbridge/src/index.ts';
import { longbridgeManifests } from '../../../../../integrations/dsh-invest-provider-longbridge/src/shared/manifest.ts';
import { polymarketManifests } from '../../../../../integrations/dsh-invest-provider-polymarket/src/shared/manifest.ts';
import { discoverExchanges } from '../../../../../integrations/dsh-invest-provider-ccxt/src/host/discovery.ts';
import { ccxtLongTailManifests } from '../../../../../integrations/dsh-invest-provider-ccxt/src/shared/manifest.ts';

const blocked = async (): Promise<never> => { throw new Error('unexpected network or credential access'); };
const scope: ExecutorScope = {
  root: '.', now: () => 100, egress: blocked, connect: blocked,
  credentialStore: () => ({ read: blocked, write: blocked, remove: blocked }),
};
const auth = { headers: () => undefined, resolve: blocked, refName: () => '' };
const exchanges = await discoverExchanges(async () => ({
  exchanges: ['fixture'],
  fixture: class {
    has = { sandbox: true, spot: true, fetchOHLCV: true, createOrder: true, cancelOrder: true, fetchBalance: true };
    timeframes = { '1m': '1m' };
    urls = { test: { public: 'https://example.invalid' } };
    requiredCredentials = { apiKey: true, secret: true };
  },
}));
const manifests: readonly VenueManifest[] = [
  ...alpacaManifests({ auth, execution: alpacaExecutionFacet(scope.credentialStore) }),
  ...binanceManifests(binanceExecutionFacet(scope.credentialStore)),
  ...futuManifests({ execution: futuExecutionFacet(scope.credentialStore) }),
  ...kalshiManifests(), ...polymarketManifests({ credentialStore: scope.credentialStore }),
  ...longbridgeManifests({}, longbridgeExecutionFacet(scope.credentialStore)),
  ...ccxtLongTailManifests(exchanges, scope.credentialStore),
];
const factories = manifests.flatMap((m) => m.facets.execution ? projectExecution(m, m.facets.execution) : []);
it('七家原生注册面都能发现，环境与市场不会覆盖同名工厂', () => {
  const ids = factories.map((f) => f.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const venue of ['alpaca', 'binance', 'futu', 'kalshi', 'longbridge', 'ccxt.fixture', 'polymarket']) {
    for (const mode of venue === 'polymarket' ? ['live'] : ['live', 'testnet']) {
      expect(ids.some((id) => id.startsWith(`${mode}:${venue}:`)), ids.join(',')).toBe(true);
    }
  }
});
for (const factory of factories) {
  it(`${factory.id} 的下单入口拒绝非法数量且不产生交易事实`, async () => {
    const trading = factory.create(scope);
    const executorId = factory.id;
    const mode = factory.mode!;
    expect(trading.id).toBe(executorId);
    expect(trading.modes).toEqual([mode]);
    const venue = trading.venue ?? factory.venue!;
    const accountId = 'offline';
    const events: string[] = [];
    const worker = adaptTradingExecutor({
      executorId, executorSessionId: 'session', pluginId: venue, kind: kindOfExecutor(trading), mode, trading,
      account: { mode, venue, accountId, accountRef: accountId },
      tradingAccount: { id: accountId, mode, executorId, label: 'offline', createdAt: 0, updatedAt: 0, defaultRiskRuleId: 'human-approval' },
      append: async (event) => { events.push(event.type); },
    });
    const actions = worker.actions().map((action) => action.name);
    expect(actions).toContain('order.place');
    expect(actions.includes('order.modify')).toBe(!!trading.modify && !!trading.openOrders);
    await worker.submit({
      actionId: 'bad', actor: 'human', name: 'order.place', admission: 'next-step',
      target: { kind: 'executor', executorId, accountId },
      args: { instrument: { venue, ticker: 'TEST', market: factory.marketType }, type: 'limit', side: 'buy', price: 1, qty: -1 },
    });
    expect(await worker.pumpOne()).toMatchObject({ status: 'rejected', data: { code: 'bad-args' } });
    expect(events.filter((type) => /^(order|fill)\//.test(type))).toEqual([]);
  });
}
