/**
 * 数据源设置的**纯模型** —— 双半共享(host 落盘、浏览器读表单)。
 *
 * 为什么是一份 `normalizeSettings(raw: unknown)` 而不是 schemastery:这份设置要
 * 经 HTTP 来回(设置对话框 PUT、图表 GET),而不可信的输入**永远不能抛错** ——
 * 一个手改坏的 settings.json 不该让插件装不上,也不该让设置页打不开。所以入口
 * 只有一个函数:任何形状的输入都折成一份完整、可用的设置,坏值逐字段退回默认。
 *
 * 字段名的运行时真源也在这里:`BUILTIN_PROVIDERS` 的 id 同时是
 *   · 设置里的 provider id;
 *   · 宿主 `/dsh-invest/data/:venue/bars` 的 venue;
 *   · 图表里的标的写法 `BINANCE:BTCUSDT` 的前半段。
 * 三处指的是同一个字符串,所以只能有一份字面量。
 *
 * @module dsh-invest/shared/settings
 */


/** 设置的 schema 版本。读到的旧版本一律按当前版本规整(只增不改的字段才有意义)。 */
export const SETTINGS_SCHEMA_VERSION = 1;

/** 一个内置数据源的出厂值。 */
export interface BuiltinProviderPreset {
  /** provider id;同时是 venue 与标的里的 provider 段。 */
  readonly id: string;
  /** 默认显示名。 */
  readonly label: string;
  /** 默认接口地址(只含 origin,路径由 venue 自己拼)。 */
  readonly baseUrl: string;
}

/**
 * 内置宿主源 —— 顺序即设置页里的顺序。
 *
 * 微内核之后**为空**:每一个交易所(Coinbase / Hyperliquid / Binance …)都由
 * `integrations/dsh-invest-provider-*` 通过 `ctx.invest` 注册。这里保留空数组,
 * 是因为设置模型、规整器与设置页都按「可能有一个核心自带源」写;新增核心自带源时
 * 只需补这一处。
 */
export const BUILTIN_PROVIDERS: readonly BuiltinProviderPreset[] = [];

/** 自定义 provider id 的形状:小写字母开头,便于直接当 URL 段与标的段。 */
const CUSTOM_ID = /^[a-z][a-z0-9_-]{0,23}$/;

/** 自定义数据源上限:设置文件是用户可手改的,这里给一个可校验的上界。 */
export const MAX_CUSTOM_PROVIDERS = 24;

/**
 * 一个值能不能当自定义 provider 的 id。
 *
 * 与 `normalizeSettings` 用同一条规则:对话框在保存前先拦一次,用户不必等到
 * 宿主把那一项丢掉才发现 id 写错了。
 * @param value - 待检查的 id。
 * @returns 合法时为 true。
 */
export function isCustomProviderId(value: string): boolean {
  return CUSTOM_ID.test(value);
}

/** 一个内置数据源的**用户可改**部分。 */
export interface BuiltinProviderSettings {
  id: string;
  label: string;
  baseUrl: string;
  enabled: boolean;
  /** 这个源自己的代理选择;缺省跟随全局。 */
  proxy: ProviderProxySettings;
}

/** 一个通用数据源(用户自己加的)。 */
export interface CustomProviderSettings {
  id: string;
  label: string;
  /** `GET <urlTemplate>`,占位符见 `renderUrlTemplate`。 */
  urlTemplate: string;
  enabled: boolean;
  /** 这个源自己的代理选择;缺省跟随全局。 */
  proxy: ProviderProxySettings;
}

/** 代理设置(只支持 HTTP 代理,见 host/feed/proxy)。 */
export interface ProxySettings {
  enabled: boolean;
  url: string;
}

/** 单个宿主数据源如何选代理。 */
export type ProviderProxyMode = 'global' | 'none' | 'custom';

/** 一个宿主数据源的代理设置。 */
export interface ProviderProxySettings {
  /** 跟随全局、不使用、或使用下面的自定义地址。 */
  mode: ProviderProxyMode;
  /** 仅 `mode === 'custom'` 时使用。 */
  url: string;
}

