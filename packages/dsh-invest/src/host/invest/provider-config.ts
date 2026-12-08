// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 提供商配置的注册表（host 半）。
 *
 * provider 在 `apply` 里注册一份后端实现；核心不解释字段，只做三件事：id 去重、
 * 形状校验、把读/写委托回去。投影成 wire 时由 `provider-config-routes` 负责把
 * secret 字段从值里拿掉。
 *
 * @module dsh-invest/host/invest/provider-config
 */

import type { ProviderConfigBackend, ProviderConfigField } from '../../shared/provider-config.ts';

/** 注册表。 */
export interface ProviderConfigRegistry {
  /** 注册；同一个 id 再次注册抛错。返回 disposer。 */
  register(backend: ProviderConfigBackend): () => void;
  get(id: string): ProviderConfigBackend | undefined;
  list(): readonly ProviderConfigBackend[];
  /** 单调递增；界面/agent 用它判断注册表有没有变。 */
  revision(): number;
  dispose(): void;
}

/** id：小写、连字符，与凭据记录的作用域规则同形。 */
const ID = /^[a-z][a-z0-9-]{0,63}$/;
/** 字段 key：provider 自己的标识符；过 wire 后做对象键。 */
const FIELD_KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

/** 检查一个字段；不合法时抛一句可读的话。 */
function checkField(backendId: string, field: ProviderConfigField): void {
  if (!FIELD_KEY.test(field.key)) {
    throw new Error(`provider config '${backendId}' has an invalid field key: ${field.key}`);
  }
  if (field.kind !== 'text' && field.kind !== 'secret' && field.kind !== 'boolean'
    && field.kind !== 'number' && field.kind !== 'select') {
    throw new Error(`provider config '${backendId}' field '${field.key}' has an invalid kind`);
  }
  if (field.kind === 'select' && (field.options === undefined || field.options.length === 0)) {
    throw new Error(`provider config '${backendId}' field '${field.key}' is a select without options`);
  }
  for (const text of [field.label.zh, field.label.en]) {
    if (text.trim() === '') throw new Error(`provider config '${backendId}' field '${field.key}' has an empty label`);
  }
}

/** 检查一份后端实现。 */
function checkBackend(backend: ProviderConfigBackend): void {
  if (!ID.test(backend.id)) throw new Error(`provider config id is invalid: ${backend.id}`);
  if (backend.label.zh.trim() === '' || backend.label.en.trim() === '') {
    throw new Error(`provider config '${backend.id}' has an empty label`);
  }
  if (typeof backend.read !== 'function' || typeof backend.write !== 'function') {
    throw new Error(`provider config '${backend.id}' must implement read and write`);
  }
  const keys = new Set<string>();
  for (const field of backend.fields) {
    checkField(backend.id, field);
    if (keys.has(field.key)) {
      throw new Error(`provider config '${backend.id}' declares duplicate field: ${field.key}`);
    }
    keys.add(field.key);
  }
}

/**
 * 造一份注册表。
 * @returns 注册表。
 */
export function createProviderConfigRegistry(): ProviderConfigRegistry {
  const backends = new Map<string, ProviderConfigBackend>();
  let revision = 0;
  let disposed = false;

  return {
    register(backend) {
      if (disposed) throw new Error('provider config registry is disposed');
      checkBackend(backend);
      if (backends.has(backend.id)) {
        throw new Error(`provider config '${backend.id}' is already registered`);
      }
      backends.set(backend.id, backend);
      revision += 1;
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        if (backends.get(backend.id) !== backend) return;
        backends.delete(backend.id);
        revision += 1;
      };
    },

    get: (id) => backends.get(id),
    list: () => [...backends.values()],
    revision: () => revision,

    dispose() {
      if (disposed) return;
      disposed = true;
      backends.clear();
      revision += 1;
    },
  };
}
