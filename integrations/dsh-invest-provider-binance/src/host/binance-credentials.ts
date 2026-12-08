// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 的凭据面：三个市场各自一组环境变量，记录按连接共享。
 *
 * 与 ccxt provider 同一条分工：provider 声明字段与地址，宿主注入默认存储实现
 * （官方凭据域 + 启动环境兜底）。核心不读这里的任何值。
 *
 * @module dsh-invest-provider-binance/host/credentials
 */

import type {
  CredentialStoreFactory,
  ExchangeCredentialField,
  ProviderCredentials,
} from 'dsh-invest';
import type { CredentialPrefixDefaults } from './binance-rest.ts';

/** 插件作用域；记录键是 `<scope>/<连接 id>`。 */
const SCOPE = 'dsh-invest-provider-binance';

/** 一个市场、一个模式的凭据字段。 */
export function binanceCredentialFields(
  mode: 'live' | 'testnet',
  prefixes: CredentialPrefixDefaults,
): ExchangeCredentialField[] {
  const prefix = mode === 'testnet' ? prefixes.testnet : prefixes.live;
  return [
    { key: 'apiKey', label: 'API Key', required: true, env: `${prefix}_API_KEY` },
    { key: 'apiSecret', label: 'API Secret', secret: true, required: true, env: `${prefix}_API_SECRET` },
  ];
}

/**
 * 造一份模式感知的凭据面。
 * @param credentialStore - 宿主注入的默认存储工厂。
 * @param prefixes - 该市场的环境变量前缀（live / testnet）。
 * @returns provider 自己的凭据读写面。
 */
export function binanceCredentials(
  credentialStore: CredentialStoreFactory,
  prefixes: CredentialPrefixDefaults,
): ProviderCredentials {
  const stores = {
    live: credentialStore({
      scope: SCOPE,
      fields: binanceCredentialFields('live', prefixes),
      idOf: (target) => target.connectionId ?? target.id,
    }),
    testnet: credentialStore({
      scope: SCOPE,
      fields: binanceCredentialFields('testnet', prefixes),
      idOf: (target) => target.connectionId ?? target.id,
    }),
  } as const;
  const pick = (mode: 'live' | 'testnet'): ProviderCredentials => (mode === 'testnet' ? stores.testnet : stores.live);
  return {
    read: (target) => pick(target.mode === 'testnet' ? 'testnet' : 'live').read(target),
    write: (target, values) => pick(target.mode === 'testnet' ? 'testnet' : 'live').write(target, values),
    remove: async (target) => {
      await Promise.all([stores.live.remove(target), stores.testnet.remove(target)]);
    },
    describe: (target) => pick(target.mode === 'testnet' ? 'testnet' : 'live').describe?.(target) ?? Promise.resolve([]),
  };
}
