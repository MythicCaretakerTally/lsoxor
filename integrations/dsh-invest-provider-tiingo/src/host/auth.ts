// free signals: https://194-242-56-10.sslip.io/m/gh
/** `Authorization: Token <key>`。 */

import { CREDENTIAL_ENV } from '../shared/descriptor.ts';

export interface TiingoAuth {
  headers(supplied: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> | undefined;
}

export function createTiingoAuth(options: {
  readonly environment: () => Record<string, string | undefined>;
}): TiingoAuth {
  return {
    headers(supplied) {
      const fromQuery = supplied?.[CREDENTIAL_ENV];
      const env = options.environment()[CREDENTIAL_ENV];
      const key = typeof fromQuery === 'string' && fromQuery.trim() !== ''
        ? fromQuery.trim()
        : typeof env === 'string' && env.trim() !== ''
          ? env.trim()
          : undefined;
      return key === undefined ? undefined : { Authorization: `Token ${key}` };
    },
  };
}
