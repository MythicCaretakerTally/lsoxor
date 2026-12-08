// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 的 provider 配置后端:把「有没有 Key」摆到投资面板与插件页的行页上。
 *
 * 只做一件事:一个 secret 字段,读到的是**当前生效**的 Key(明文配置 → 凭据域 →
 * 启动环境),写的是官方凭据域里那条引用。Key 本身不进 URL、不进日志、不进
 * 任何返回值 —— 宿主投影只留 `configured` 与掩码。
 *
 * 与配置里的 `apiKey` 的关系:明文 `apiKey` 优先级更高(逃生口)。所以它在时
 * **拒绝写入**并说明原因,而不是让用户存下一把永远不生效的 Key。
 *
 * @module dsh-invest-provider-fmp/host/provider-config
 */

import type { ProviderConfigBackend, ProviderConfigField } from 'dsh-invest';
import { DEFAULT_API_KEY_ENV, PLUGIN_NAME, SOURCE_LABEL } from '../shared/descriptor.ts';
import type { FmpCredentialOptions } from './auth.ts';

/** 凭据缝里这个后端真正用到的两个方法(读值与写值)。 */
export interface CredentialsFace {
  resolve(ref: string): Promise<{ readonly value?: string } | undefined>;
  set(ref: string, value: string): Promise<void>;
}

/** 造一份 FMP 的配置后端(不注册;测试可直接用)。 */
export function createProviderConfig(
  options: () => FmpCredentialOptions,
  credentials: () => CredentialsFace | undefined,
  environment: () => Record<string, string | undefined> = () => process.env,
): ProviderConfigBackend {
  const refOf = (): string => options().credentialRef || DEFAULT_API_KEY_ENV;
  const fields: ProviderConfigField[] = [
    {
      key: 'apiKey',
      label: { zh: 'FMP API Key', en: 'FMP API Key' },
      kind: 'secret',
      required: true,
      env: refOf(),
    },
  ];
  const backend: ProviderConfigBackend = {
    id: 'fmp',
    label: { ...SOURCE_LABEL },
    description: {
      zh: 'FMP 美股行情所需的 Key。留空保存表示不改;要删除请到凭据域里处理。',
      en: 'The key FMP US quotes need. Saving an empty value changes nothing; remove it in the credential store instead.',
    },
    plugin: PLUGIN_NAME,
    fields,
    async read() {
      const current = options();
      // 明文配置优先(与 auth.ts 的三级来源一致),否则界面会显示「未配置」而请求是通的。
      if (current.literalApiKey !== undefined) return { apiKey: current.literalApiKey };
      const host = credentials();
      let value = '';
      if (host !== undefined) {
        try {
          value = (await host.resolve(refOf()))?.value ?? '';
        } catch {
          // 凭据域坏了不该让界面变成「保存成功」:如实答「没读到」,再退到启动环境。
          value = '';
        }
      }
      // 只导出环境变量的部署也要显示「已配置」:auth 的第三级来源就是它。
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
  options: () => FmpCredentialOptions,
  warn: (message: string) => void,
): () => void {
  if (typeof ctx.invest.provideProviderConfig !== 'function') return () => { /* 旧核心没有这个面 */ };
  const backend = createProviderConfig(options, () => ctx.invest.credentials, () => process.env);
  try {
    let dispose: (() => void) | undefined;
    ctx.effect(() => {
      dispose = ctx.invest.provideProviderConfig!(backend);
      return dispose;
    }, 'fmp:provider-config');
    return () => { dispose?.(); };
  } catch (error) {
    warn(`provider 配置未注册:${error instanceof Error ? error.message : String(error)}`);
    return () => { /* 注册失败没有可撤的 */ };
  }
}