/**
 * 一项能力的探针结论。
 *
 * id 是**交易所适配器**定义的稳定契约(核心 Binance 的四项、插件交易所自己的若干项)。
 * `label/kind/market` 是目录投影,跟着结果一起落盘,插件卸载后旧连接仍然画得出来。
 */
export interface ExchangeCapabilitySettings {
  readonly id: string;
  /** 展示名;核心能力可以缺省,由界面按已知 id 翻译。 */
  readonly label?: string;
  /** 数据能力决定数据源卡,账户能力决定账户卡。 */
  readonly kind?: 'data' | 'account';
  /** 稳定市场标识(用于卡片 id 后缀与界面分组)。 */
  readonly market?: string;
  /** 探针是否拿到了肯定答复。 */
  readonly available: boolean;
  /** 账户能力的状态(数据能力只有可用/不可用)。没有「降级」:能交易就是 connected。 */
  readonly state?: 'connected' | 'read-only' | 'unauthorized' | 'unreachable';
  /** 失败原因;成功时缺省。 */
  readonly message?: string;
}

/**
 * 一个交易所 API Key 连接。
 *
 * 它是**唯一可编辑的实体**:账户卡与数据源卡都在探针后由它派生、不可单独改。
 * 密钥不进这里：由 provider 自己的凭据存储保管（默认是 DSH 官方凭据域）。
 */
export interface ExchangeConnectionSettings {
  readonly id: string;
  /** 适配器 id(`ctx.execution 切面` 注册的 id)。旧文件里的 `exchange` 会迁移到这里。 */
  readonly exchangeId: string;
  /** 适配器展示名;插件卸载后仍能让用户认出这是哪家交易所。 */
  readonly exchangeLabel?: string;
  readonly mode: 'live' | 'testnet';
  readonly label: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** 凭据末四位,只用于让用户认出是哪一把;不是凭据。 */
  readonly credentialHint?: string;
  /** 这个连接的出站代理;缺省跟随全局。 */
  readonly proxy: ProviderProxySettings;
  readonly capabilities: readonly ExchangeCapabilitySettings[];
  /** 派生出的账户卡 id。 */
  readonly accountIds: readonly string[];
  /** 派生出的数据源卡 id。 */
  readonly sourceIds: readonly string[];
}

/** 由交易所 Key 派生出的数据源卡(不可编辑,随连接一起增删)。 */
export interface ExchangeSourceSettings {
  /** 同时是 venue id 与图表标的的 provider 段;不能带连字符(Vela 的解析规则)。 */
  readonly id: string;
  readonly label: string;
  readonly baseUrl: string;
  readonly enabled: boolean;
  readonly proxy: ProviderProxySettings;
  readonly connectionId: string;
  /** 哪个适配器负责把这条源变成 venue。 */
  readonly exchangeId: string;
  readonly market: string;
  /** 浏览器换源时怎么折 ticker;缺省 `keep`。 */
}

/** 通用界面偏好。 */
export interface GeneralSettings {
  /** 紧凑模式:减小图表 header 与画布之间的间距。 */
  compact: boolean;
}

/** 回放偏好。 */
export interface ReplaySettings {
  /** 播放间隔(ms);250–5000。 */
  intervalMs: number;
  /** 开始回放后立即自动播放。 */
  autoPlay: boolean;
  /** 回放时显示 Vela 的水印/状态提示。 */
  watermark: boolean;
}

/**
 * 一份完整的设置。
 *
 * **没有「当前数据源」字段**:取数端点由标的自己携带(`VENUE:TICKER`);自选在写入时
 * 绑定 venue,盯盘用账户执行器声明的 venue 或 Executor Session 绑定的数据源。一个全局默认值只会让
 * 裸代码在别处设置变化时静默指向另一个交易所,
 * 还会把「保存设置」变成「切换当前图表标的」的副作用。
 */
