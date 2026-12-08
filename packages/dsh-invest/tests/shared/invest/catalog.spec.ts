// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  catalogSlotId,
  isCatalogField,
  isCatalogStatus,
  splitCatalogSymbol,
} from '../../../src/shared/invest/catalog.ts';

describe('catalog contract', () => {
  it('slot id 保留 venue 的点与 market 的连字符', () => {
    expect(catalogSlotId('ccxt.okx', 'linear-usdt')).toBe('ccxt.okx:linear-usdt');
  });

  it('字段/状态白名单', () => {
    expect(isCatalogField('status')).toBe(true);
    expect(isCatalogField('bogus')).toBe(false);
    expect(isCatalogStatus('trading')).toBe(true);
    expect(isCatalogStatus('open')).toBe(false);
  });

  it('描述里有 BASE / QUOTE 时拆开', () => {
    expect(splitCatalogSymbol('BTCUSDT', 'BTC / USDT', 'crypto'))
      .toEqual({ base: 'BTC', quote: 'USDT' });
  });

  it('股票/ETF 不按计价币后缀拆', () => {
    expect(splitCatalogSymbol('600519', '贵州茅台', 'stock'))
      .toEqual({ base: '600519', quote: '', name: '贵州茅台' });
  });
});
