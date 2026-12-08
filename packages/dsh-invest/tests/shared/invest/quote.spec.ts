// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import {
  BASE_QUOTE_FIELDS,
  OPTIONAL_QUOTE_FIELDS,
  ROW_CONTRACT_FIELDS,
  isQuoteFieldId,
} from '../../../src/shared/invest/quote.ts';

describe('quote field contract', () => {
  test('行契约四字段 + 可选两字段 = 基础六字段', () => {
    expect(ROW_CONTRACT_FIELDS).toEqual(['price', 'prev-close', 'pct', 'chg']);
    expect(OPTIONAL_QUOTE_FIELDS).toEqual(['amount', 'volume']);
    expect(BASE_QUOTE_FIELDS).toEqual(['price', 'prev-close', 'pct', 'chg', 'amount', 'volume']);
  });

  test('字段 id 只认小写 kebab 与可选 plugin 段', () => {
    for (const ok of ['price', 'market-cap', 'tencent:main-net-inflow']) {
      expect(isQuoteFieldId(ok)).toBe(true);
    }
    for (const bad of ['Price', 'marketCap', 'tencent:', ':price', 'a b', '', 'x'.repeat(65)]) {
      expect(isQuoteFieldId(bad)).toBe(false);
    }
  });
});
