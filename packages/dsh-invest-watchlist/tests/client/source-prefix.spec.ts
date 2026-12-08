/**
 * 前缀解析：`/sources` 的 id/aliases + ticker 的交易所归属。
 *
 * 真实 workbench 里 `sse` / `szse` 用 id 占了 `SSE` / `SZSE`，腾讯用 aliases
 * 声明同一组前缀；只按「先 id 后 alias」解析会让腾讯永远轮不到。这里用真实形状
 * 钉住：ETF 代码归交易所自己的源，其余 A 股代码归 tencent，BSE 归 tencent。
 *
 * @module tests/client/source-prefix
 */

import { describe, expect, it } from 'vitest';
import { indexVenues, resolveVenue } from '../../src/client/source-prefix.ts';

/** 真实 workbench `/sources` 的最小形状（A 股部分）。 */
const WORKBENCH = [
  { id: 'binance' },
  { id: 'sse' },
  { id: 'szse' },
  { id: 'tencent', aliases: ['SSE', 'SZSE', 'BSE'] },
] as const;

const index = indexVenues(WORKBENCH);

describe('resolveVenue', () => {
  it('SSE 的 5xxxxx ETF 归 sse', () => {
    expect(resolveVenue(index, 'SSE', '510050')).toBe('sse');
    expect(resolveVenue(index, 'sse', '588000')).toBe('sse');
  });

  it('SSE 的其它 A 股代码归 tencent', () => {
    expect(resolveVenue(index, 'SSE', '600519')).toBe('tencent');
    expect(resolveVenue(index, 'SSE', '601318')).toBe('tencent');
    // provider 不收 50；501050 不是 sse 的 ETF，归 tencent。
    expect(resolveVenue(index, 'SSE', '501050')).toBe('tencent');
  });

  it('SZSE 的 158/159 ETF 归 szse', () => {
    expect(resolveVenue(index, 'SZSE', '159915')).toBe('szse');
    expect(resolveVenue(index, 'SZSE', '158000')).toBe('szse');
    // provider 不收 16x/17x/18x；这些归 tencent。
    expect(resolveVenue(index, 'SZSE', '161725')).toBe('tencent');
  });

  it('SZSE 的其它 A 股代码归 tencent', () => {
    expect(resolveVenue(index, 'SZSE', '000001')).toBe('tencent');
    expect(resolveVenue(index, 'SZSE', '300750')).toBe('tencent');
  });

  it('BSE 归 tencent', () => {
    expect(resolveVenue(index, 'BSE', '430047')).toBe('tencent');
  });

  it('没有 tencent alias 时,非 ETF 的 SSE 代码被拒绝而不是塞给 sse', () => {
    const onlySse = indexVenues([{ id: 'sse' }]);
    expect(resolveVenue(onlySse, 'SSE', '600519')).toBeUndefined();
  });

  it('没有 sse 源时,ETF 代码退回声明了 alias 的 tencent', () => {
    const onlyTencent = indexVenues([{ id: 'tencent', aliases: ['SSE'] }]);
    expect(resolveVenue(onlyTencent, 'SSE', '510050')).toBe('tencent');
  });

  it('普通前缀仍先 id 后 alias，未知前缀 undefined', () => {
    const mixed = indexVenues([{ id: 'nasdaq', aliases: ['NASDAQ'] }]);
    expect(resolveVenue(mixed, 'NASDAQ', 'AAPL')).toBe('nasdaq');
    expect(resolveVenue(mixed, 'UNKNOWN', 'AAPL')).toBeUndefined();
  });
});
