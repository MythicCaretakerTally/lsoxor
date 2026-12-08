// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset 载荷契约的 zod 适配：校验、转 JSON Schema、版本声明归一。
 *
 * zod 只活在宿主（与声明 schema 的 provider 进程）。这里三件事必须分清：
 *  1. **校验**在宿主 publish 之前跑：坏载荷变成一条 `err(dataset-invalid)`，不是
 *     一个把页面画错的帧；
 *  2. **下发**用 `z.toJSONSchema`，客户端只读结构与 `columns`，不打包 zod；
 *  3. **未声明** schema 的 provider 照常工作：所有版本视为 opaque，不做形状校验。
 *
 * 结构探测而不是 `instanceof`：provider 可能自带另一份 zod 副本（pnpm 的隔离
 * linker 下很常见），`instanceof` 会把它们当成「不是 schema」。
 *
 * @module dsh-invest/host/invest/datasets/schema
 */

import { z } from 'zod';
import type { DatasetProvider, DatasetVersionDeclaration } from '../../../shared/invest/dataset.ts';

/** zod 4 schema 的结构面（跨副本可用）。 */
interface ZodLike {
  safeParse(value: unknown): { success: boolean; error?: { issues?: Array<{ path?: Array<string | number>; message?: string }> } };
  readonly _zod?: unknown;
}

/**
 * 判断一个值是不是 zod 4 schema。
 * @param value - 待判定的值。
 * @returns 是 schema 时为 true。
 */
export function isZodSchema(value: unknown): value is z.ZodType {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { safeParse?: unknown; _zod?: unknown };
  return typeof candidate.safeParse === 'function' && candidate._zod !== undefined;
}

/**
 * 把 schema 转成可下发的 JSON Schema。
 * @param schema - zod schema；未声明或不可表示时 undefined。
 * @returns JSON Schema 对象，或 undefined（视为 opaque）。
 */
export function toJsonSchema(schema: unknown): Record<string, unknown> | undefined {
  if (!isZodSchema(schema)) return undefined;
  try {
    return z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'output', unrepresentable: 'throw' }) as Record<string, unknown>;
  } catch {
    // 不可表示（函数、Date 一类）不该让整份目录失败：这一版按 opaque 下发。
    return undefined;
  }
}

/**
 * 用某一版的 schema 校验一份载荷。
 * @param schema - 该版本的 zod schema；未声明时放行。
 * @param data - 载荷。
 * @returns `true` 或一句可读的失败原因。
 */
export function validatePayload(schema: unknown, data: unknown): true | string {
  if (schema === undefined) return true;
  if (!isZodSchema(schema)) return '载荷 schema 不是 zod 4 的 schema';
  const result = (schema as unknown as ZodLike).safeParse(data);
  if (result.success) return true;
  const issue = result.error?.issues?.[0];
  if (issue === undefined) return '载荷不符合 schema';
  const path = (issue.path ?? []).map(String).join('.');
  return `${path === '' ? '(root)' : path}: ${issue.message ?? '不符合 schema'}`;
}

/** 归一后的版本清单。 */
export interface DeclaredVersions {
  readonly current: number;
  /** 已声明的版本；未声明时为 `{ [current]: {} }`。 */
  readonly versions: Readonly<Record<number, DatasetVersionDeclaration>>;
}

/**
 * 归一枚举 provider 的版本声明。
 * @param provider - dataset provider。
 * @returns `current` 与版本表。
 */
export function declaredVersions(provider: DatasetProvider): DeclaredVersions {
  const current = provider.current ?? 1;
  return { current, versions: provider.versions ?? { [current]: {} } };
}

/**
 * 注册期校验：版本声明必须自洽。
 *
 * 两条硬规则：声明了 `current` 以外的版本就必须有 `project`（否则客户端要一个
 * 你服务不了的版本）；`current` 必须出现在 `versions` 里。
 * @param provider - 待校验的 provider。
 * @throws 版本声明不自洽时抛错。
 */
export function assertVersionDeclaration(provider: DatasetProvider): void {
  const { current, versions } = declaredVersions(provider);
  if (!Number.isSafeInteger(current) || current <= 0) {
    throw new Error(`dataset: '${provider.id}' 的 current 必须是正整数`);
  }
  const declared = Object.keys(versions).map(Number);
  if (!declared.includes(current)) {
    throw new Error(`dataset: '${provider.id}' 的 versions 必须包含 current(${String(current)})`);
  }
  for (const version of declared) {
    if (!Number.isSafeInteger(version) || version <= 0) {
      throw new Error(`dataset: '${provider.id}' 的版本号必须是正整数`);
    }
    const declaration = versions[version];
    if (declaration === undefined) continue;
    if (declaration.schema !== undefined && !isZodSchema(declaration.schema)) {
      throw new Error(`dataset: '${provider.id}' 的 v${String(version)} schema 必须是 zod 4 的 schema`);
    }
    if (version !== current && typeof provider.project !== 'function') {
      throw new Error(`dataset: '${provider.id}' 声明了 v${String(version)} 却没有 project`);
    }
  }
}
