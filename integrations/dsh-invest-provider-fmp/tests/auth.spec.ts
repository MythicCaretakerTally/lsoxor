// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 凭据解析:三级来源、优先级、以及「缺 Key 是一条可重试的说明」。
 * @module tests/auth
 */

import { describe, expect, it } from 'vitest';
import { createFmpAuth, type FmpAuthOptions } from '../src/host/auth.ts';
import { FmpError } from '../src/host/errors.ts';

/** 造一个解析器。 */
function authOf(overrides: Partial<FmpAuthOptions> & {
  readonly literalApiKey?: string;
  readonly credentialRef?: string;
} = {}): ReturnType<typeof createFmpAuth> {
  const { literalApiKey, credentialRef, ...rest } = overrides;
  return createFmpAuth({
    options: () => ({
      ...(literalApiKey === undefined ? {} : { literalApiKey }),
      credentialRef: credentialRef ?? 'FMP_API_KEY',
    }),
    environment: () => ({}),
    ...rest,
  });
}

describe('createFmpAuth', () => {
  it('明文 Key 优先于凭据域(逃生口)', async () => {
    const auth = authOf({
      literalApiKey: 'literal',
      credentials: () => ({ resolve: () => ({ value: 'from-credentials' }) }),
    });
    await expect(auth.resolve()).resolves.toBe('literal');
  });

  it('凭据域其次,值被 trim', async () => {
    const auth = authOf({
      credentials: () => ({ resolve: async () => ({ value: '  secret  ' }) }),
    });
    await expect(auth.resolve()).resolves.toBe('secret');
  });

  it('凭据域返回同步对象也认(不假设它一定给 Promise)', async () => {
    const auth = authOf({ credentials: () => ({ resolve: () => ({ value: 'sync' }) }) });
    await expect(auth.resolve()).resolves.toBe('sync');
  });

  it('凭据域缺席 → 启动环境', async () => {
    const auth = authOf({
      credentials: () => undefined,
      environment: () => ({ FMP_API_KEY: 'from-env' }),
    });
    await expect(auth.resolve()).resolves.toBe('from-env');
  });

  it('凭据域抛错时退到环境,而不是把请求打成裸异常', async () => {
    const auth = authOf({
      credentials: () => ({ resolve: () => { throw new Error('凭据文件不可读'); } }),
      environment: () => ({ FMP_API_KEY: 'from-env' }),
    });
    await expect(auth.resolve()).resolves.toBe('from-env');
  });

  it('三级都空 → 可读的失败说明,且点出该配什么', async () => {
    const auth = authOf({ credentialRef: 'MY_FMP_KEY' });
    await expect(auth.resolve()).rejects.toThrow(/缺少 API Key/);
    await expect(auth.resolve()).rejects.toThrow(/MY_FMP_KEY/);
    const error = await auth.resolve().catch((one: unknown) => one);
    expect(error).toBeInstanceOf(FmpError);
    expect((error as FmpError).code).toBe('upstream-error');
  });

  it('引用名被清空 = 明确不查凭据/环境(不偷偷用默认名)', async () => {
    const auth = authOf({
      credentialRef: '',
      credentials: () => ({ resolve: () => ({ value: 'should-not-be-used' }) }),
      environment: () => ({ FMP_API_KEY: 'should-not-be-used' }),
    });
    await expect(auth.resolve()).rejects.toThrow(/缺少 API Key/);
  });

  it('每次解析都重新读配置(在线改引用名立即生效)', async () => {
    let ref = 'FIRST';
    const auth = createFmpAuth({
      options: () => ({ credentialRef: ref }),
      environment: () => ({ FIRST: 'one', SECOND: 'two' }),
    });
    await expect(auth.resolve()).resolves.toBe('one');
    ref = 'SECOND';
    await expect(auth.resolve()).resolves.toBe('two');
    expect(auth.refName()).toBe('SECOND');
  });
});
