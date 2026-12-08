// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** Key 解析：工作区凭据优先，其次启动环境。 */

import type { CredentialSeam } from 'dsh-invest';
import { CREDENTIAL_ENV } from '../shared/descriptor.ts';

export interface TwelveAuth {
  resolve(supplied: Readonly<Record<string, string>> | undefined): Promise<string | undefined>;
}

export function createTwelveAuth(options: {
  readonly environment: () => Record<string, string | undefined>;
  readonly store?: () => { get(name: string): string | undefined } | undefined;
  /** 宿主凭据缝：工作区 `.env` → 启动环境 → 官方凭据域。 */
  readonly credentials?: () => CredentialSeam | undefined;
}): TwelveAuth {
  return {
    async resolve(supplied) {
      const fromQuery = supplied?.[CREDENTIAL_ENV];
      if (typeof fromQuery === 'string' && fromQuery.trim() !== '') return fromQuery.trim();
      try {
        const resolved = await options.credentials?.()?.resolve(CREDENTIAL_ENV);
        const value = resolved?.value;
        if (typeof value === 'string' && value.trim() !== '') return value.trim();
      } catch {
        // 凭据域坏了就退到下一层；缺 Key 的错误由调用方统一给出。
      }
      const store = options.store?.();
      const stored = store?.get(CREDENTIAL_ENV);
      if (typeof stored === 'string' && stored.trim() !== '') return stored.trim();
      const env = options.environment()[CREDENTIAL_ENV];
      return typeof env === 'string' && env.trim() !== '' ? env.trim() : undefined;
    },
  };
}
