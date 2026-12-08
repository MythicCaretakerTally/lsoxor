/**
 * 凭据解析:Key 是**可选**的,三级来源优先,任何一级坏了都退到「没有 Key」。
 *
 * 与 FMP 的差别就在第一条用例:没配 Key 时走公共端点，不算错误。其余用例钉住
 * 值只活在解析结果里、不落日志、不在引用名被清空时偷偷回退默认名。
 *
 * @module tests/auth
 */

import { describe, expect, it } from 'vitest';
import { createCoingeckoAuth, type CoingeckoAuthOptions } from '../src/host/auth.ts';

/** 造一个解析器。 */
function authOf(overrides: Partial<CoingeckoAuthOptions> & {
  readonly literalApiKey?: string;
  readonly credentialRef?: string;
} = {}): ReturnType<typeof createCoingeckoAuth> {
  const { literalApiKey, credentialRef, ...rest } = overrides;
  return createCoingeckoAuth({
    options: () => ({
      ...(literalApiKey === undefined ? {} : { literalApiKey }),
      credentialRef: credentialRef ?? 'COINGECKO_API_KEY',
    }),
    environment: () => ({}),
    ...rest,
  });
}

describe('createCoingeckoAuth', () => {
  it('三级都空 → undefined(走公共端点),不是缺 Key 错误', async () => {
    await expect(authOf().resolve()).resolves.toBeUndefined();
  });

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
      environment: () => ({ COINGECKO_API_KEY: 'from-env' }),
    });
    await expect(auth.resolve()).resolves.toBe('from-env');
  });

  it('凭据域抛错时退到环境,而不是把公共端点打成裸异常', async () => {
    const auth = authOf({
      credentials: () => ({ resolve: () => { throw new Error('凭据文件不可读'); } }),
      environment: () => ({ COINGECKO_API_KEY: 'from-env' }),
    });
    await expect(auth.resolve()).resolves.toBe('from-env');
  });

  it('引用名被清空 = 明确不查凭据/环境(不偷偷用默认名)', async () => {
    const auth = authOf({
      credentialRef: '',
      credentials: () => ({ resolve: () => ({ value: 'should-not-be-used' }) }),
      environment: () => ({ COINGECKO_API_KEY: 'should-not-be-used' }),
    });
    await expect(auth.resolve()).resolves.toBeUndefined();
  });

  it('每次解析都重新读配置(在线改引用名立即生效)', async () => {
    let ref = 'FIRST';
    const auth = createCoingeckoAuth({
      options: () => ({ credentialRef: ref }),
      environment: () => ({ FIRST: 'one', SECOND: 'two' }),
    });
    await expect(auth.resolve()).resolves.toBe('one');
    ref = 'SECOND';
    await expect(auth.resolve()).resolves.toBe('two');
    expect(auth.refName()).toBe('SECOND');
  });

  it('环境里是空串等同于没配', async () => {
    const auth = authOf({ environment: () => ({ COINGECKO_API_KEY: '   ' }) });
    await expect(auth.resolve()).resolves.toBeUndefined();
  });
});
