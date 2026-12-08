// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页内置榜的行点击映射:同花顺人气 → A 股详情,加密榜 → Binance 现货对。
 */

import { describe, expect, it } from 'vitest';
import { homeRankingBuiltins } from '../../../src/client/rankings/builtin.ts';
import type { RankingEntry } from '../../../src/client/rankings/types.ts';

function entryOf(id: string): RankingEntry {
  const found = homeRankingBuiltins().find((one) => one.entry.id === id);
  if (found === undefined) throw new Error(`缺少内置榜 ${id}`);
  return found.entry;
}

describe('首页内置榜的行点击', () => {
  it('同花顺人气按 market / 代码段映射到腾讯 A 股 venue', () => {
    const entry = entryOf('dsh-invest-home:ths-hot');
    expect(entry.instrumentOf?.({ ticker: '600519', name: '贵州茅台', market: 'sh' }))
      .toEqual({ id: 'sh600519', target: { venue: 'tencent', ticker: 'sh600519' }, name: '贵州茅台' });
    expect(entry.instrumentOf?.({ ticker: '000001', name: '平安银行', market: 'sz' }))
      .toEqual({ id: 'sz000001', target: { venue: 'tencent', ticker: 'sz000001' }, name: '平安银行' });
    expect(entry.instrumentOf?.({ ticker: '60051', name: '坏行' })).toBeUndefined();
  });

  it('加密三张榜都给裸符号（交易对由核心按目录解析）,计价币不点', () => {
    for (const id of [
      'dsh-invest-home:crypto-market-cap',
      'dsh-invest-home:crypto-gainers',
      'dsh-invest-home:crypto-volume',
    ]) {
      const entry = entryOf(id);
      expect(entry.instrumentOf?.({ id: 'bitcoin', symbol: 'btc', name: 'Bitcoin' }))
        .toEqual({ id: 'BTC', target: { ticker: 'BTC' }, name: 'Bitcoin' });
      expect(entry.instrumentOf?.({ id: 'tether', symbol: 'usdt', name: 'Tether' })).toBeUndefined();
    }
  });

  it('期货合约没有单合约 venue,保持不可点', () => {
    expect(entryOf('dsh-invest-home:futures-cffex').instrumentOf).toBeUndefined();
  });
});
