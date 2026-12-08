// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Token 解析：每次请求现解一次，值只活在这次调用里。
 *
 * 三条来源，越具体越优先（与 fmp 的四级顺序同型，少一级明文配置 —— 本包没有
 * `Config` 里的明文逃生口）：
 *
 *  1. `q.credentials['TUSHARE_TOKEN']`（或 `token`）—— 宿主按工作区解析、只发给
 *     `history.fetch` 的那一份。它的好处是「不同工作区配不同账号」，代价是
 *     catalog 与 dataset 拿不到（它们的契约里没有凭据参数）。
 *  2. 官方凭据域（`ctx.invest.credentials.resolve`）—— 它自己还会退到 `.env`
 *     与启动环境，所以「只写了 `.env` 的部署」在界面里也显示已配置。
 *  3. 启动环境（`process.env.TUSHARE_TOKEN`）—— 宿主没有凭据缝时的兜底。
 *
 * 不落盘、不打日志、不进 URL（TuShare 要求 POST body 带 token），也不进错误消息。
 *
 * @module dsh-invest-provider-tushare/host/auth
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
export function textOf(value: unknown): string | undefined {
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
 * @returns 非空 Token；三级来源都没有时 undefined。
 */
export async function resolveToken(options: TokenSourceOptions = {}): Promise<string | undefined> {
  const environment = options.environment ?? (() => process.env);
  const host = options.credentials?.();
  if (host !== undefined) {
    try {
      const resolved = valueOf(await host.resolve(TOKEN_REF));
      if (resolved !== undefined) return resolved;
    } catch {
      // 凭据域自己坏了（文件不可读、权限不对）按「这一层没有」处理，继续退到启动环境；
      // 写路径另判（见 provider-config 的 write）。
    }
  }
  return textOf(environment()[TOKEN_REF]);
}

/**
 * 把 `history.fetch` 收到的凭据并进解析器：**按工作区的凭据优先于全局凭据域**。
 *
 * 两种字段名都认：`TUSHARE_TOKEN` 是本包的规范名，`token` 是交易所连接记录里
 * provider 自定义字段常见的写法（用户按账户覆盖时可能只会填这个）。
 *
 * @param credentials - `HistoryQuery.credentials`（可能缺席）。
 * @param options - 凭据缝与启动环境。
 * @returns 非空 Token 或 undefined。
 */
export async function resolveTokenForQuery(
  credentials: Readonly<Record<string, string>> | undefined,
  options: TokenSourceOptions = {},
): Promise<string | undefined> {
  if (credentials !== undefined) {
    const direct = textOf(credentials[TOKEN_REF]) ?? textOf(credentials['token']);
    if (direct !== undefined) return direct;
  }
  return resolveToken(options);
}
