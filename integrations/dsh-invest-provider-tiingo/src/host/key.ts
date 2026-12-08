// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 从宿主凭据缝取 Key，折成 `auth.headers` 认的注入值。
 *
 * 目录切面拿不到 `q.credentials`，所以不能只靠请求参数；工作区 `.env` 与官方
 * 凭据域都在缝后面，先问缝、再交给 `auth` 回退启动环境。
 *
 * @module dsh-invest-provider-tiingo/host/key
 */

import type { CredentialSeam } from 'dsh-invest';
import { CREDENTIAL_ENV } from '../shared/descriptor.ts';

/** 解析 Key 需要的依赖。 */
export interface KeyOptions {
  /** 宿主的凭据缝（`ctx.invest.credentials`）。 */
  readonly credentials?: () => CredentialSeam | undefined;
}

/**
 * 把凭据缝里的 Key 包成 `{ TIINGO_API_KEY: value }`。
 * @param options - 凭据缝。
 * @param supplied - 嵌入方显式注入的值（优先级最高）。
 * @returns 注入值；都没有时 undefined，由 `auth` 回退启动环境。
 */
export async function suppliedKey(
  options: KeyOptions,
  supplied?: Readonly<Record<string, string>>,
): Promise<Readonly<Record<string, string>> | undefined> {
  try {
    const resolved = await options.credentials?.()?.resolve(CREDENTIAL_ENV);
    const value = resolved?.value?.trim();
    if (value !== undefined && value !== '') return { [CREDENTIAL_ENV]: value };
  } catch {
    // 凭据域坏了就退回启动环境：缺 Key 的错误由 auth 统一给出。
  }
  return supplied;
}
