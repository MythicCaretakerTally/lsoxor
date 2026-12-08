// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥的凭据面：交易记录按环境和连接隔离。
 *
 * @module dsh-invest-provider-longbridge/host/credentials
 */

import type { CredentialStoreFactory, ProviderCredentials } from 'dsh-invest';
import { credentialsFromRecord, dcRegionOf, isOAuth, type LongbridgeCredentials } from './rest.ts';
import { CREDENTIAL_FIELDS } from '../shared/descriptor.ts';

/** 插件作用域；记录键是 `<scope>/<环境>-<连接 id>`。 */
const SCOPE = 'dsh-invest-provider-longbridge-trading';

/**
 * 造长桥的凭据读写面。
 * @param credentialStore - 宿主注入的默认存储工厂。
 * @returns provider 自己的凭据读写面。
 */
export function longbridgeCredentials(credentialStore: CredentialStoreFactory): ProviderCredentials {
  return credentialStore({
    scope: SCOPE,
    fields: CREDENTIAL_FIELDS.map(({ env: _env, ...field }) => field),
    idOf: (target) => `${target.mode}-${target.connectionId ?? target.id}`,
  });
}

/** 官方 FAQ Q2：OAuth 和 LBUS 都可能静默忽略 x-papertrading。 */
export function tradingCredentials(
  mode: string,
  values: Readonly<Record<string, string>> | undefined,
): LongbridgeCredentials | undefined {
  const credentials = credentialsFromRecord(values);
  if (credentials === undefined || mode === 'live') return credentials;
  if (mode !== 'testnet' || isOAuth(credentials) || dcRegionOf(credentials) === 'us') return undefined;
  return credentials;
}
