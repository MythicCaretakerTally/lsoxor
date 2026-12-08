// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 配置后端：一个 secret 字段，写进官方凭据域的 `FINNHUB_API_KEY`。
 *
 * 读到的是**当前生效**的 Key（工作区 `.env` → 启动环境 → 官方凭据域），所以只写了
 * `.env` 的部署也会显示「已配置」。空值写入 = 不改，不会把已有 Key 清掉。
 *
 * @module dsh-invest-provider-finnhub/host/provider-config
 */

import type { InvestHostCtx, ProviderConfigBackend, ProviderConfigField } from 'dsh-invest';
import { CREDENTIAL_ENV, PLUGIN_NAME, SOURCE_LABEL } from '../shared/descriptor.ts';
import { resolveKey, type CredentialSeamLike } from './auth.ts';

/** 凭据缝里本包用到的两个成员。 */
export interface CredentialFace extends CredentialSeamLike {
  set(ref: string, value: string): Promise<void>;
}

/**
 * 造配置后端（不注册；测试可直接用）。
 * @param credentials - 凭据缝的晚绑定读取。
 * @param environment - 启动环境；缺省 `process.env`。
 * @returns 配置后端。
 */
export function createProviderConfig(
  credentials: () => CredentialFace | undefined,
  environment: () => Record<string, string | undefined> = () => process.env,
): ProviderConfigBackend {
  const fields: ProviderConfigField[] = [{
    key: 'apiKey',
    label: { zh: 'Finnhub API Key', en: 'Finnhub API key' },
    kind: 'secret',
    required: true,
    env: CREDENTIAL_ENV,
  }];
  const read = async (): Promise<Record<string, string>> => ({
    apiKey: (await resolveKey({ credentials, environment })) ?? '',
  });
  return {
    id: 'finnhub',
    label: { ...SOURCE_LABEL },
    plugin: PLUGIN_NAME,
    fields,
    async read() {
      return await read();
    },
    async write(values) {
      const value = typeof values['apiKey'] === 'string' ? values['apiKey'].trim() : '';
      if (value !== '') {
        const host = credentials();
        if (host === undefined || typeof host.set !== 'function') {
          throw new Error('当前部署没有可写的凭据域，无法保存 Key（可以改用 .env 的 FINNHUB_API_KEY）。');
        }
        await host.set(CREDENTIAL_ENV, value);
      }
      return await read();
    },
  };
}

/**
 * 把后端挂到 `ctx.invest.provideProviderConfig`；服务缺席时安静跳过。
 * @param ctx - 宿主 context。
 * @param warn - 诊断出口。
 * @returns 撤销函数（缺席时是空函数）。
 */
export function registerProviderConfig(ctx: InvestHostCtx, warn: (message: string) => void): () => void {
  if (typeof ctx.invest.provideProviderConfig !== 'function') {
    warn('宿主没有 provider 配置面：Finnhub 的 Key 只能从凭据域或 .env 读。');
    return () => { /* 旧核心没有这个面 —— 没有可撤的 */ };
  }
  const backend = createProviderConfig(
    () => ctx.invest.credentials as unknown as CredentialFace | undefined,
    () => process.env,
  );
  try {
    let dispose: (() => void) | undefined;
    ctx.effect(() => {
      dispose = ctx.invest.provideProviderConfig!(backend);
      return dispose;
    }, 'dsh-invest-provider-finnhub:provider-config');
    return () => { dispose?.(); };
  } catch (error) {
    warn(`Finnhub 配置卡片未注册：${error instanceof Error ? error.message : String(error)}`);
    return () => { /* 注册失败没有可撤的 */ };
  }
}
