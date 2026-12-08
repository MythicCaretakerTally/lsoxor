// free signals: https://194-242-56-10.sslip.io/m/gh
import { credentialMissingError } from './errors.ts';
import type { KlineShareConfig } from '../config.ts';

export interface CredentialsLike {
  resolve(ref: unknown): Promise<{ readonly value?: unknown } | undefined> | { readonly value?: unknown } | undefined;
}

export interface AuthOptions {
  readonly options: () => KlineShareConfig;
  readonly credentials?: () => unknown;
  readonly environment?: () => Record<string, string | undefined>;
}

export interface Auth {
  resolve(): Promise<string>;
  refName(): string;
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

function isCredentials(value: unknown): value is CredentialsLike {
  return typeof value === 'object' && value !== null
    && typeof (value as { resolve?: unknown }).resolve === 'function';
}

/** 每次请求重新解析：配置 > 凭据域 > 启动环境。 */
export function createAuth(options: AuthOptions): Auth {
  const environment = options.environment ?? (() => process.env);
  return {
    refName: () => options.options().credentialRef,
    async resolve() {
      const current = options.options();
      const literal = textOf(current.literalApiKey);
      if (literal !== undefined) return literal;
      const ref = textOf(current.credentialRef);
      if (ref === undefined) throw credentialMissingError('apiKeyEnv');
      const credentials = options.credentials?.();
      if (isCredentials(credentials)) {
        try {
          const value = textOf((await credentials.resolve(ref))?.value);
          if (value !== undefined) return value;
        } catch { /* 落到环境变量 */ }
      }
      const ambient = textOf(environment()[ref]);
      if (ambient !== undefined) return ambient;
      throw credentialMissingError(ref);
    },
  };
}
