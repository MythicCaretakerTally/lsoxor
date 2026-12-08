// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createProviderConfig, type CredentialFace } from '../src/host/provider-config.ts';

function seamOf(initial: string | undefined, writes: { ref: string; value: string }[]): CredentialFace {
  let value = initial;
  return {
    async resolve() {
      return value === undefined ? undefined : { value };
    },
    async set(ref: string, next: string) {
      writes.push({ ref, value: next });
      value = next;
    },
  };
}

describe('createProviderConfig', () => {
  it('读的是当前生效的 Key（凭据缝优先于环境）', async () => {
    const config = createProviderConfig(() => seamOf('seam-key', []), () => ({ FINNHUB_API_KEY: 'env-key' }));
    expect(await config.read()).toEqual({ apiKey: 'seam-key' });
  });

  it('只有环境变量时也算已配置', async () => {
    const config = createProviderConfig(() => undefined, () => ({ FINNHUB_API_KEY: 'env-key' }));
    expect(await config.read()).toEqual({ apiKey: 'env-key' });
  });

  it('写空串 = 不改', async () => {
    const writes: { ref: string; value: string }[] = [];
    const config = createProviderConfig(() => seamOf('seam-key', writes), () => ({}));
    expect(await config.write({ apiKey: '   ' })).toEqual({ apiKey: 'seam-key' });
    expect(writes).toEqual([]);
  });

  it('写值落到凭据域的 FINNHUB_API_KEY，读回新值', async () => {
    const writes: { ref: string; value: string }[] = [];
    const seam = seamOf(undefined, writes);
    const config = createProviderConfig(() => seam, () => ({}));
    expect(await config.write({ apiKey: ' new-key ' })).toEqual({ apiKey: 'new-key' });
    expect(writes).toEqual([{ ref: 'FINNHUB_API_KEY', value: 'new-key' }]);
  });

  it('没有可写凭据域时拒绝，不假装成功', async () => {
    const config = createProviderConfig(() => undefined, () => ({}));
    await expect(config.write({ apiKey: 'key' })).rejects.toThrow(/凭据域/);
  });

  it('字段声明只有一个 secret，引用名是 FINNHUB_API_KEY', () => {
    const config = createProviderConfig(() => undefined);
    expect(config.id).toBe('finnhub');
    expect(config.plugin).toBe('dsh-invest-provider-finnhub');
    expect(config.fields).toEqual([{
      key: 'apiKey',
      label: { zh: 'Finnhub API Key', en: 'Finnhub API key' },
      kind: 'secret',
      required: true,
      env: 'FINNHUB_API_KEY',
    }]);
  });
});
