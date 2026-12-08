// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端读响应信封的三个小工具。
 *
 * 它们被 `shell` 与 `charts-api` 共用：失败码/说明的解析只该有一份，否则
 * 「/charts 认扁平信封、/chart 认嵌套信封」这种漂移会在两个文件里各写一遍。
 *
 * @module dsh-invest/client/wire
 */

import { asRecord } from './services.ts';

/** 一段 JSON 响应体收成普通对象；解析失败/不是对象时 null。 */
export async function jsonOf(
  response: { json(): Promise<unknown> },
): Promise<Record<string, unknown> | null> {
  try {
    return asRecord(await response.json());
  } catch {
    return null;
  }
}

/** 从扁平 `{code}` 或 `{error:{code}}` 信封里取失败码。 */
export function errorCodeOf(body: Record<string, unknown> | null): string | undefined {
  if (body === null) return undefined;
  if (typeof body.code === 'string') return body.code;
  const error = asRecord(body.error);
  return typeof error?.code === 'string' ? error.code : undefined;
}

/** 从扁平 `{message}` 或 `{error:{message}}` 信封里取说明。 */
export function errorMessageOf(body: Record<string, unknown> | null): string | undefined {
  if (body === null) return undefined;
  if (typeof body.message === 'string') return body.message;
  const error = asRecord(body.error);
  return typeof error?.message === 'string' ? error.message : undefined;
}
