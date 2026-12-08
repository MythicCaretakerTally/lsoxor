/**
 * Polymarket 的凭据字段与环境变量名（adapter 与执行器共用一份）。
 *
 * `signatureType` 采用 2026-12 官方文档的取值：
 *  0 EOA、1 Proxy Wallet、2 Safe Wallet、3 Deposit Wallet（POLY_1271）。
 * 私钥只用于 L1 派生 API 凭据与签订单；L2 读请求只需要地址 + API 三元组。
 *
 * @module dsh-invest-provider-polymarket/shared/credentials
 */

import type { ExchangeCredentialField } from 'dsh-invest';

/** 凭据记录的作用域（`<scope>/<account-or-connection-id>`）。 */
export const POLYMARKET_CREDENTIAL_SCOPE = 'dsh-invest-provider-polymarket';

/** 启动环境里的默认变量名。 */
export const POLYMARKET_ENV = {
  privateKey: 'POLYMARKET_PRIVATE_KEY',
  address: 'POLYMARKET_ADDRESS',
  funderAddress: 'POLYMARKET_FUNDER_ADDRESS',
  signatureType: 'POLYMARKET_SIGNATURE_TYPE',
  apiKey: 'POLYMARKET_API_KEY',
  apiSecret: 'POLYMARKET_API_SECRET',
  passphrase: 'POLYMARKET_PASSPHRASE',
} as const;

/** 凭据字段描述。 */
export const POLYMARKET_CREDENTIAL_FIELDS: readonly ExchangeCredentialField[] = [
  {
    key: 'privateKey',
    label: 'Wallet private key (hex, 0x optional)',
    secret: true,
    required: true,
    env: POLYMARKET_ENV.privateKey,
  },
  {
    key: 'address',
    label: 'Signer address (optional; derived from private key)',
    env: POLYMARKET_ENV.address,
  },
  {
    key: 'funderAddress',
    label: 'Funder / maker address (Proxy, Safe, or Deposit Wallet)',
    env: POLYMARKET_ENV.funderAddress,
  },
  {
    key: 'signatureType',
    label: 'Signature type: 0 EOA / 1 Proxy / 2 Safe / 3 Deposit Wallet',
    env: POLYMARKET_ENV.signatureType,
  },
  {
    key: 'apiKey',
    label: 'CLOB API key (optional; derived via L1 when absent)',
    env: POLYMARKET_ENV.apiKey,
  },
  {
    key: 'apiSecret',
    label: 'CLOB API secret (base64)',
    secret: true,
    env: POLYMARKET_ENV.apiSecret,
  },
  {
    key: 'passphrase',
    label: 'CLOB API passphrase',
    secret: true,
    env: POLYMARKET_ENV.passphrase,
  },
];
