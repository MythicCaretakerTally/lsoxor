// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { observeCcxtRequests, type CcxtExchangeLike, type CcxtMarket } from '../src/host/venue.ts';

type BatchExchange = Omit<CcxtExchangeLike, 'fetchMarkets'> & {
  request(order: string): Promise<string>;
  fetchMarkets(): Promise<readonly CcxtMarket[]>;
};

/**
 * 复刻 bitrue（ccxt 4.5.98）的 fetchMarkets：先建好两批请求，只等第一批成功，
 * 第二批失败时没有任何调用方等它。
 */
function batchExchange(): BatchExchange {
  return {
    async fetchOHLCV() { return []; },
    async request(order) {
      await new Promise((resolve) => setTimeout(resolve, order === 'spot' ? 1 : 20));
      throw new Error(`${order} failed`);
    },
    async fetchMarkets() {
      const spots = [this.request('spot')];
      const contracts = [this.request('contract')];
      await Promise.all(spots);
      await Promise.all(contracts);
      return [];
    },
  };
}

describe('observeCcxtRequests', () => {
  it('没人等待的第二批请求拒绝不会变成 unhandled rejection', async () => {
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown): void => { seen.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const exchange = observeCcxtRequests(batchExchange());
      await expect(exchange.fetchMarkets()).rejects.toThrow('spot failed');
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(seen).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('被 await 的请求仍以原错误拒绝', async () => {
    const exchange = observeCcxtRequests(batchExchange());
    await expect(exchange.request('contract')).rejects.toThrow('contract failed');
  });
});
