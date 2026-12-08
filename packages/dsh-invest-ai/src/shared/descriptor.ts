// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 本包对外的稳定名字与默认值。
 *
 * host 半、浏览器半与测试都从这里读;改路由前缀或 provider id 等于换一个插件,
 * 所以只放在这一处。
 *
 * @module dsh-invest-ai/shared/descriptor
 */

/** 插件名(宿主 loader 诊断用)。 */
export const PLUGIN_NAME = 'dsh-invest-ai';

/** 本机账户代理的路由前缀;与核心的 `/dsh-invest` 分开,卸载时一起消失。 */
export const ROUTE_PREFIX = '/dsh-invest-ai';

/** 宿主 LLM 注册表里的 provider route id。 */
export const PROVIDER_ID = 'dsh-invest-ai';

/** 模型选择器里显示的 provider 名。 */
export const PROVIDER_NAME = 'dsh-invest Token Plan';

/** 默认部署地址。 */
export const DEFAULT_BASE_URL = 'https://ai.dsh-invest.com';

/** 站点路径(支付与注册留在网页)。 */
export const SITE_PATHS = {
  signIn: '/sign-in',
  signUp: '/sign-up',
  wallet: '/wallet',
} as const;

/** 宿主凭据域里的 API key 引用。 */
export const API_KEY_REF = 'DSH_INVEST_AI_TOKEN';

/** 宿主凭据域里的会话记录键(scope/id)。 */
export const SESSION_RECORD_KEY = 'dsh-invest-ai/session';

/** 在站点上创建的 sk- token 名。 */
export const API_TOKEN_NAME = 'DSH Token Plan';

/** 模型默认上下文与输出上限:不知道时用保守值,不编造能力。 */
export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const DEFAULT_MAX_TOKENS = 8_192;

/** 登录/注册请求体上限。 */
export const BODY_LIMIT = 64 * 1024;

/** 一次上游请求的超时。 */
export const UPSTREAM_TIMEOUT_MS = 15_000;

/** 余额/模型缓存的短 TTL;SSE 事件会主动失效,不靠轮询。 */
export const STATUS_TTL_MS = 15_000;
export const MODELS_TTL_MS = 60_000;

/** 一次 OAuth 等待的上限。 */
export const OAUTH_TIMEOUT_MS = 5 * 60_000;

/** SSE 心跳间隔。 */
export const SSE_HEARTBEAT_MS = 25_000;

/** 站点状态缓存时间。 */
export const SITE_STATUS_TTL_MS = 5 * 60_000;