export interface InvestSettings {
  general: GeneralSettings;
  replay: ReplaySettings;
  schemaVersion: number;
  proxy: ProxySettings;
  builtins: BuiltinProviderSettings[];
  custom: CustomProviderSettings[];
  /** 交易所 API Key 连接;账户卡与数据源卡由它的探针结果派生。 */
  exchanges: ExchangeConnectionSettings[];
  /** 交易所 Key 派生出的数据源卡;不能在数据源页单独编辑。 */
  exchangeSources: ExchangeSourceSettings[];
}

/**
 * 出厂设置。
 *
 * `proxy.url` 给一个示例值而不是空串:空串 + 勾选是「我启用了但没填」,而设置页
 * 需要一个能直接点保存的起点。默认关闭,所以这个值不会自己生效。
 */
export const DEFAULT_GENERAL: GeneralSettings = {
  compact: false,
};

export const DEFAULT_REPLAY: ReplaySettings = {
  intervalMs: 1000,
  autoPlay: false,
  watermark: true,
};

export const DEFAULT_SETTINGS: InvestSettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  general: { ...DEFAULT_GENERAL },
  replay: { ...DEFAULT_REPLAY },
  proxy: { enabled: false, url: 'http://127.0.0.1:7890' },
  builtins: BUILTIN_PROVIDERS.map((preset) => ({
    id: preset.id,
    label: preset.label,
    baseUrl: preset.baseUrl,
    enabled: true,
    proxy: { mode: 'global', url: '' },
  })),
  custom: [],
  exchanges: [],
  exchangeSources: [],
};

