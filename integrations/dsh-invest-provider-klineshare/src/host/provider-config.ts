// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ProviderConfigBackend, ProviderConfigField } from 'dsh-invest';
import { DEFAULT_API_KEY_ENV, PLUGIN_NAME, SOURCE_LABEL } from '../shared/descriptor.ts';
import type { KlineShareConfig } from '../config.ts';

export interface CredentialsFace {
  resolve(ref: string): Promise<{ readonly value?: string } | undefined>;
  set(ref: string, value: string): Promise<void>;
}

export function createProviderConfig(
  options: () => KlineShareConfig,
  credentials: () => CredentialsFace | undefined,
  environment: () => Record<string, string | undefined> = () => process.env,
): ProviderConfigBackend {
  const refOf = (): string => options().credentialRef || DEFAULT_API_KEY_ENV;
  const fields: ProviderConfigField[] = [{
    key: 'apiKey',
    label: { zh: 'KlineShare API Key', en: 'KlineShare API Key' },
    kind: 'secret',
    required: true,
    env: refOf(),
  }];
  const backend: ProviderConfigBackend = {
    id: 'klineshare',
    label: { ...SOURCE_LABEL },
    description: {
      zh: 'KlineShare A 股 / ETF 行情所需的 Key。留空保存表示不改。',
      en: 'API key for KlineShare A-share and ETF data. Saving empty changes nothing.',
    },
    plugin: PLUGIN_NAME,
    fields,
    async read() {
      const current = options();
      if (current.literalApiKey !== undefined) return { apiKey: current.literalApiKey };
      const host = credentials();
      let value = '';
      if (host !== undefined) {
        try { value = (await host.resolve(refOf()))?.value ?? ''; } catch { value = ''; }
      }
      return { apiKey: value === '' ? environment()[refOf()] ?? '' : value };
    },
    async write(values) {
      if (options().literalApiKey !== undefined) {
        throw new Error('配置里的明文 apiKey 优先级更高；请先清掉它，再在这里保存。');
      }
      const value = typeof values['apiKey'] === 'string' ? values['apiKey'].trim() : '';
      if (value !== '') {
        const host = credentials();
        if (host === undefined) throw new Error('当前部署没有凭据域，无法保存 Key');
        await host.set(refOf(), value);
      }
      return await backend.read();
    },
  };
  return backend;
}

export interface ProviderConfigHost {
  readonly invest: {
    provideProviderConfig?(backend: ProviderConfigBackend): () => void;
    readonly credentials?: CredentialsFace;
  };
  effect(fn: () => (() => void) | void, label?: string): unknown;
}

export function registerProviderConfig(
  ctx: ProviderConfigHost,
  options: () => KlineShareConfig,
  warn: (message: string) => void,
): void {
  if (typeof ctx.invest.provideProviderConfig !== 'function') return;
  const backend = createProviderConfig(options, () => ctx.invest.credentials, () => process.env);
  try {
    ctx.effect(() => ctx.invest.provideProviderConfig!(backend), 'klineshare:provider-config');
  } catch (error) {
    warn(`provider 配置未注册:${error instanceof Error ? error.message : String(error)}`);
  }
}
