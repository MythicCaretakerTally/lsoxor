// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Finnhub 的认证：一次请求解析一次。
 *
 * 顺序固定：显式注入的 `q.credentials` → 宿主凭据接缝（工作区 `.env` > 启动环境 >
 * 官方凭据域）→ 启动环境。Key 只进请求头 `X-Finnhub-Token`，不进 URL。
 *
 * @module dsh-invest-provider-finnhub/host/auth
 */

import { CREDENTIAL_ENV } from '../shared/descriptor.ts';

/** 凭据接缝里本包用到的成员（`ctx.invest.credentials` 的结构子集）。 */
export interface CredentialSeamLike {
  resolve(ref: string, workspaceRoot?: string): Promise<{ readonly value?: string } | undefined>;
}

/** 解析 Key 需要的宿主面。 */
export interface FinnhubAuthOptions {
  readonly credentials?: () => CredentialSeamLike | undefined;
  readonly environment?: () => Record<string, string | undefined>;
}

/** 嵌入方显式注入的凭据。 */
export type SuppliedCredentials = Readonly<Record<string, string>> | undefined;

/**
 * 把一组候选收窄成一个非空 Key。
 * @param value - 候选值。
 * @returns 去掉首尾空白后的 Key；空串/非字符串返回 undefined。
 */
function clean(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * 读当前生效的 Key。
 * @param options - 宿主面与显式注入。
 * @returns Key；三级都没有时 undefined。
 */
export async function resolveKey(
  options: FinnhubAuthOptions & { readonly supplied?: SuppliedCredentials },
): Promise<string | undefined> {
  const supplied = options.supplied;
  const injected = clean(supplied?.[CREDENTIAL_ENV]) ?? clean(supplied?.['apiKey']);
  if (injected !== undefined) return injected;

  const seam = options.credentials?.();
  if (seam !== undefined) {
    try {
      const resolved = await seam.resolve(CREDENTIAL_ENV);
      const value = clean(resolved?.value);
      if (value !== undefined) return value;
    } catch {
      // 凭据域坏了就退到启动环境：缺 Key 的错误由请求层统一给出。
    }
  }

  const environment = options.environment ?? (() => process.env);
  return clean(environment()[CREDENTIAL_ENV]);
}

/**
 * 认证请求头。
 * @param key - API Key。
 * @returns 只含一个头的对象。
 */
export function tokenHeaders(key: string): Readonly<Record<string, string>> {
  return { 'X-Finnhub-Token': key };
}