/** 把任意值收成普通对象;其余形状(含数组)返回 undefined。 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/** 非空字符串(trim 后);其它值给空串。 */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 布尔开关:只认 `true`/`false`,其余退回缺省。 */
function flagOf(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * 一个值是不是 http(s) URL。
 *
 * 数据源的 `baseUrl`/`urlTemplate` 与代理地址共用它:拼进请求的一律先过这里,
 * 免得 `file://` 或一个拼错的字符串悄悄进到出站请求里。
 * @param value - 待检查的值。
 * @returns 是 http/https 绝对 URL 时为 true。
 */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 读一个 URL 字段:空/非法时退回 `fallback`。 */
function urlOf(value: unknown, fallback: string): string {
  const candidate = textOf(value).replace(/\/+$/, '');
  return candidate !== '' && isHttpUrl(candidate) ? candidate : fallback;
}

/** 一个源缺省的代理选择:跟随全局。 */
export const DEFAULT_PROVIDER_PROXY: ProviderProxySettings = { mode: 'global', url: '' };

/** 规整单个源的代理设置。 */
function normalizeProviderProxy(raw: unknown): ProviderProxySettings {
  const item = asRecord(raw);
  if (item === undefined) return { ...DEFAULT_PROVIDER_PROXY };
  const mode = item['mode'];
  return {
    mode: mode === 'none' || mode === 'custom' || mode === 'global' ? mode : 'global',
    url: textOf(item['url']),
  };
}

/** 规整内置数据源:每一项都从出厂值出发,只接受合法的覆盖值。 */
function normalizeBuiltins(raw: unknown): BuiltinProviderSettings[] {
  const entries = Array.isArray(raw) ? raw : [];
  return BUILTIN_PROVIDERS.map((preset) => {
    // 同一个 id 出现多次时取第一条:后面的重复项是没有意义的手改残留。
    const item = entries
      .map((entry) => asRecord(entry))
      .find((entry) => entry !== undefined && textOf(entry['id']).toLowerCase() === preset.id);
    const label = item === undefined ? '' : textOf(item['label']);
    return {
      id: preset.id,
      label: label === '' ? preset.label : label,
      baseUrl: urlOf(item?.['baseUrl'], preset.baseUrl),
      enabled: flagOf(item?.['enabled'], true),
      proxy: normalizeProviderProxy(item?.['proxy']),
    };
  });
}

/** 规整自定义数据源:id 非法、与内置重名、重复的一律丢弃。 */
function normalizeCustom(raw: unknown): CustomProviderSettings[] {
  const entries = Array.isArray(raw) ? raw : [];
  const seen = new Set(BUILTIN_PROVIDERS.map((preset) => preset.id));
  const custom: CustomProviderSettings[] = [];
  for (const entry of entries) {
    if (custom.length >= MAX_CUSTOM_PROVIDERS) break;
    const item = asRecord(entry);
    if (item === undefined) continue;
    const id = textOf(item['id']).toLowerCase();
    if (!CUSTOM_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const label = textOf(item['label']);
    const urlTemplate = urlOf(item['urlTemplate'], '');
    // 没有可用地址的条目留下只会是一个「启用了但取不到数」的死开关。
    if (urlTemplate === '') continue;
    custom.push({
      id,
      label: label === '' ? id : label,
      urlTemplate,
      enabled: flagOf(item['enabled'], true),
      proxy: normalizeProviderProxy(item['proxy']),
    });
  }
  return custom;
}

/** 交易所连接 id 的形状(可以带连字符;它不是 venue/标的段)。 */
const EXCHANGE_ID = /^[a-z][a-z0-9-]{1,47}$/;
/** 适配器 id 的形状;由 `ctx.execution 切面` 注册时保证。 */
const EXCHANGE_ADAPTER_ID = /^[a-z][a-z0-9_-]{0,31}$/;
/** 派生数据源 id 的形状:Vela 的 provider 段只认 `[A-Za-z0-9_.]`。 */
const EXCHANGE_SOURCE_ID = /^[a-z][a-z0-9_]{1,47}$/;
/** 市场标识;同时用作账户卡 id 后缀与数据源 id 的一段,所以不允许连字符。 */
const EXCHANGE_MARKET = /^[a-z][a-z0-9]{0,15}$/;
/** 能力 id;插件可以带连字符,但必须以小写字母开头。 */
const EXCHANGE_CAPABILITY = /^[a-z][a-z0-9-]{0,31}$/;
/** 连接数上限:设置文件是用户可手改的。 */
export const MAX_EXCHANGE_CONNECTIONS = 16;

/** 规整一项能力;id 由适配器定义,核心不维护白名单。 */
function normalizeCapability(raw: unknown): ExchangeCapabilitySettings | undefined {
  const item = asRecord(raw);
  if (item === undefined) return undefined;
  const id = textOf(item['id']).toLowerCase();
  if (!EXCHANGE_CAPABILITY.test(id)) return undefined;
  const state = item['state'];
  const message = textOf(item['message']);
  const label = textOf(item['label']);
  const kind = item['kind'];
  const market = textOf(item['market']).toLowerCase();
  return {
    id,
    ...(label === '' ? {} : { label }),
    ...(kind === 'data' || kind === 'account' ? { kind } : {}),
    ...(EXCHANGE_MARKET.test(market) ? { market } : {}),
    available: flagOf(item['available'], false),
    ...(state === 'connected' || state === 'read-only'
      || state === 'unauthorized' || state === 'unreachable' ? { state } : {}),
    ...(message === '' ? {} : { message }),
  };
}

/** 规整交易所连接:坏项丢弃,id 重复时取第一条。 */
function normalizeExchanges(raw: unknown): ExchangeConnectionSettings[] {
  const entries = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const items: ExchangeConnectionSettings[] = [];
  for (const entry of entries) {
    if (items.length >= MAX_EXCHANGE_CONNECTIONS) break;
    const item = asRecord(entry);
    if (item === undefined) continue;
    const id = textOf(item['id']).toLowerCase();
    if (!EXCHANGE_ID.test(id) || seen.has(id)) continue;
    // 旧文件用 `exchange: 'binance'`;新文件用 `exchangeId`。两者都认。
    // 两个都缺时不猜 `binance`:那会把一条不知道属于哪个交易所的连接
    // 派生成 binance 的凭证/账户，读档失败反而是更安全的结果。
    const exchangeId = textOf(item['exchangeId'] ?? item['exchange']).toLowerCase();
    if (exchangeId === '' || !EXCHANGE_ADAPTER_ID.test(exchangeId)) continue;
    const mode = item['mode'];
    if (mode !== 'live' && mode !== 'testnet') continue;
    seen.add(id);
    const label = textOf(item['label']);
    const exchangeLabel = textOf(item['exchangeLabel']);
    const capabilities = (Array.isArray(item['capabilities']) ? item['capabilities'] : [])
      .map(normalizeCapability)
      .filter((capability): capability is ExchangeCapabilitySettings => capability !== undefined);
    const accountIds = (Array.isArray(item['accountIds']) ? item['accountIds'] : [])
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
      .map((value) => value.trim());
    const sourceIds = (Array.isArray(item['sourceIds']) ? item['sourceIds'] : [])
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
      .map((value) => value.trim());
    const hint = textOf(item['credentialHint'] ?? item['apiKeyHint']);
    const createdAt = typeof item['createdAt'] === 'number' && Number.isFinite(item['createdAt']) ? item['createdAt'] : 0;
    const updatedAt = typeof item['updatedAt'] === 'number' && Number.isFinite(item['updatedAt']) ? item['updatedAt'] : createdAt;
    items.push({
      id,
      exchangeId,
      ...(exchangeLabel === '' ? {} : { exchangeLabel }),
      mode,
      label: label === '' ? `${exchangeLabel === '' ? exchangeId : exchangeLabel} ${mode}` : label,
      createdAt,
      updatedAt,
      ...(hint === '' ? {} : { credentialHint: hint.slice(-4) }),
      proxy: normalizeProviderProxy(item['proxy']),
      capabilities,
      accountIds,
      sourceIds,
    });
  }
  return items;
}

/** 规整派生的数据源卡:只能挂在已存在的连接上,id 不能与内置/自定义重复。 */
function normalizeExchangeSources(
  raw: unknown,
  connections: readonly ExchangeConnectionSettings[],
  custom: readonly CustomProviderSettings[],
): ExchangeSourceSettings[] {
  const entries = Array.isArray(raw) ? raw : [];
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]));
  const seen = new Set([
    ...BUILTIN_PROVIDERS.map((preset) => preset.id),
    ...custom.map((provider) => provider.id),
  ]);
  const sources: ExchangeSourceSettings[] = [];
  for (const entry of entries) {
    if (sources.length >= MAX_EXCHANGE_CONNECTIONS * 2) break;
    const item = asRecord(entry);
    if (item === undefined) continue;
    const id = textOf(item['id']).toLowerCase();
    if (!EXCHANGE_SOURCE_ID.test(id) || seen.has(id)) continue;
    const connectionId = textOf(item['connectionId']);
    const connection = connectionById.get(connectionId);
    if (connection === undefined) continue;
    const exchangeId = textOf(item['exchangeId']).toLowerCase() || connection.exchangeId;
    if (!EXCHANGE_ADAPTER_ID.test(exchangeId)) continue;
    const market = textOf(item['market']).toLowerCase();
    if (!EXCHANGE_MARKET.test(market)) continue;
    const baseUrl = urlOf(item['baseUrl'], '');
    if (baseUrl === '') continue;
    seen.add(id);
    const label = textOf(item['label']);
    sources.push({
      id,
      label: label === '' ? id : label,
      baseUrl,
      enabled: flagOf(item['enabled'], true),
      proxy: normalizeProviderProxy(item['proxy']),
      connectionId,
      exchangeId,
      market,
    });
  }
  return sources;
}

