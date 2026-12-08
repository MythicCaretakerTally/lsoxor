// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥 OpenAPI 的出站层:凭据解析、URL 拼接、签名、响应信封与数字读取。
 *
 * 只做**协议**:不决定重试、不缓存结果、不写盘。行情 venue 与交易执行器共用
 * 这一层,所以签名/错误映射不会各写一份然后漂移。
 *
 * 凭据的两种来源刻意分开:
 *
 *  · 行情 venue 没有账户上下文(核心的 `Venue` 契约不传凭据),只读环境变量;
 *  · 交易只用对应环境的连接凭据。
 *
 * @module dsh-invest-provider-longbridge/host/rest
 */

import type { CredentialSeam } from 'dsh-invest';
import {
  BASE_ENV_NAMES,
  CLIENT_ID_ENV_NAMES,
  CN_BASE,
  CREDENTIAL_ENV_NAMES,
  DEFAULT_BASE,
  OAUTH_ENV_NAMES,
} from '../shared/descriptor.ts';
import { signatureHeader } from './sign.ts';

/** 三项 OpenAPI 凭据。 */
export interface LongbridgeCredentials {
  readonly appKey: string;
  readonly appSecret: string;
  readonly accessToken: string;
}

/** 环境变量面(测试注入;生产是 `process.env`)。 */
export type EnvLike = Readonly<Record<string, string | undefined>>;

/** 出站响应:只要状态与原文。原文保证 order_id 这类 int64 不被 JSON.parse 截断。 */
export interface LongbridgeResponse {
  readonly status: number;
  text(): Promise<string>;
}

/** 出站面(可直接包 `EgressFetch`;`fetch` 形状兼容)。 */
export type LongbridgeFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<LongbridgeResponse>;

/** 一次请求的构造面。 */
export interface RequestSpec {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
  /** 顺序即发送顺序;`undefined` 的项跳过。 */
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: unknown;
}

/** 网关返回了 `code != 0`。 */
export class LongbridgeApiError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message === '' ? `longbridge-api-error-${String(code)}` : message);
    this.name = 'LongbridgeApiError';
    this.code = code;
  }
}

/** 凭据缺失/不完整。 */
export class LongbridgeCredentialsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LongbridgeCredentialsError';
  }
}

/** 上游限速(HTTP 429 或网关的限速码)。 */
export class LongbridgeRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LongbridgeRateLimitError';
  }
}

/** 取第一个非空环境变量。 */
function firstEnv(env: EnvLike, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = env[name];
    if (value !== undefined && value.trim() !== '') return value.trim();
  }
  return undefined;
}

/**
 * 网关 origin。
 *
 * 顺序:`DSH_INVEST_LONGBRIDGE_BASE` → `LONGBRIDGE_HTTP_URL` → 区域默认。
 * `LONGBRIDGE_REGION=cn` 时用 `.cn` 域名(与官方 SDK 的 `is_cn()` 同一档语义,
 * 但不做网络探测:进程里的一次 5 秒探测不值得,而且结果不可注入)。
 * @param env - 环境变量面。
 * @returns 不带尾斜杠的 origin。
 */
export function baseUrlOf(env: EnvLike = process.env): string {
  const explicit = firstEnv(env, BASE_ENV_NAMES);
  if (explicit !== undefined) return explicit.replace(/\/+$/, '');
  const region = (env['LONGBRIDGE_REGION'] ?? env['LONGPORT_REGION'] ?? '').trim().toLowerCase();
  return region === 'cn' ? CN_BASE : DEFAULT_BASE;
}

/**
 * 从环境变量解析凭据。
 *
 * OAuth 优先:设了 `LONGBRIDGE_OAUTH_TOKEN` 就只走 Bearer,不再要求 app secret。
 * 否则按 Legacy API Key 的三项齐全判定。
 * @param env - 环境变量面。
 * @returns 凭据或 undefined。
 */
