// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Kalshi 的凭据面：按账户/连接共享，live 与 demo 各一组环境变量默认值。
 *
 * - live:    `KALSHI_API_KEY_ID` / `KALSHI_PRIVATE_KEY`
 * - testnet: `KALSHI_DEMO_API_KEY_ID` / `KALSHI_DEMO_PRIVATE_KEY`
 *
 * 记录优先，环境变量只是默认值。值只在调用点读取，不缓存、不入日志或错误消息。
 *
 * @module dsh-invest-provider-kalshi/host/credentials
 */

import type {
  CredentialStoreFactory,
  ExchangeCredentialField,
  ProviderCredentials,
} from 'dsh-invest';
import { DEMO_CREDENTIAL_ENV, LIVE_CREDENTIAL_ENV } from '../shared/descriptor.ts';
import { executionError } from './execution-error.ts';
import { normalizePem, type KalshiCredentials } from './trading-auth.ts';

/** 插件作用域；记录键是 `<scope>/<连接 id>`。 */
const SCOPE = 'dsh-invest-provider-kalshi';

/** live 的字段声明（也是 manifest 的 `execution.credential` / adapter 字段）。 */
export const KALSHI_CREDENTIAL_FIELDS: readonly ExchangeCredentialField[] = [
  { key: 'keyId', label: 'Kalshi API Key ID', secret: true, required: true, env: LIVE_CREDENTIAL_ENV.keyId },
  {
    key: 'privateKey',
    label: 'Kalshi Private Key (PEM)',
    secret: true,
    required: true,
    multiline: true,
    env: LIVE_CREDENTIAL_ENV.privateKey,
  },
  { key: 'subaccount', label: 'Kalshi Subaccount (0–63, default 0)', required: false },
];

/**
 * 模式感知的字段声明。
 * @param mode - live 或 testnet（demo）。
 * @returns 该模式的字段与环境变量名。
 */
export function kalshiCredentialFields(mode: 'live' | 'testnet'): readonly ExchangeCredentialField[] {
  const env = mode === 'testnet' ? DEMO_CREDENTIAL_ENV : LIVE_CREDENTIAL_ENV;
  return KALSHI_CREDENTIAL_FIELDS.map((field) => {
    if (field.key !== 'keyId' && field.key !== 'privateKey') return field;
    return { ...field, env: env[field.key] };
  });
}

/** 缺少凭据时给人看的一句话（不含任何凭据值）。 */
export const MISSING_CREDENTIALS_MESSAGE = 'Kalshi 交易凭据未配置：请在 设置 → 交易所连接 填 Kalshi API Key ID 与私钥 PEM；'
  + '或用 live 的 KALSHI_API_KEY_ID / KALSHI_PRIVATE_KEY、'
  + 'demo 的 KALSHI_DEMO_API_KEY_ID / KALSHI_DEMO_PRIVATE_KEY。';

/**
 * 把一份字段记录（凭据存储 / 探针输入）折成签名用的凭据。
 *
 * 记录里的非空字段优先，缺的那一项按模式用环境变量补。两个空/缺一不可。
 * @param supplied - 记录值或 undefined。
 * @param mode - 决定环境变量名。
 * @param env - 环境变量面（测试可注入 `{}`）。
 * @returns 凭据或 undefined。
 */
export function resolveKalshiCredentials(
  supplied: Readonly<Record<string, string>> | undefined,
  mode: 'live' | 'testnet',
  env: Readonly<Record<string, string | undefined>> = process.env,
): (KalshiCredentials & { readonly subaccount: number }) | undefined {
  const names = mode === 'testnet' ? DEMO_CREDENTIAL_ENV : LIVE_CREDENTIAL_ENV;
  const pick = (key: 'keyId' | 'privateKey'): string | undefined => {
    const own = supplied?.[key]?.trim();
    if (own !== undefined && own !== '') return own;
    const ambient = env[names[key]]?.trim();
    return ambient === undefined || ambient === '' ? undefined : ambient;
  };
  const keyId = pick('keyId');
  const privateKeyText = pick('privateKey');
  if (keyId === undefined || privateKeyText === undefined) return undefined;
  const privateKey = normalizePem(privateKeyText);
  if (privateKey === '') return undefined;
  const subaccount = supplied?.['subaccount']?.trim() || '0';
  if (!/^(?:0|[1-9][0-9]?)$/.test(subaccount) || Number(subaccount) > 63) return undefined;
  return { keyId, privateKey, subaccount: Number(subaccount) };
}

/**
 * 造一份模式感知的凭据面。
 *
 * 与 Binance 同一条：live/testnet 各自一份字段声明（环境变量名不同），读写时按
 * target.mode 选。两套记录分开保存和删除，避免 mode 切换导致相同连接 ID 串用密钥。
 * @param credentialStore - 宿主注入的默认存储工厂。
 * @returns provider 自己的凭据读写面。
 */
export function kalshiCredentials(credentialStore: CredentialStoreFactory): ProviderCredentials {
  const stores = {
    live: credentialStore({
      scope: SCOPE + '-live',
      fields: kalshiCredentialFields('live'),
      idOf: (target) => target.connectionId ?? target.id,
    }),
    testnet: credentialStore({
      scope: SCOPE + '-testnet',
      fields: kalshiCredentialFields('testnet'),
      idOf: (target) => target.connectionId ?? target.id,
    }),
  } as const;
  const pick = (mode: string): ProviderCredentials => {
    if (mode !== 'testnet' && mode !== 'live') throw executionError('unauthorized', 'kalshi-mode-invalid');
    return stores[mode];
  };
  return {
    read: (target) => pick(target.mode).read(target),
    write: (target, values) => pick(target.mode).write(target, values),
    remove: (target) => pick(target.mode).remove(target),
    describe: (target) => pick(target.mode).describe?.(target) ?? Promise.resolve([]),
  };
}
