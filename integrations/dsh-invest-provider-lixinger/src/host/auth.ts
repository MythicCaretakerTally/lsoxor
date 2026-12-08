// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Token 解析：每次读 dataset 现解一次，值只活在这次调用里。
 *
 * 两条来源，先到先得：
 *
 *  1. 官方凭据域（`credentials.resolve`）—— 它自己还会退到启动环境；
 *  2. 启动环境里的 `LIXINGER_TOKEN`（宿主没有凭据缝时的兜底）。
 *
 * 不落盘、不打日志、不进 URL（理杏仁要求 POST body 带 token），也不进错误消息。
 *
 * @module dsh-invest-provider-lixinger/host/auth
 */

import { TOKEN_REF } from '../shared/descriptor.ts';

/** 凭据缝里真正用到的两个方法。 */
export interface CredentialSeamLike {
  resolve(ref: string): Promise<unknown> | unknown;
  set?(ref: string, value: string): Promise<unknown> | unknown;
}

/** 解析面。 */
export interface TokenSourceOptions {
  /** 晚绑定读取：宿主把 `ctx.invest.credentials` 传进来，缺席时返回 undefined。 */
  readonly credentials?: () => CredentialSeamLike | undefined;
  /** 启动环境；缺省 `process.env`。 */
  readonly environment?: () => Record<string, string | undefined>;
}

/** 非空字符串才算配了。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 凭据域的返回可能是 `{value}`、裸字符串，也可能是 Promise。 */
function valueOf(resolved: unknown): string | undefined {
  if (typeof resolved === 'string') return textOf(resolved);
  if (typeof resolved === 'object' && resolved !== null) {
    return textOf((resolved as { value?: unknown }).value);
  }
  return undefined;
}

/**
 * 解出一次请求要用的 Token。
 * @param options - 凭据缝与启动环境。
 * @returns 非空 Token；两级来源都没有时 undefined。
 */
export async function resolveToken(options: TokenSourceOptions = {}): Promise<string | undefined> {
  const environment = options.environment ?? (() => process.env);
  const host = options.credentials?.();
  if (host !== undefined) {
    try {
      const resolved = valueOf(await host.resolve(TOKEN_REF));
      if (resolved !== undefined) return resolved;
    } catch {
      // 凭据域自己坏了（文件不可读、权限不对）按「这一层没有」处理，
      // 继续退到启动环境；写路径另判（见 provider-config 的 write）。
    }
  }
  return textOf(environment()[TOKEN_REF]);
}