/** 规整通用偏好。 */
function normalizeGeneral(raw: unknown): GeneralSettings {
  const item = asRecord(raw);
  return { compact: flagOf(item?.['compact'], DEFAULT_GENERAL.compact) };
}

/** 规整回放偏好:数字夹在合理范围,布尔只认真值。 */
function normalizeReplay(raw: unknown): ReplaySettings {
  const item = asRecord(raw);
  const interval = item?.['intervalMs'];
  return {
    intervalMs: typeof interval === 'number' && Number.isFinite(interval)
      ? Math.max(250, Math.min(5000, Math.round(interval)))
      : DEFAULT_REPLAY.intervalMs,
    autoPlay: flagOf(item?.['autoPlay'], DEFAULT_REPLAY.autoPlay),
    watermark: flagOf(item?.['watermark'], DEFAULT_REPLAY.watermark),
  };
}

/** 规整代理:enabled 只认布尔;url 保留原文(合法性由使用方判断并告警)。 */
function normalizeProxy(raw: unknown): ProxySettings {
  const item = asRecord(raw);
  // 缺字段(老文件/空 body)用出厂示例;字段在但被清空则保留空串 —— 后者是用户
  // 明确清掉的动作,替它填回去会让「取消代理地址」看起来没生效。
  if (item === undefined) return { ...DEFAULT_SETTINGS.proxy };
  return {
    enabled: flagOf(item['enabled'], DEFAULT_SETTINGS.proxy.enabled),
    url: textOf(item['url']),
  };
}