export function credentialsFromEnv(env: EnvLike = process.env): LongbridgeCredentials | undefined {
  const oauthToken = firstEnv(env, OAUTH_ENV_NAMES);
  if (oauthToken !== undefined) {
    const clientId = firstEnv(env, CLIENT_ID_ENV_NAMES) ?? firstEnv(env, CREDENTIAL_ENV_NAMES.appKey);
    if (clientId === undefined) return undefined;
    return { appKey: clientId, appSecret: '', accessToken: bearerOf(oauthToken) };
  }
  const appKey = firstEnv(env, CREDENTIAL_ENV_NAMES.appKey);
  const appSecret = firstEnv(env, CREDENTIAL_ENV_NAMES.appSecret);
  const accessToken = firstEnv(env, CREDENTIAL_ENV_NAMES.accessToken);
  if (appKey === undefined || appSecret === undefined || accessToken === undefined) return undefined;
  return { appKey, appSecret, accessToken };
}

/**
 * 从宿主凭据接缝解析凭据（DSH 官方凭据域优先，环境变量兜底）。
 *
 * 行情/详情没有账户上下文，只能读**引用**：用户在「提供商配置」里保存的全局
 * App Key/Secret/Token 会覆盖启动环境。接缝缺席时退回纯环境解析。
 * @param seam - 宿主凭据接缝。
 * @param env - 环境变量面。
 * @returns 凭据或 undefined。
 */
export async function credentialsFromSeam(
  seam: CredentialSeam | undefined,
  env: EnvLike = process.env,
): Promise<LongbridgeCredentials | undefined> {
  if (seam === undefined) return credentialsFromEnv(env);
  const [appKey, appSecret, accessToken] = await Promise.all([
    seam.resolve('LONGBRIDGE_APP_KEY').then((value) => value?.value),
    seam.resolve('LONGBRIDGE_APP_SECRET').then((value) => value?.value),
    seam.resolve('LONGBRIDGE_ACCESS_TOKEN').then((value) => value?.value),
  ]);
  return resolveCredentials({
    ...(appKey === undefined ? {} : { appKey }),
    ...(appSecret === undefined ? {} : { appSecret }),
    ...(accessToken === undefined ? {} : { accessToken }),
  }, env);
}

/** 统一 OAuth token 的 `Bearer ` 前缀。 */
export function bearerOf(token: string): string {
  return token.startsWith('Bearer ') ? token : `Bearer ${token}`;
}

/**
 * 一份 UI/凭据存储里的凭据记录 → 凭据。
 *
 * `accessToken` 以 `Bearer ` 开头表示 OAuth 模式(此时 appSecret 可为空);
 * 否则三项必须齐全。设置页把 OAuth token 填进 Access Token 字段即可。
 * @param values - 字段记录。
 * @returns 凭据或 undefined。
 */
export function credentialsFromRecord(values: Readonly<Record<string, string>> | undefined): LongbridgeCredentials | undefined {
  const appKey = values?.['appKey']?.trim();
  const appSecret = values?.['appSecret']?.trim() ?? '';
  const accessToken = values?.['accessToken']?.trim();
  if (appKey === undefined || appKey === '' || accessToken === undefined || accessToken === '') return undefined;
  if (accessToken.startsWith('Bearer ')) return { appKey, appSecret: '', accessToken };
  if (appSecret === '') return undefined;
  return { appKey, appSecret, accessToken };
}

/**
 * 账户注入的凭据优先,环境变量只补缺。
 *
 * 先认**完整**的 OAuth/legacy 记录;剩下的 legacy 缺项再按字段从环境变量补
 * (让「只把 secret 放进环境」也能工作)。环境里的 `LONGBRIDGE_OAUTH_TOKEN`
 * 是最后一道兜底。
 * @param supplied - 执行器拿到的账户密钥。
 * @param env - 环境变量面。
 * @returns 凭据或 undefined。
 */
