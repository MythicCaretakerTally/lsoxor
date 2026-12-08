// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { resolveKey, tokenHeaders } from '../src/host/auth.ts';

describe('resolveKey', () => {
  it('显式注入优先于凭据接缝与环境', async () => {
    const seam = { resolve: async () => ({ value: 'seam-key' }) };
    const key = await resolveKey({
      supplied: { FINNHUB_API_KEY: 'supplied-key' },
      credentials: () => seam,
      environment: () => ({ FINNHUB_API_KEY: 'env-key' }),
    });
    expect(key).toBe('supplied-key');
  });

  it('也认交易所字段名 apiKey', async () => {
    const key = await resolveKey({ supplied: { apiKey: 'api-key' }, environment: () => ({}) });
    expect(key).toBe('api-key');
  });

  it('凭据接缝优先于启动环境', async () => {
    const seam = { resolve: async (ref: string) => (ref === 'FINNHUB_API_KEY' ? { value: 'seam-key' } : undefined) };
    const key = await resolveKey({
      credentials: () => seam,
      environment: () => ({ FINNHUB_API_KEY: 'env-key' }),
    });
    expect(key).toBe('seam-key');
  });

  it('接缝里没有值就退到环境', async () => {
    const seam = { resolve: async () => undefined };
    const key = await resolveKey({
      credentials: () => seam,
      environment: () => ({ FINNHUB_API_KEY: 'env-key' }),
    });
    expect(key).toBe('env-key');
  });

  it('接缝抛错也退到环境', async () => {
    const seam = { resolve: async () => { throw new Error('domain down'); } };
    const key = await resolveKey({
      credentials: () => seam,
      environment: () => ({ FINNHUB_API_KEY: 'env-key' }),
    });
    expect(key).toBe('env-key');
  });

  it('三级都没有时 undefined，空白值不算 Key', async () => {
    expect(await resolveKey({ environment: () => ({}) })).toBeUndefined();
    expect(await resolveKey({ environment: () => ({ FINNHUB_API_KEY: '  ' }) })).toBeUndefined();
  });

  it('认证头用 X-Finnhub-Token', () => {
    expect(tokenHeaders('abc')).toEqual({ 'X-Finnhub-Token': 'abc' });
  });
});
