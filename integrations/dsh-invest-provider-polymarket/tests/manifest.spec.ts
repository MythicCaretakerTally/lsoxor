// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { assertVenue, describeVenue } from 'dsh-invest/testing';
import { createPolymarketDetail } from '../src/host/detail.ts';
import { polymarketManifests } from '../src/shared/manifest.ts';

describe('polymarket manifest', () => {
  const [manifest] = polymarketManifests();

  it('一份 manifest:预测市场 + 六个切面,paper + 原生 CLOB live 执行器', () => {
    expect(manifest!.id).toBe('polymarket');
    expect(manifest!.assetClass).toBe('prediction');
    expect(manifest!.marketType).toBe('spot');
    expect(manifest!.markets[0]!.family).toBe('prediction');
    expect(manifest!.facets.catalog).toBeDefined();
    expect(manifest!.facets.history).toBeDefined();
    expect(manifest!.facets.snapshot).toBeDefined();
    expect(manifest!.facets.detail).toBeDefined();
    expect(manifest!.facets.lake).toBeDefined();
    // 本地模拟盘 + 原生 CLOB live（钱包签名 + L2 API 凭据）。live 需要 adapter。
    expect(manifest!.facets.execution!.caps.modes).toEqual(['paper', 'live']);
    expect(manifest!.facets.execution!.executorId!('paper', 'prediction')).toBe('paper:polymarket:prediction');
    expect(manifest!.facets.execution!.executorId!('live', 'prediction')).toBe('live:polymarket:prediction');
    expect(manifest!.facets.execution!.adapter?.id).toBe('polymarket');
    expect(manifest!.facets.execution!.credential.map((field) => field.key)).toEqual([
      'privateKey', 'address', 'funderAddress', 'signatureType', 'apiKey', 'apiSecret', 'passphrase',
    ]);
    expect(manifest!.facets.stream!.caps.channels).toEqual(['orderbook', 'trades']);
  });

  it('符号语法认 <marketId>[.<index>],不认别的', () => {
    const grammar = manifest!.markets[0]!.symbols;
    if (!('matches' in grammar)) throw new Error('polymarket 的符号语法应该是谓词');
    expect(grammar.matches('559652')).toBe(true);
    expect(grammar.matches('559652.2')).toBe(true);
    expect(grammar.matches('btc')).toBe(false);
  });

  it('周期表与页宽就是实现兑现的那些', () => {
    const caps = manifest!.facets.history!.caps;
    expect(caps.timeframes).toEqual(['1h', '4h', '1d', '1w', '1M']);
    expect(caps.adjust).toEqual(['none']);
    expect(caps.pageSize).toBe(2000);
    expect(caps.markets).toEqual(['prediction']);
    expect(caps.planes).toEqual({ prediction: 'prediction' });
  });

  it('通过核心的一致性套件(V1–V7)', () => {
    expect(describeVenue(manifest!).length).toBeGreaterThan(0);
    assertVenue(manifest!);
  });

  it('详情 provider 与 manifest 的 section 一致', () => {
    expect(createPolymarketDetail().caps.sections).toEqual(manifest!.facets.detail!.caps.sections);
  });
});