export function resolveCredentials(
  supplied: Readonly<Record<string, string>> | undefined,
  env: EnvLike = process.env,
): LongbridgeCredentials | undefined {
  const suppliedToken = supplied?.['accessToken']?.trim();
  const suppliedKey = supplied?.['appKey']?.trim();
  if (suppliedToken !== undefined && suppliedToken.startsWith('Bearer ')) {
    const clientId = (suppliedKey === undefined || suppliedKey === '')
      ? (firstEnv(env, CLIENT_ID_ENV_NAMES) ?? firstEnv(env, CREDENTIAL_ENV_NAMES.appKey))
      : suppliedKey;
    return clientId === undefined ? undefined : { appKey: clientId, appSecret: '', accessToken: suppliedToken };
  }
  const read = (key: keyof typeof CREDENTIAL_ENV_NAMES): string | undefined => {
    const value = supplied?.[key]?.trim();
    if (value !== undefined && value !== '') return value;
    return firstEnv(env, CREDENTIAL_ENV_NAMES[key]);
  };
  const appKey = read('appKey');
  const appSecret = read('appSecret');
  const accessToken = read('accessToken');
  if (appKey !== undefined && appSecret !== undefined && accessToken !== undefined) {
    return { appKey, appSecret, accessToken };
  }
  return credentialsFromEnv(env);
}

/** 缺失凭据时给人看的一句话(行情/交易都复用它)。 */
export const MISSING_CREDENTIALS_MESSAGE = '长桥 OpenAPI 凭据未配置:'
  + '行情用 Legacy API Key 的 LONGBRIDGE_APP_KEY / APP_SECRET / ACCESS_TOKEN,'
  + '或 OAuth 2.0 的 LONGBRIDGE_OAUTH_TOKEN + LONGBRIDGE_CLIENT_ID;'
  + '账户与交易请在 设置 → 交易所连接 里填 App Key / Client ID 与 Access Token'
  + '(OAuth token 以 Bearer 开头,App Secret 留空)。';

/**
 * 数据中心的 `x-dc-region`。
 *
 * 官方 SDK 从凭据前缀推(`us_` → us,其余 → ap);网关缺省就是 ap。它不参与
 * 签名,所以这里只需要在请求里带上正确的值。
 * @param credentials - 凭据。
 * @returns `us` 或 `ap`。
 */
export function dcRegionOf(credentials: LongbridgeCredentials): 'us' | 'ap' {
  const token = credentials.accessToken.replace(/^Bearer /, '');
  return [credentials.appKey, credentials.appSecret, token]
    .some((value) => (value ?? '').startsWith('us_')) ? 'us' : 'ap';
}

/** 这份凭据走 OAuth 2.0(Bearer)还是 Legacy API Key(HMAC)。 */
export function isOAuth(credentials: LongbridgeCredentials): boolean {
  return credentials.accessToken.startsWith('Bearer ');
}

/** query 序列化:与官方 qs 一致(空格 → `+`,`* - . _` 不编码)。 */
function serializeQuery(query: Readonly<Record<string, string | number | undefined>> | undefined): string {
  if (query === undefined) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    params.append(key, String(value));
  }
  return params.toString();
}

/**
 * 构造一条已签名的请求。
 *
 * body 的字符串只序列化一次并同时用于签名与发送 —— 两次 `JSON.stringify` 在
 * 含有 `undefined`/特殊浮点时可能得到不同字节,而网关会按收到的字节验签。
 * @param options - 网关、方法、路径、查询、凭据与时钟。
 * @returns URL 与 `fetch` init。
 */
