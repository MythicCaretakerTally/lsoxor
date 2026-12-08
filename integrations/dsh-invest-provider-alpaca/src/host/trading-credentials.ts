// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Alpaca 交易凭据：testnet（官方 Paper Trading）与 live 分开存、分开读。
 *
 * 两把 Key 不能互相冒充：Alpaca 的 Paper 与 Live 是不同的账户与端点。
 * 建连接时由环境提供默认值，已保存账户只能读取自己的记录。
 *
 * @module dsh-invest-provider-alpaca/host/trading-credentials
 */

import { createHash } from 'node:crypto';
import type { CredentialTarget, CredentialStoreFactory, ExchangeCredentialField, ProviderCredentials } from 'dsh-invest';

const SCOPE = 'dsh-invest-provider-alpaca';

/** 两个模式的环境变量前缀；名字是仓库自己的约定，不伪装成 Alpaca 官方变量。 */
export const ALPACA_TRADING_ENV = {
  live: { key: 'APCA_API_KEY_ID', secret: 'APCA_API_SECRET_KEY' },
  testnet: { key: 'APCA_PAPER_API_KEY_ID', secret: 'APCA_PAPER_API_SECRET_KEY' },
} as const;

export function alpacaCredentialFields(mode: 'live' | 'testnet'): ExchangeCredentialField[] {
  const env = ALPACA_TRADING_ENV[mode];
  return [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, env: env.key },
    { key: 'apiSecret', label: 'API Secret', secret: true, required: true, env: env.secret },
  ];
}

/** 连接卡 / 全局配置用的字段表（live 为默认）。 */
export const ALPACA_TRADING_CREDENTIAL_FIELDS: readonly ExchangeCredentialField[] = alpacaCredentialFields('live');

/**
 * 模式感知的凭据面。
 * @param credentialStore - 宿主注入的默认存储工厂。
 * @returns provider 自己的凭据读写面。
 */
export function alpacaCredentials(credentialStore: CredentialStoreFactory): ProviderCredentials {
  function forMode(mode: 'live' | 'testnet') {
    const fields = alpacaCredentialFields(mode);
    // 只有建连接时的探针能使用环境默认值。丢失 grant 的账户不能退回别的账户。
    const probe = credentialStore({ scope: SCOPE + '-' + mode + '-probe', fields });
    const stored = credentialStore({
      scope: SCOPE,
      fields: fields.map(({ env: _env, ...field }) => field),
      // 宿主会截断并规范化 id，避免大小写或长公共前缀使两条记录合并。
      idOf: (target) => {
        const id = target.connectionId ?? target.id;
        // 受管连接的标准 id 已含环境，沿用原记录。
        if (new RegExp('^alpaca-' + mode + '-[a-f0-9]{8}$').test(id)) return id;
        return mode + '-' + createHash('sha256').update(id).digest('hex').slice(0, 48);
      },
    });
    return { probe, stored };
  }
  const stores = { live: forMode('live'), testnet: forMode('testnet') };
  function pick(target: CredentialTarget): ProviderCredentials {
    if (target.mode !== 'testnet' && target.mode !== 'live') throw new Error('alpaca-mode-invalid');
    return stores[target.mode].stored;
  }
  return {
    read: (target) => {
      if (target.connectionId == null && target.id === 'probe-' + target.mode && target.mode !== 'paper') {
        return stores[target.mode].probe.read(target);
      }
      return pick(target).read(target);
    },
    write: (target, values) => pick(target).write(target, values),
    remove: (target) => pick(target).remove(target),
    describe: (target) => pick(target).describe?.(target) ?? Promise.resolve([]),
  };
}
