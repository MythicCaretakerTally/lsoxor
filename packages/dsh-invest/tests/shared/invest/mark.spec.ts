import { describe, expect, test } from 'vitest';
import { markOfInstrument } from '../../../src/shared/invest/mark.ts';

describe('markOfInstrument', () => {
  test('区域与资产类别都从结构化字段来', () => {
    expect(markOfInstrument({ venue: 'tencent', market: 'stock', type: 'equity', region: 'cn' }))
      .toEqual({ key: 'a-share', label: 'A' });
    expect(markOfInstrument({ venue: 'fmp', market: 'stock', type: 'equity', region: 'us' }))
      .toEqual({ key: 'us', label: 'US' });
    expect(markOfInstrument({ venue: 'binance', market: 'spot', type: 'crypto' }))
      .toEqual({ key: 'crypto', label: 'C' });
    expect(markOfInstrument({ venue: 'tencent', market: 'etf', type: 'etf' }))
      .toEqual({ key: 'etf', label: 'ETF' });
  });

  test('没有 region 时只读 venue/市场，不从 ticker 猜', () => {
    expect(markOfInstrument({ venue: 'eastmoney.us.stock', market: 'stock', type: 'equity' }))
      .toEqual({ key: 'us', label: 'US' });
    expect(markOfInstrument({ venue: 'unknown', market: 'stock', type: 'equity' }))
      .toEqual({ key: 'equity', label: 'STK' });
    expect(markOfInstrument({ venue: 'jpx', market: 'stock', type: 'equity' }))
      .toEqual({ key: 'jp', label: 'JP' });
    expect(markOfInstrument({ ticker: 'ST' } as never)).toEqual({ key: 'other', label: '?' });
  });
});
