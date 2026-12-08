// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { beforeEach, describe, expect, test } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { clearCoinmContractSizesCache, coinmContractSizes } from '../src/host/coinm-contracts.ts';

const BODY = {
  symbols: [
    { symbol: 'BTCUSD_PERP', contractSize: 100 },
    { symbol: 'ETHUSD_PERP', contractSize: 10 },
    { symbol: 'BTCUSD_261225', contractSize: 100 },
    { symbol: 'NO_SIZE' },
  ],
};

function portOf(status: number, body: unknown, calls: string[]): EgressPort {
  return {
    fetchJson: async (url: string) => {
      calls.push(url);
      return { status, body };
    },
  };
}

beforeEach(() => { clearCoinmContractSizesCache(); });

describe('coinmContractSizes', () => {
  test('读 dapi exchangeInfo 的每张面值，并按 TTL 复用', async () => {
    const calls: string[] = [];
    const port = portOf(200, BODY, calls);
    const sizes = await coinmContractSizes(port, 1_000);
    expect(sizes.get('BTCUSD_PERP')).toBe(100);
    expect(sizes.get('ETHUSD_PERP')).toBe(10);
    expect(sizes.get('BTCUSD_261225')).toBe(100);
    expect(sizes.has('NO_SIZE')).toBe(false);
    expect(calls[0]).toContain('/dapi/v1/exchangeInfo');

    await coinmContractSizes(port, 2_000);
    expect(calls).toHaveLength(1);

    // TTL 过期后重读。
    await coinmContractSizes(port, 1_000 + 10 * 60_000 + 1);
    expect(calls).toHaveLength(2);
  });

  test('上游失败或没有面值时抛错，不返回空表', async () => {
    const calls: string[] = [];
    await expect(coinmContractSizes(portOf(500, {}, calls), 1_000)).rejects.toThrow(/exchangeInfo/);
    await expect(coinmContractSizes(portOf(200, { symbols: [] }, calls), 1_000)).rejects.toThrow(/面值/);
  });
});