/**
 * 深拷贝出厂设置(设置对象会被表单原地改,共享常量不能交给调用方)。
 */
function defaultSettings(): InvestSettings {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    general: { ...DEFAULT_GENERAL },
    replay: { ...DEFAULT_REPLAY },
    proxy: { ...DEFAULT_SETTINGS.proxy },
    builtins: DEFAULT_SETTINGS.builtins.map((provider) => ({ ...provider })),
    custom: [],
    exchanges: [],
    exchangeSources: [],
  };
}

/**
 * 把任意输入规整成一份完整设置。**永不抛错**。
 * @param raw - 磁盘上的 JSON、HTTP 请求体,或 `undefined`。
 * @returns 完整且可用的设置;不可用的字段逐项退回默认值。
 */
export function normalizeSettings(raw: unknown): InvestSettings {
  const record = asRecord(raw);
  if (record === undefined) return defaultSettings();
  const builtins = normalizeBuiltins(record['builtins']);
  const custom = normalizeCustom(record['custom']);
  const exchanges = normalizeExchanges(record['exchanges']);
  const exchangeSources = normalizeExchangeSources(record['exchangeSources'], exchanges, custom);
  return {
    // 版本号由代码决定:让调用方写它等于允许把文件写成一个我们不认识的版本。
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    general: normalizeGeneral(record['general']),
    replay: normalizeReplay(record['replay']),
    proxy: normalizeProxy(record['proxy']),
    builtins,
    custom,
    exchanges,
    exchangeSources,
  };
}

/**
 * 数据源在图表里的 provider 名:就是设置里的 id 本身(`binance`),不改大小写。
 *
 * **只有一种写法**:裸 provider id。数据全部由宿主取(`hostProviderFor`)。
 * @param providerId - 设置里的 provider id。
 * @returns 标的的 provider 段。
 */
export function hostProviderLabel(providerId: string): string {
  return providerId;
}

/** 一个宿主源最终使用的代理(解析 global/none/custom)。 */
export function providerProxyOf(
  settings: InvestSettings,
  provider: { readonly proxy: ProviderProxySettings },
): ProxySettings {
  if (provider.proxy.mode === 'none') return { enabled: false, url: '' };
  if (provider.proxy.mode === 'custom') {
    return { enabled: provider.proxy.url.trim() !== '', url: provider.proxy.url };
  }
  return settings.proxy;
}

/** 取宿主源(内置/自定义/交易所派生)的配置;直连源返回 undefined。 */
export function hostProviderOf(
  settings: InvestSettings,
  providerId: string,
): BuiltinProviderSettings | CustomProviderSettings | ExchangeSourceSettings | undefined {
  return settings.builtins.find((provider) => provider.id === providerId)
    ?? settings.custom.find((provider) => provider.id === providerId)
    ?? settings.exchangeSources.find((provider) => provider.id === providerId);
}

/** 一个 provider id 是不是交易所 Key 派生的数据源。 */
export function isExchangeSource(settings: InvestSettings, providerId: string): boolean {
  return settings.exchangeSources.some((provider) => provider.id === providerId);
}

/** 取某个交易所连接派生的数据源卡。 */
export function exchangeSourcesOf(
  settings: InvestSettings,
  connectionId: string,
): ExchangeSourceSettings[] {
  return settings.exchangeSources.filter((provider) => provider.connectionId === connectionId);
}
