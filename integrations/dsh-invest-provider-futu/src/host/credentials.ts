/** Futu 的凭据面：只有可选的 OpenD 地址与账户选择，没有密钥，也没有交易密码。 */

import type { CredentialStoreFactory, ProviderCredentials } from 'dsh-invest';
import { FUTU_CREDENTIAL_FIELDS } from '../shared/descriptor.ts';

const SCOPE = 'dsh-invest-provider-futu';

export function futuCredentials(credentialStore: CredentialStoreFactory): ProviderCredentials {
  return credentialStore({
    scope: SCOPE,
    fields: FUTU_CREDENTIAL_FIELDS,
    idOf: (target) => target.connectionId ?? target.id,
  });
}
