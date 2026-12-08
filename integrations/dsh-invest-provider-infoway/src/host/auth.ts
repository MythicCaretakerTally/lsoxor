/**
 * Key 解析:每次请求现解一次,值只活在这次调用里。
 *
 * 三条来源,越具体越优先:
 *
 *  1. `q.credentials['INFOWAY_API_KEY']`(或 `apiKey`)—— 宿主按工作区解析、
 *     只发给 `history.fetch` 的那一份。好处是「不同工作区不同账号」,代价是
 *     catalog 与 detail 的契约里没有这个参数。
 *  2. 官方凭据域(`ctx.invest.credentials.resolve`)—— 它自己会退到项目 `.env`、
 *     主目录 `.env` 与启动环境,所以「只写了 `.env` 的部署」也显示已配置。
 *  3. 启动环境(`process.env.INFOWAY_API_KEY`)—— 宿主没有凭据缝时的兜底。
 *
 * 不落盘、不打日志、不进 URL:Infoway 用请求头 `apiKey`,所以 Key 不会出现在
 * 代理日志或「最近请求」里。
 *
 * @module dsh-invest-provider-infoway/host/auth
 */

import { KEY_REF } from '../shared/descriptor.ts';

/** 凭据缝里真正用到的两个方法。 */
export interface CredentialSeamLike {
  resolve(ref: string): Promise<unknown> | unknown;
  set?(ref: string, value: string): Promise<unknown> | unknown;
}

/** 解析面。 */
export interface KeySourceOptions {
  /** 晚绑定读取:宿主把 `ctx.invest.credentials` 传进来,缺席时返回 undefined。 */
  readonly credentials?: () => CredentialSeamLike | undefined;
  /** 启动环境;缺省 `process.env`。 */
  readonly environment?: () => Record<string, string | undefined>;
  /** 凭据引用名(默认 `INFOWAY_API_KEY`);插件设置里可改,每次解析重新读。 */
  readonly credentialRef?: () => string;
}

/** 非空字符串才算配了。 */
export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 凭据域的返回可能是 `{value}`、裸字符串,也可能是 Promise。 */
function valueOf(resolved: unknown): string | undefined {
  if (typeof resolved === 'string') return textOf(resolved);
  if (typeof resolved === 'object' && resolved !== null) {
    return textOf((resolved as { value?: unknown }).value);
  }
  return undefined;
}

/**
 * 解出一次请求要用的 Key。
 * @param options - 凭据缝与启动环境。
 * @returns 非空 Key;三级来源都没有时 undefined。
 */
export async function resolveKey(options: KeySourceOptions = {}): Promise<string | undefined> {
  const environment = options.environment ?? (() => process.env);
  const ref = textOf(options.credentialRef?.()) ?? KEY_REF;
  const host = options.credentials?.();
  if (host !== undefined) {
    try {
      const resolved = valueOf(await host.resolve(ref));
      if (resolved !== undefined) return resolved;
    } catch {
      // 凭据域自己坏了(文件不可读、权限不对)按「这一层没有」处理,继续退到启动环境。
    }
  }
  return textOf(environment()[ref]);
}

/**
 * 把 `history.fetch` / `depth` 收到的凭据并进解析器:按工作区的凭据优先。
 *
 * 两种字段名都认:`INFOWAY_API_KEY` 是本包的规范名,`apiKey` 是交易所连接记录里
 * provider 自定义字段常见的写法。
 *
 * @param credentials - `HistoryQuery.credentials` / `DetailPorts.credentials`(可能缺席)。
 * @param options - 凭据缝与启动环境。
 * @returns 非空 Key 或 undefined。
 */
export async function resolveKeyForQuery(
  credentials: Readonly<Record<string, string>> | undefined,
  options: KeySourceOptions = {},
): Promise<string | undefined> {
  if (credentials !== undefined) {
    const direct = textOf(credentials[KEY_REF]) ?? textOf(credentials['apiKey']);
    if (direct !== undefined) return direct;
  }
  return resolveKey(options);
}
