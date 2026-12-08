// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/provider-config` 的 HTTP 面。
 *
 * 两条只读路径 + 一条写路径。**secret 值不出现在响应里**：provider 的 `read()`
 * 可以返回完整值，但投影时只留 `configured` / `source` / `masked`。自定义面板与
 * 通用表单拿到的是同一份安全视图，所以“换了个面板”不会把密钥漏出去。
 *
 * @module dsh-invest/host/invest/provider-config-routes
 */

import type {
  ProviderConfigBackend,
  ProviderConfigField,
  ProviderConfigView,
} from '../../shared/provider-config.ts';
import { maskSecret } from '../trading/credentials.ts';
import type { ProviderConfigRegistry } from './provider-config.ts';

/** 请求最小面。 */
export interface ConfigRequest {
  readonly method?: string;
  on?(event: string, listener: (chunk?: unknown) => void): unknown;
  destroy?(): void;
}

/** 响应最小面。 */
export interface ConfigResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

const MAX_BODY = 256 * 1024;

/** 写 JSON。 */
function send(res: ConfigResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body, null, 2));
}

/** 读 JSON body；失败时回一句可读的说明。 */
function readJson(req: ConfigRequest): Promise<{ ok: true; value: unknown } | { ok: false; message: string }> {
  const on = typeof req.on === 'function' ? req.on.bind(req) : undefined;
  if (on === undefined) return Promise.resolve({ ok: false, message: 'request body is unreadable' });
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let done = false;
    const finish = (value: { ok: true; value: unknown } | { ok: false; message: string }): void => {
      if (done) return;
      done = true;
      resolve(value);
    };
    on('data', (chunk) => {
      const bytes = chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk));
      size += bytes.byteLength;
      if (size > MAX_BODY) {
        finish({ ok: false, message: 'payload too large' });
        req.destroy?.();
        return;
      }
      chunks.push(bytes);
    });
    on('end', () => {
      const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
      try {
        finish({ ok: true, value: JSON.parse(new TextDecoder().decode(merged)) });
      } catch {
        finish({ ok: false, message: 'body is not valid JSON' });
      }
    });
    on('error', () => finish({ ok: false, message: 'request body failed' }));
  });
}

/** 一个字段的取值归一化；不认识的类型按 missing 处理。 */
function valueOf(field: ProviderConfigField, raw: unknown): string | number | boolean | undefined {
  if (field.kind === 'boolean') return typeof raw === 'boolean' ? raw : undefined;
  if (field.kind === 'number') {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string' && raw.trim() !== '') {
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
  }
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return undefined;
}

/**
 * 把一个后端投影成安全视图。
 * @param backend - provider 的配置后端。
 * @param workspaceRoot - 本次调用所属的工作区；后端据此查该工作区的 `.env`。
 * @returns 不含 secret 值的投影。
 */
export async function projectProviderConfig(
  backend: ProviderConfigBackend,
  workspaceRoot?: string,
): Promise<ProviderConfigView> {
  const raw = await backend.read(workspaceRoot);
  const values: Record<string, string | number | boolean> = {};
  const secrets: Record<string, ProviderConfigView['secrets'][string]> = {};
  for (const field of backend.fields) {
    const value = valueOf(field, raw[field.key]);
    if (field.kind === 'secret') {
      const text = typeof value === 'string' ? value.trim() : '';
      secrets[field.key] = text === ''
        ? { configured: false }
        : { configured: true, masked: maskSecret(text) };
      continue;
    }
    const resolved = value ?? field.default;
    if (resolved !== undefined) values[field.key] = resolved;
  }
  /*
   * 已配置 = 至少一个 secret 有值；纯非 secret 的 provider 看是否读到了值
   * （它的默认值也走同一条 read，所以这里只能当“有值”处理）。
   */
  const hasSecret = backend.fields.some((field) => field.kind === 'secret');
  const configured = hasSecret
    ? backend.fields.some((field) => field.kind === 'secret' && secrets[field.key]?.configured === true)
    : Object.keys(values).length > 0;
  return {
    id: backend.id,
    label: { ...backend.label },
    ...(backend.description === undefined ? {} : { description: { ...backend.description } }),
    ...(backend.plugin === undefined ? {} : { plugin: backend.plugin }),
    fields: backend.fields.map((field) => ({ ...field })),
    values,
    secrets,
    configured,
    writable: true,
  };
}

