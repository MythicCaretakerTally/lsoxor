/**
 * 长桥接线的身份、协议常量与出厂参数。
 *
 * 字符串同时出现在四处:注册表 id、`/data/:venue/bars` 的 venue、图表标的
 * `LONGBRIDGE` 的前半段、交易账户的执行器 id。只留一份字面量。
 *
 * @module dsh-invest-provider-longbridge/shared/descriptor
 */

/** 插件名(宿主 loader 诊断用,必须与包名一致)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-longbridge';

/** 行情 venue / 数据源 id。不能带连字符:Vela 的 provider 段只认 `[A-Za-z0-9_.]`。 */
export const SOURCE_ID = 'longbridge';

/** 交易所适配器 id(也是设置里 `exchange` 的取值)。 */
export const EXCHANGE_ID = 'longbridge';

/** 交易执行器 id(按图表 provider 段匹配账户)。 */
export const EXECUTOR_ID = 'longbridge';

/**
 * 官方 OpenAPI 网关。
 *
 * 依据 `references` 之外的官方 SDK:默认 `https://openapi.longbridge.com`
 * (`longbridge/openapi` @ main,`rust/crates/httpclient/src/request.rs` 的
 * `const HTTP_URL`);中国大陆另有 `https://openapi.longbridge.cn`。
 */
export const DEFAULT_BASE = 'https://openapi.longbridge.com';

/** 中国大陆加速域名(由 `LONGBRIDGE_REGION=cn` 选择)。 */
export const CN_BASE = 'https://openapi.longbridge.cn';

/** 网关地址的环境变量(前一个是本插件的显式覆盖,后一个是官方 SDK 的变量名)。 */
export const BASE_ENV_NAMES = ['DSH_INVEST_LONGBRIDGE_BASE', 'LONGBRIDGE_HTTP_URL'] as const;

/**
 * 凭据的环境变量名。
 *
 * 两种认证方式都要支持:
 *
 * - **Legacy API Key**:`LONGBRIDGE_APP_KEY` / `APP_SECRET` / `ACCESS_TOKEN`
 *   (旧名 `LONGPORT_*` 仍兼容;见 `rust/crates/httpclient/src/config.rs` 的 `env_var`);
 * - **OAuth 2.0**:`LONGBRIDGE_OAUTH_TOKEN` + `LONGBRIDGE_CLIENT_ID`。官方 SDK 的
 *   OAuth 模式发 `Authorization: Bearer <token>`,不签名、`X-Api-Key` 用 client id
 *   (见 `rust/crates/httpclient/src/request.rs` 的 `AuthConfig::OAuth` 分支)。
 *
 * 行情 venue 没有凭据端口(核心的 `Venue` 契约不传账户),所以它只读环境变量;
 * 账户/交易走设置页连接里的凭据(core 的 secret store)。
 */
export const CREDENTIAL_ENV_NAMES = {
  appKey: ['LONGBRIDGE_APP_KEY', 'LONGPORT_APP_KEY'],
  appSecret: ['LONGBRIDGE_APP_SECRET', 'LONGPORT_APP_SECRET'],
  accessToken: ['LONGBRIDGE_ACCESS_TOKEN', 'LONGPORT_ACCESS_TOKEN'],
} as const;

/** OAuth 2.0 的 token 与 client id 环境变量。 */
export const OAUTH_ENV_NAMES = ['LONGBRIDGE_OAUTH_TOKEN', 'LONGPORT_OAUTH_TOKEN'] as const;
export const CLIENT_ID_ENV_NAMES = ['LONGBRIDGE_CLIENT_ID', 'LONGPORT_CLIENT_ID'] as const;

/** 设置页/账户页渲染的凭据字段。 */
export const CREDENTIAL_FIELDS = [
  { key: 'appKey', label: 'App Key / Client ID', required: true, env: 'LONGBRIDGE_APP_KEY' },
  {
    key: 'appSecret',
    label: 'App Secret',
    secret: true,
    required: false,
    env: 'LONGBRIDGE_APP_SECRET',
    placeholder: 'OAuth 2.0 模式留空',
  },
  {
    key: 'accessToken',
    label: 'Access Token',
    secret: true,
    required: true,
    env: 'LONGBRIDGE_ACCESS_TOKEN',
    placeholder: 'Legacy token 或 Bearer <OAuth token>',
  },
] as const;

/** 设置页显示名(双语,两种语言都必填)。 */
export const SOURCE_LABEL = { zh: '长桥 港股/美股', en: 'Longbridge HK/US' } as const;

/** 一句话说明。行情需要环境变量里的 OpenAPI 凭据 —— 这句话必须让用户看见。 */
export const SOURCE_DESCRIPTION = {
  zh: '长桥 OpenAPI 港股/美股 K 线(需 LONGBRIDGE_APP_KEY / APP_SECRET / ACCESS_TOKEN,或 OAuth 的 LONGBRIDGE_OAUTH_TOKEN + LONGBRIDGE_CLIENT_ID)',
  en: 'Longbridge OpenAPI HK/US candles (needs LONGBRIDGE_APP_KEY / APP_SECRET / ACCESS_TOKEN, or OAuth LONGBRIDGE_OAUTH_TOKEN + LONGBRIDGE_CLIENT_ID)',
} as const;

/** 「标的详情」provider 的 id(`<plugin>:<local>`,与行情 venue 是两个面)。 */
export const DETAIL_ID = 'longbridge:stock';

/**
 * 详情段里「来源」的展示名。
 *
 * 长桥的资讯接口不返回媒体名,所以这里只能说「这条是长桥给的」—— 不能拿
 * 上游的公司名去冒充媒体。
 */
export const DETAIL_SOURCE = { zh: '长桥', en: 'Longbridge' } as const;

/**
 * 支持的 Vela 周期。
 *
 * 长桥的 `Period` 覆盖 1/2/3/5/10/15/20/30/45/60/120/180/240 分钟与日/周/月/季/年;
 * 这里只暴露 Vela 常见档位 —— 多出来的档位在图表上点了也只会换一个没人看的周期。
 * 映射表见 `host/symbol.ts` 的 `PERIODS`。
 */
export const TIMEFRAMES = ['1', '5', '15', '30', '60', '240', 'D', 'W', 'M'] as const;

/** 单次 K 线请求的根数上限(长桥 `count` 的硬上限)。 */
export const MAX_LIMIT = 1000;

/**
 * 交易接口的限速预算。
 *
 * 依据 `dsh-longbridge` 0.1.0 的记录:长桥交易接口最多
 * 30 次 / 30 秒,且相邻两次间隔 ≥20ms;SDK 自己不做限速,所以由调用方排队。
 */
export const TRADE_WINDOW_MS = 30_000;
export const TRADE_WINDOW_CAP = 30;
export const TRADE_MIN_INTERVAL_MS = 20;

/** 账户卡的市场标识。长桥一个账户同时覆盖港股/美股,所以只派生一张卡。 */
export const ACCOUNT_MARKET = 'stock';

/** 账户能力 id。 */
export const CAPABILITY_ACCOUNT = 'longbridge-account';

/** `client.remark` 里写入本地 clientOrderId 的前缀;撤单/挂单表靠它反查。 */
export const REMARK_PREFIX = 'dsh-invest:';

/** 行情/交易请求的诊断前缀。 */
export const LOG_PREFIX = '[dsh-invest-provider-longbridge]';