export function buildSignedRequest(options: {
  readonly baseUrl: string;
  readonly credentials: LongbridgeCredentials;
  readonly method: RequestSpec['method'];
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: unknown;
  readonly timestamp: number;
  readonly paper?: boolean;
}): { readonly url: string; readonly init: { method: string; headers: Record<string, string>; body?: string } } {
  const query = serializeQuery(options.query);
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  const oauth = isOAuth(options.credentials);
  const headers: Record<string, string> = {
    'user-agent': 'dsh-invest-provider-longbridge',
    'x-api-key': options.credentials.appKey,
    authorization: options.credentials.accessToken,
    'x-timestamp': String(options.timestamp),
    'x-dc-region': dcRegionOf(options.credentials),
    ...(oauth ? {} : {
      'x-api-signature': signatureHeader({
        method: options.method,
        path: options.path,
        query,
        appKey: options.credentials.appKey,
        appSecret: options.credentials.appSecret,
        accessToken: options.credentials.accessToken,
        timestamp: options.timestamp,
        ...(body === undefined ? {} : { body }),
      }),
    }),
  };
  if (body !== undefined) headers['content-type'] = 'application/json; charset=utf-8';
  // 模拟盘开关:官方 SDK 的 `enable_papertrading` 就是加这个头,不参与签名。
  if (options.paper === true) headers['x-papertrading'] = 'true';
  return {
    url: `${options.baseUrl}${options.path}${query === '' ? '' : `?${query}`}`,
    init: { method: options.method, headers, ...(body === undefined ? {} : { body }) },
  };
}

/** 读一个对象;不是对象时 undefined。 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 读一个有限数;接受数字与非空数字字符串(Binance 式的字符串响应同样安全)。 */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 读一个非空字符串。 */
export function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 数字 → 网关接受的十进制字符串(避免科学计数法)。 */
export function decimalText(value: number): string {
  if (!Number.isFinite(value)) throw new TypeError(`不是有限数:${String(value)}`);
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * 拆网关的 `{code, message, data}` 信封。
 *
 * 行情 HTTP 端点在 body 已经解析成 JSON 时也要走这里;交易端则先读原文
 * (见 {@link parseEnvelopeText})。`code === 0` 但 `data` 缺席时返回 undefined
 * —— 撤单就是这种响应。
 * @param value - 已经解析的 JSON。
 * @returns `data`,或原值(响应本身不是信封时,便于测试注入裸对象)。
 */
export function unwrapEnvelope(value: unknown): unknown {
  const record = asRecord(value);
  if (record === undefined || typeof record['code'] !== 'number') return value;
  if (record['code'] !== 0) {
    const message = textOf(record['message']) ?? '';
    throw new LongbridgeApiError(record['code'], message);
  }
  return record['data'];
}

/**
 * 从原文读信封(交易路径)。
 *
 * Node 22+ 的 reviver 可读取原始数字文本，避免订单列表里的 int64 被舍入。
 * @param text - 响应原文。
 * @returns `data`。
 */
export function parseEnvelopeText(text: string): unknown {
  if (text.trim() === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) =>
      key === 'order_id' && typeof value === 'number' ? context?.source : value);
  } catch {
    throw new Error('长桥响应不是 JSON');
  }
  return unwrapEnvelope(parsed);
}

/**
 * 判断一个错误是不是权限/凭据问题。
 * @param error - 上游或 SDK 抛出的错误。
 * @returns 是权限问题返回 true。
 */
export function isUnauthorized(error: unknown): boolean {
  if (error instanceof LongbridgeApiError) {
    // 网关的错误码是六位:`401004`(token invalid)这类前缀即 HTTP 语义。
    if (error.code === 401 || error.code === 403 || /^40[13]/.test(String(error.code))) return true;
    return /unauthor|forbidden|invalid.*(token|key|signature)|(?:token|key|signature).*invalid|api.?key|access.?token|hmac/i.test(error.message);
  }
  const message = error instanceof Error ? error.message : String(error);
  return /401|403|unauthor|forbidden|invalid.*(token|key|signature)|(?:token|key|signature).*invalid|api.?key|access.?token|hmac/i.test(message);
}

/**
 * 判断一个错误是不是限速。
 * @param error - 上游或 SDK 抛出的错误。
 * @returns 是限速返回 true。
 */
export function isRateLimited(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (error instanceof LongbridgeRateLimitError)
    || /429|rate.?limit|too many requests/i.test(message);
}