/** 写请求只保留声明过的字段；没有声明的键静默丢弃（与设置面同一套规矩）。 */
export function sanitizeProviderConfig(backend: ProviderConfigBackend, raw: Record<string, unknown>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of backend.fields) {
    if (!Object.hasOwn(raw, field.key)) continue;
    const value = valueOf(field, raw[field.key]);
    if (value !== undefined) values[field.key] = value;
  }
  return values;
}

/**
 * 写一份 provider 配置并返回投影后的视图（HTTP 与 agent 动作共用）。
 * @param registry - 注册表。
 * @param id - provider id。
 * @param raw - 原始字段值。
 * @param workspaceRoot - 本次调用所属的工作区；写后的回读也用它。
 * @returns 投影后的视图。
 * @throws 未知 id 或 provider 拒绝写入时。
 */
export async function writeProviderConfig(
  registry: ProviderConfigRegistry,
  id: string,
  raw: Record<string, unknown>,
  workspaceRoot?: string,
): Promise<ProviderConfigView> {
  const backend = registry.get(id);
  if (backend === undefined) throw new Error(`provider-config-not-found: ${id}`);
  await backend.write(sanitizeProviderConfig(backend, raw), workspaceRoot);
  return await projectProviderConfig(backend, workspaceRoot);
}

/**
 * 处理一条 provider-config 路由。
 * @param req - 请求。
 * @param res - 响应。
 * @param path - 已经去掉 `/dsh-invest` 前缀的路径。
 * @param method - 大写的 HTTP 方法。
 * @param registry - 注册表。
 * @param onChanged - 写成功后的通知。
 * @param workspaceRoot - 请求所属的工作区（从会话头解析）；后端据此查 `<root>/.env`。
 * @returns 是否已经处理（false = 不认识这条路径）。
 */
export async function handleProviderConfigRoute(
  req: ConfigRequest,
  res: ConfigResponse,
  path: string,
  method: string,
  registry: ProviderConfigRegistry,
  onChanged?: (id: string) => void,
  workspaceRoot?: string,
): Promise<boolean> {
  if (path !== '/provider-config' && !path.startsWith('/provider-config/')) return false;

  if (path === '/provider-config') {
    if (method !== 'GET' && method !== 'HEAD') {
      send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
      return true;
    }
    const providers: ProviderConfigView[] = [];
    const errors: Array<{ id: string; message: string }> = [];
    for (const backend of registry.list()) {
      try {
        providers.push(await projectProviderConfig(backend, workspaceRoot));
      } catch (error) {
        // 一个 provider 读失败不该让整张列表变空；把失败单独列出来。
        errors.push({ id: backend.id, message: error instanceof Error ? error.message : String(error) });
      }
    }
    send(res, 200, { providers, errors, revision: registry.revision() });
    return true;
  }

  const id = decodeURIComponent(path.slice('/provider-config/'.length));
  const backend = registry.get(id);
  if (backend === undefined) {
    send(res, 404, { code: 'provider-config-not-found', message: `没有注册 provider 配置:${id}` });
    return true;
  }

  if (method === 'GET' || method === 'HEAD') {
    try {
      send(res, 200, { provider: await projectProviderConfig(backend, workspaceRoot) });
    } catch (error) {
      send(res, 502, { code: 'provider-config-unreadable', message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  if (method !== 'POST' && method !== 'PUT') {
    send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
    return true;
  }

  const body = await readJson(req);
  if (!body.ok) {
    send(res, 400, { code: 'bad-args', message: body.message });
    return true;
  }
  const raw = typeof body.value === 'object' && body.value !== null && !Array.isArray(body.value)
    ? body.value as Record<string, unknown>
    : {};
  try {
    await backend.write(sanitizeProviderConfig(backend, raw), workspaceRoot);
    send(res, 200, { provider: await projectProviderConfig(backend, workspaceRoot) });
    try {
      onChanged?.(id);
    } catch {
      // 刷新失败不能把已经保存成功的响应改成失败。
    }
  } catch (error) {
    send(res, 400, {
      code: 'provider-config-write-failed',
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return true;
}
