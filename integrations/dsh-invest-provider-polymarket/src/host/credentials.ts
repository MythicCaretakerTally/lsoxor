/**
 * Polymarket 的凭据读写面：按连接共享，启动环境变量作为兜底。
 *
 * @module dsh-invest-provider-polymarket/host/credentials
 */

import type { CredentialStoreFactory, ProviderCredentials } from 'dsh-invest';
import { POLYMARKET_CREDENTIAL_FIELDS, POLYMARKET_CREDENTIAL_SCOPE } from '../shared/credentials.ts';

/**
 * 造 Polymarket 的凭据存储。
 * @param credentialStore - 宿主注入的默认存储工厂。
 * @returns provider 自己的凭据读写面。
 */
export function polymarketCredentials(credentialStore: CredentialStoreFactory): ProviderCredentials {
  return credentialStore({
    scope: POLYMARKET_CREDENTIAL_SCOPE,
    fields: POLYMARKET_CREDENTIAL_FIELDS,
    idOf: (target) => target.connectionId ?? target.id,
  });
}
