// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用例共用的替身：出站端口、provider 查找、一次读取。
 *
 * 这一层不碰网络：上游 JSON 由用例注入；Token 从启动环境或替身凭据缝来。
 *
 * @module tests/helpers
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { lixingerDatasetProviders } from '../src/host/datasets.ts';
import type { CredentialSeamLike } from '../src/host/auth.ts';

/** 记录到的一次请求。 */
export interface RecordedCall {
  readonly url: string;
  readonly init?: { readonly method?: string; readonly body?: string; readonly headers?: Record<string, string> };
}

/** 造一个记录请求的替身端口；`reply` 按调用序号给出响应。 */
export function fakePort(reply: (url: string, index: number) => { status: number; body: unknown }): {
  port: EgressPort;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const port = {
    async fetchJson(url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) {
      const index = calls.length;
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      return reply(url, index);
    },
  } as unknown as EgressPort;
  return { port, calls };
}

/** 造一份只给固定值的凭据缝。 */
export function seamWith(value: string): CredentialSeamLike {
  return { resolve: async () => ({ value }) };
}

/** 固定的「现在」：北京时间 2026-11-20 10:00。 */
export const FIXED_NOW = Date.UTC(2026, 10, 20, 2, 0, 0);

/** 造 dataset 的入参（默认给一个固定 Token 与固定时钟）。 */
export interface ProviderOptions {
  readonly credentials?: () => CredentialSeamLike | undefined;
  readonly environment?: () => Record<string, string | undefined>;
  readonly now?: () => number;
}

/** 取某一份 dataset；缺了说明注册面坏了。 */
export function providerOf(id: string, options: ProviderOptions = {}): DatasetProvider {
  const found = lixingerDatasetProviders({
    environment: () => ({ LIXINGER_TOKEN: 'test-token' }),
    now: () => FIXED_NOW,
    ...options,
  }).find((one) => one.id === id);
  if (found === undefined) throw new Error(`expected dataset ${id}`);
  return found;
}

/** 读一次。 */
export async function read(
  provider: DatasetProvider,
  params: Record<string, unknown>,
  port: EgressPort,
): Promise<unknown> {
  const ctx: DatasetReadContext = {
    params,
    port,
    signal: new AbortController().signal,
    workspace: '/tmp/workspace',
  };
  return await provider.read(ctx);
}

/** 解析一次请求的 body。 */
export function bodyOf(call: RecordedCall | undefined): Record<string, unknown> {
  return JSON.parse(call?.init?.body ?? '{}') as Record<string, unknown>;
}
