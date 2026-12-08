import { describe, expect, it } from 'vitest';
import { resolveSymbolListing } from '../../src/client/symbol-catalog.ts';
import type { SymbolCatalogPort, SymbolCatalogRow } from '../../src/client/components/symbol-search-panel.tsx';

function portOf(rows: readonly SymbolCatalogRow[]): SymbolCatalogPort {
  return {
    async sources() { return []; },
    async catalogSearch() {
      return { ok: true as const, q: '', rows, total: rows.length, limit: rows.length, warming: undefined };
    },
  } as unknown as SymbolCatalogPort;
}

const row = (patch: Partial<SymbolCatalogRow> & { venue: string; ticker: string }): SymbolCatalogRow => ({
  ...patch,
} as SymbolCatalogRow);

describe('resolveSymbolListing', () => {
  it('币种符号按 base 命中交易所对', async () => {
    const rows = [
      row({ venue: 'binance', ticker: 'ETHBTC', base: 'ETH', quote: 'BTC', type: 'crypto' }),
      row({ venue: 'binance', ticker: 'BTCUSDT', base: 'BTC', quote: 'USDT', type: 'crypto', market: 'spot' }),
    ];
    await expect(resolveSymbolListing('btc', portOf(rows))).resolves.toEqual({
      venue: 'binance', ticker: 'BTCUSDT', market: 'spot',
    });
  });

  it('6 位代码按去掉交易所前缀的 ticker 命中', async () => {
    const rows = [
      row({ venue: 'tencent', ticker: 'sh600519', type: 'stock', name: '贵州茅台' }),
      row({ venue: 'eastmoney.index', ticker: '000300', type: 'index' }),
    ];
    await expect(resolveSymbolListing('600519', portOf(rows))).resolves.toEqual({
      venue: 'tencent', ticker: 'sh600519', name: '贵州茅台',
    });
  });

  it('找不到或只有指数行时 undefined（调用方说未覆盖）', async () => {
    await expect(resolveSymbolListing('NOPE', portOf([]))).resolves.toBeUndefined();
    await expect(resolveSymbolListing('000300', portOf([
      row({ venue: 'eastmoney.index', ticker: '000300', type: 'index' }),
    ]))).resolves.toBeUndefined();
    await expect(resolveSymbolListing('  ', portOf([]))).resolves.toBeUndefined();
  });
});
