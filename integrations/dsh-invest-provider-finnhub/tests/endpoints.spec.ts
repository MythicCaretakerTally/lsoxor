// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { ENDPOINTS, STREAMS } from '../src/shared/endpoints.ts';
import { datasetSpecs } from '../src/host/datasets/index.ts';
import { finnhubManifests } from '../src/shared/manifest.ts';
import { envAuth, openGate } from './helpers.ts';

describe('端点覆盖表', () => {
  it('117 行 REST 与 3 条 venue 推送', () => {
    expect(ENDPOINTS).toHaveLength(117);
    expect(STREAMS.map((one) => `${one.venue}:${one.channel}`)).toEqual([
      'finnhub:trades',
      'finnhub.forex:trades',
      'finnhub.crypto:trades',
    ]);
  });

  it('面计数固定', () => {
    const count = (kind: string) => ENDPOINTS.filter((one) => one.surfaces.some((s) => s.kind === kind)).length;
    expect(count('venue')).toBe(7);
    expect(count('detail')).toBe(4);
    expect(count('dataset')).toBe(107);
    expect(count('action')).toBe(1);
    expect(new Set(ENDPOINTS.flatMap((one) => one.surfaces.filter((s) => s.kind === 'dataset').map((s) => s.id))).size).toBe(107);
  });

  it('每行有方法、路径、面与档位', () => {
    expect(new Set(ENDPOINTS.map((one) => `${one.method} ${one.path}`)).size).toBe(117);
    for (const one of ENDPOINTS) {
      expect(one.path.startsWith('/')).toBe(true);
      expect(['GET', 'POST']).toContain(one.method);
      expect(['free', 'paid', 'subscription', 'case-by-case']).toContain(one.tier);
      expect(one.surfaces.length).toBeGreaterThan(0);
    }
  });

  it('两个 symbol 端点同时提供目录与 dataset', () => {
    const forex = ENDPOINTS.find((one) => one.path === '/forex/symbol')!;
    expect(forex.surfaces.map((s) => s.id).sort()).toEqual(['finnhub.forex:catalog', 'finnhub:forex-symbols'].sort());
    const crypto = ENDPOINTS.find((one) => one.path === '/crypto/symbol')!;
    expect(crypto.surfaces.map((s) => s.id).sort()).toEqual(['finnhub.crypto:catalog', 'finnhub:crypto-symbols'].sort());
  });
});

describe('覆盖表与实现一致', () => {
  it('107 个 dataset id 全部有实现，且没有表外 id', () => {
    const declared = new Set(ENDPOINTS.flatMap((one) =>
      one.surfaces.filter((surface) => surface.kind === 'dataset').map((surface) => surface.id)));
    const registered = new Set(datasetSpecs().map((one) => one.id));
    expect([...registered].sort()).toEqual([...declared].sort());
  });

  it('三个 venue 与推送表一致', () => {
    const venues = new Set(finnhubManifests({ auth: envAuth('k'), gate: openGate() }).map((one) => one.id));
    expect([...venues].sort()).toEqual(['finnhub', 'finnhub.crypto', 'finnhub.forex']);
    for (const stream of STREAMS) expect(venues.has(stream.venue)).toBe(true);
  });
});
