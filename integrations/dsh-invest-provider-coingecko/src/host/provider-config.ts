/**
 * CoinGecko 的 provider 配置后端:一个**可选**的 Key。
 *
 * 没有 Key 也能用(公共端点,按 IP 限速);有 Key 时请求头带它。两条来源顺序与
 * `auth.ts` 一致:配置明文 → 凭据域 → 启动环境。写只写凭据域里那条引用。
 *
 * @module dsh-invest-provider-coingecko/host/provider-config
 */

import type { ProviderConfigBackend, ProviderConfigField } from 'dsh-invest';
import { DEFAULT_API_KEY_ENV, DETAIL_LABEL, PLUGIN_NAME } from '../shared/descriptor.ts';
import type { CoingeckoCredentialOptions } from './auth.ts';

/** 凭据缝里这个后端真正用到的两个方法(读值与写值)。 */
export interface CredentialsFace {
  resolve(ref: string): Promise<{ readonly value?: string } | undefined>;
  set(ref: string, value: string): Promise<void>;
}

/** 造一份 CoinGecko 的配置后端(不注册;测试可直接用)。 */
export function createProviderConfig(
  options: () => CoingeckoCredentialOptions,
  credentials: () => CredentialsFace | undefined,
  environment: () => Record<string, string | undefined> = () => process.env,
): ProviderConfigBackend {
  const refOf = (): string => options().credentialRef || DEFAULT_API_KEY_ENV;
  const fields: ProviderConfigField[] = [
    {
      key: 'apiKey',
      label: { zh: 'CoinGecko Demo API Key', en: 'CoinGecko Demo API Key' },
      kind: 'secret',
      env: refOf(),
      description: {
        zh: '可选。留空走公共端点(按 IP 限速);填了优先用 Key,每次请求解析。',
        en: 'Optional. Empty uses the public endpoint (IP rate-limited); a key is used first and resolved per request.',
      },
    },
  ];
  const backend: ProviderConfigBackend = {
    id: 'coingecko',
    label: { ...DETAIL_LABEL },
    description: {
      zh: 'CoinGecko 币种资料的可选 Key。留空保存表示不改;要删除请到凭据域里处理。',
      en: 'Optional key for CoinGecko coin profiles. Saving an empty value changes nothing; remove it in the credential store instead.',
    },
    plugin: PLUGIN_NAME,
    fields,
    async read() {
      const current = options();
      if (current.literalApiKey !== undefined) return { apiKey: current.literalApiKey };
      const host = credentials();
      let value = '';
      if (host !== undefined) {
        try {
          value = (await host.resolve(refOf()))?.value ?? '';
        } catch {
          value = '';
        }
      }
      return { apiKey: value === '' ? environment()[refOf()] ?? '' : value };
    },
    async write(values) {
      if (options().literalApiKey !== undefined) {
        throw new Error('配置里的明文 apiKey 优先级更高;请先在 cordis.yml 里清掉它,再在这里保存。');
      }
      const value = typeof values['apiKey'] === 'string' ? values['apiKey'].trim() : '';
      if (value !== '') {
        const host = credentials();
        if (host === undefined) throw new Error('当前部署没有凭据域,无法保存 Key');
        await host.set(refOf(), value);
      }
      return await backend.read();
    },
  };
  return backend;
}

/** 宿主上这个后端用到的两个面。 */
export interface ProviderConfigHost {
  readonly invest: {
    provideProviderConfig?(backend: ProviderConfigBackend): () => void;
    readonly credentials?: CredentialsFace;
  };
  effect(fn: () => (() => void) | void, label?: string): unknown;
}

/**
 * 把后端挂到 `ctx.invest.provideProviderConfig`;服务缺席时安静跳过。
 * @param ctx - 宿主 context。
 * @param options - 每次读当前配置。
 * @param warn - 诊断出口。
 * @returns 撤销函数(缺席时是空函数)。
 */
export function registerProviderConfig(
  ctx: ProviderConfigHost,
  options: () => CoingeckoCredentialOptions,
  warn: (message: string) => void,
): () => void {
  if (typeof ctx.invest.provideProviderConfig !== 'function') return () => { /* 旧核心没有这个面 */ };
  const backend = createProviderConfig(options, () => ctx.invest.credentials, () => process.env);
  try {
    let dispose: (() => void) | undefined;
    ctx.effect(() => {
      dispose = ctx.invest.provideProviderConfig!(backend);
      return dispose;
    }, 'coingecko:provider-config');
    return () => { dispose?.(); };
  } catch (error) {
    warn(`provider 配置未注册:${error instanceof Error ? error.message : String(error)}`);
    return () => { /* 注册失败没有可撤的 */ };
  }
}
