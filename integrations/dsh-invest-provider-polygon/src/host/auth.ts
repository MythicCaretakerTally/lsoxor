// free signals: https://194-242-56-10.sslip.io/m/gh
/** Key 解析：工作区凭据优先，其次启动环境。 */

import { CREDENTIAL_ENV } from '../shared/descriptor.ts';

export interface PolygonAuth {
  resolve(supplied: Readonly<Record<string, string>> | undefined): Promise<string | undefined>;
}

export function createPolygonAuth(options: {
  readonly environment: () => Record<string, string | undefined>;
  readonly store?: () => { get(name: string): string | undefined } | undefined;
}): PolygonAuth {
  return {
    async resolve(supplied) {
      const fromQuery = supplied?.[CREDENTIAL_ENV];
      if (typeof fromQuery === 'string' && fromQuery.trim() !== '') return fromQuery.trim();
      const store = options.store?.();
      const stored = store?.get(CREDENTIAL_ENV);
      if (typeof stored === 'string' && stored.trim() !== '') return stored.trim();
      const env = options.environment()[CREDENTIAL_ENV];
      return typeof env === 'string' && env.trim() !== '' ? env.trim() : undefined;
    },
  };
}
