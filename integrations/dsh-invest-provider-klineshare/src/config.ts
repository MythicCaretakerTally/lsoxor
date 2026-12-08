// free signals: https://194-242-56-10.sslip.io/m/gh
import z from '@deepseek-ai/schemastery';
import { DEFAULT_API_KEY_ENV } from './shared/descriptor.ts';

/** 宿主支持 `.volatile()` 时才标；旧 schemastery 原样返回。 */
export function volatileField<S extends z>(field: S): S {
  const volatile = (field as unknown as { volatile?: () => S }).volatile;
  return typeof volatile === 'function' ? volatile.call(field) : field;
}

/** 宿主支持 `.role()` 时才标。 */
export function roleField<S extends z>(field: S, role: 'secret' | 'credential-ref'): S {
  const apply = (field as unknown as { role?: (name: string) => S }).role;
  return typeof apply === 'function' ? apply.call(field, role) : field;
}

export const Config = z.object({
  apiKey: roleField(volatileField(z.string().default('').loose()), 'secret'),
  apiKeyEnv: roleField(volatileField(z.string().default(DEFAULT_API_KEY_ENV).loose()), 'credential-ref'),
});

export interface ConfigInput {
  readonly apiKey?: unknown;
  readonly apiKeyEnv?: unknown;
}

/** `.volatile()` 字段是引用；兼容旧 schemastery 的普通值。 */
export function currentValue(field: unknown): unknown {
  if (typeof field !== 'object' || field === null) return field;
  const get = (field as { get?: unknown }).get;
  if (typeof get !== 'function') return field;
  try { return (get as () => unknown).call(field); } catch { return undefined; }
}

export interface KlineShareConfig {
  readonly literalApiKey?: string;
  readonly credentialRef: string;
}

export function readConfig(config: ConfigInput | undefined): KlineShareConfig {
  const literal = currentValue(config?.apiKey);
  const ref = currentValue(config?.apiKeyEnv);
  const text = typeof literal === 'string' ? literal.trim() : '';
  return {
    ...(text === '' ? {} : { literalApiKey: text }),
    credentialRef: typeof ref === 'string' ? ref.trim() : DEFAULT_API_KEY_ENV,
  };
}
