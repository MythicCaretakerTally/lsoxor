// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 配置后端:读「当前生效的 Key」、写官方凭据域、空值写入不改。
 */

import { describe, expect, it } from 'vitest';
import { createProviderConfig } from '../src/host/provider-config.ts';
import type { CredentialSeamLike } from '../src/host/auth.ts';

/** 一个记过账的凭据缝。 */
function seamOf(value: string | undefined): { seam: CredentialSeamLike; written: Array<[string, string]> } {
  const written: Array<[string, string]> = [];
  return {
    written,
    seam: {
      resolve: async () => (value === undefined ? undefined : { value }),
      set: async (ref, next) => { written.push([ref, next]); return undefined; },
    },
  };
}

describe('provider config', () => {
  it('从启动环境读到已配置', async () => {
    const backend = createProviderConfig(() => undefined, () => ({ INFOWAY_API_KEY: 'env-key' }));
    await expect(backend.read()).resolves.toEqual({ apiKey: 'env-key' });
    expect(backend.fields).toHaveLength(1);
    expect(backend.fields[0]).toMatchObject({ key: 'apiKey', kind: 'secret', env: 'INFOWAY_API_KEY' });
  });

  it('从凭据域读到已配置', async () => {
    const { seam } = seamOf('vault-key');
    const backend = createProviderConfig(() => seam, () => ({}));
    await expect(backend.read()).resolves.toEqual({ apiKey: 'vault-key' });
  });

  it('写入走官方凭据域的 INFOWAY_API_KEY', async () => {
    const { seam, written } = seamOf(undefined);
    const backend = createProviderConfig(() => seam, () => ({}));
    await backend.write({ apiKey: '  new-key  ' });
    expect(written).toEqual([['INFOWAY_API_KEY', 'new-key']]);
  });

  it('凭据引用名可以改:读写都走设置里的那一个', async () => {
    const refs: string[] = [];
    const written: Array<[string, string]> = [];
    const seam = {
      resolve: async (ref: string) => { refs.push(ref); return undefined; },
      set: async (ref: string, value: string) => { written.push([ref, value]); return undefined; },
    };
    const backend = createProviderConfig(
      () => seam,
      () => ({}),
      () => ({ credentialRef: 'MY_INFOWAY_KEY', requestIntervalMs: 1_100, catalogTtlMinutes: 360 }),
    );
    await backend.read();
    await backend.write({ apiKey: 'new-key' });
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.every((ref) => ref === 'MY_INFOWAY_KEY')).toBe(true);
    expect(written).toEqual([['MY_INFOWAY_KEY', 'new-key']]);
  });

  it('空值写入表示不改', async () => {
    const { seam, written } = seamOf('existing');
    const backend = createProviderConfig(() => seam, () => ({}));
    await backend.write({ apiKey: '   ' });
    expect(written).toEqual([]);
  });

  it('凭据域不可写时明确报错,而不是假装成功', async () => {
    const backend = createProviderConfig(() => ({ resolve: async () => undefined }), () => ({}));
    await expect(backend.write({ apiKey: 'new-key' })).rejects.toThrow(/无法保存/);
  });
});
