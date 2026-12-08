// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 数据源描述:核心内置源与其它 DSH 插件注册的源共用这一形状。
 *
 * 这一层承载「有哪些源、能不能用于动态选股」的元数据,不承载取数协议:
 * 数据源挂在 `ctx.ctx.invest` 注册表上,设置页/动态分组通过 Host 只读路由读它。
 * 行情接入仍由各源自己的 host/client 适配器负责,核心不 import 它们。
 *
 * @module dsh-invest/shared/sources
 */

import type { LocalizedText } from './locale.ts';
import type { MarketIdentity } from './invest/identity.ts';
import type { ProviderVenueCapabilities, VenueClock } from './venue-clock.ts';
import type { VenueCaps } from './invest/projection.ts';

/**
 * 通用自定义数据源（URL 模板）的常用 Vela 周期。
 *
 * 通用契约本身没有能力声明，这里给一组常用档位；上游不支持时由请求回 4xx
 * 折成 `not-covered`。插件 provider 不走这张表，按自己的 caps 声明任意周期。
 * 客户端也用这份表回答 `info().supportedTimeframes`。
 */
export const GENERIC_TIMEFRAMES = ['1', '5', '15', '30', '60', '240', 'D', 'W', 'M', 'Y'] as const;

/**
 * wire 上的能力投影。
 *
 * 与 `VenueCaps` 同构；单独起名是把它固定成**可序列化**的契约。`connKey` 是
 * host 半的连接账本（函数），从 `VenueCaps.stream` 起就不在投影里 —— 所以
 * 这个别名天然不可能把它带上 wire。
 */
export type ProviderVenueCaps = VenueCaps;

/**
 * 插件 venue 的可过 wire 元数据。
 *
 * 只放标量/数组:`Venue` 上的 `request` / `parse` / `accepts` 是函数,
 * `JSON.stringify` 会把它们静默丢掉 —— 表现是「设置页看得见源、图表取不到数」。
 * 函数留在 host 半的注册表里,这一份是它给浏览器看的投影。
 */
export interface ProviderVenueInfo {
  /** 领域 id(无冒号);同时也是 `/data/:venue/bars` 的 venue。 */
  readonly id: string;
  /** 支持的 Vela 周期。 */
  readonly timeframes: readonly string[];
  /** 单次上游请求的根数上限。 */
  readonly maxLimit: number;
  /** 展示名（双语；客户端按当前 locale 选一个给 Vela 的 `displayName`）。 */
  readonly displayName?: LocalizedText;
  /** 这个源是否需要 API Key（提示用；值始终由宿主侧持有）。 */
  readonly requiresApiKey?: boolean;
  /** 粗粒度市场类型；Hub 推送用它选市场族（spot/perp/stock…）。 */
  readonly marketType?: 'spot' | 'perp' | 'future' | 'option' | 'stock' | 'fx';
  /**
   * manifest 声明的市场：family + 可选合约条款，按声明顺序。
   *
   * 键（`marketKey`）只在需要比较/匹配时现算，wire 上不拿它当结构表的索引。
   */
  readonly markets?: readonly MarketIdentity[];
  /** 未限定市场时的默认市场。 */
  readonly defaultMarket?: string;
  /**
   * venue 级时钟;缺省 = 连续市场。
   *
   * 按标的细化的 `clockOf` 不过 wire —— 它在 `/data/:venue/symbol` 与
   * `/data/:venue/calendar` 里由宿主解析。
   */
  readonly clock?: VenueClock;
  /** 标的图标 URL 模板(`{ticker}` / `{base}`);缺省无图标。 */
  readonly symbolIcon?: string;
  /**
   * venue 实际实现了哪些 DataProvider 可选面。
   *
   * 缺省(旧宿主)时客户端保持今天的「全 true」口径:交易所 Key 派生源不在
   * `/sources` 里,默认 false 会把它们的标的搜索关掉。
   */
  readonly capabilities?: ProviderVenueCapabilities;
  /**
   * manifest 的能力投影：Router、设置页、图表选择器共用同一份判据。
   * 缺省（旧宿主）时客户端按 `markets`/`timeframes` 的粗字段降级。
   *
   * wire 上不含 `lake` 切面：它的 `calendars` 是 host 路由用的（同市场的 venue
   * 会各带一份整表），浏览器侧没有消费者。
   */
  readonly caps?: ProviderVenueCaps;
}

/** 源声明的默认标的；venue 就是源自己的 id。 */
export interface DefaultInstrument {
  readonly ticker: string;
  readonly market?: string;
}

/** 一条数据源。核心内置源与插件源共用同一形状。 */
export interface PluginSourceInfo {
  /** 稳定 id;同一插件重复注册由注册表拒绝。 */
  readonly id: string;
  /** 展示名(双语;两种语言都必填)。 */
  readonly label: LocalizedText;
  /** 一句话说明(可选,双语)。 */
  readonly description?: LocalizedText;
  /** 核心内置源。设置页的「插件数据源」不重复列它。 */
  readonly builtin?: boolean;
  /** 注册它的 npm 包名（多 venue 的 provider 靠它归组）；缺省不知道归属。 */
  readonly plugin?: string;
  /** 是否允许动态分组用它筛股;默认 false。 */
  readonly dynamicScreen?: boolean;
  /** 资产类别(动态分组展示用)。 */
  readonly assetClass?: 'crypto' | 'equity' | 'etf' | 'fund' | 'index' | 'bond'
    | 'convertible' | 'future' | 'option' | 'fx' | 'macro' | 'prediction';
  /** 市场类型(动态分组展示用)。 */
  readonly marketType?: 'spot' | 'perp' | 'future' | 'option' | 'stock' | 'fx';
  /** 排序(小的在前);缺省按 label。 */
  readonly order?: number;
  /** 图标。核心自带 id 或插件 SVG;见 {@link sanitizePluginIcon}。 */
  readonly icon?: PluginIcon;
  /** 外链:官网 / 文档 / 申请 API Key / 状态页。 */
  readonly links?: readonly PluginLink[];
  /** 新工作区的默认标的；缺省不猜。 */
  readonly defaultInstrument?: DefaultInstrument;
  /** 旧 venue id / 旧 provider 段;迁移期读数据、选择器前缀与宿主结构化引用解析用。 */
  readonly aliases?: readonly string[];
  /**
   * 有它 = 这条源能取数。wire 上只有 {@link ProviderVenueInfo} 那份投影;
   * host 半注册时传的是完整的 `Venue`(带 request/parse),投影由注册表完成。
   */
  readonly venue?: ProviderVenueInfo;
}

/**
 * 核心内置的公开行情源。
 *
 * 它们和插件源走同一个 `ctx.ctx.invest` 注册表,所以动态分组不需要再维护
 * 第二份「可用数据源」清单。
 */
export const BUILTIN_SOURCES: readonly Omit<PluginSourceInfo, 'venue'>[] = [];


/** 一条源可用的图标。 */
export type PluginIcon =
  | { readonly kind: 'builtin'; readonly id: string }
  | { readonly kind: 'svg'; readonly viewBox: string; readonly body: string };

/** 一条外链。 */
export interface PluginLink {
  readonly rel: 'homepage' | 'docs' | 'api-key' | 'support' | 'status';
  readonly url: string;
  /** 只对 `api-key` 有意义:实盘与测试网不是同一个站。 */
  readonly mode?: 'live' | 'testnet';
  /** 可选的覆盖文案。 */
  readonly label?: LocalizedText;
}

/** SVG 里允许的几何元素。 */
const ICON_TAGS = new Set([
  'path', 'circle', 'rect', 'line', 'polyline', 'polygon',
  'g', 'defs', 'lineargradient', 'stop',
]);

/** `viewBox` 必须是四个有限数。 */
const VIEW_BOX = /^\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/;

/** 不允许出现在 SVG 里的模式。 */
const ICON_FORBIDDEN = [
  /<\s*\/?(script|foreignObject|image|use|style|animate|animateTransform|animateMotion|set|iframe|object|embed|audio|video|canvas|text|tspan|textPath|filter|mask|pattern|marker|symbol|switch|a|svg)\b/i,
  /\son[a-z]+\s*=/i,
  /(?:xlink:)?href\s*=/i,
  /(?:javascript|data|https?|ftp):/i,
  /@import|expression\s*\(|behavior\s*:/i,
  /<!--|<!\[cdata\[|<!doctype/i,
];

/**
 * 校验插件图标。**失败开放**:坏图标只让图标缺席,不让整条源注册不上。
 *
 * 只接受几何子集,拒绝脚本、事件属性、外链与超大片段;`viewBox` 必须是四个
 * 有限数且宽高为正。
 * @param icon - 插件声明的图标。
 * @returns 可渲染的图标;不合法时 undefined。
 */
export function sanitizePluginIcon(icon: PluginIcon | undefined): PluginIcon | undefined {
  if (icon === undefined) return undefined;
  if (icon.kind === 'builtin') return icon.id.trim() === '' ? undefined : icon;
  const viewBox = icon.viewBox.trim();
  const match = VIEW_BOX.exec(viewBox);
  if (match === null) return undefined;
  if (!(Number(match[3]) > 0) || !(Number(match[4]) > 0)) return undefined;
  const body = icon.body.trim();
  if (body === '' || new TextEncoder().encode(body).length > 8 * 1024) return undefined;
  if (ICON_FORBIDDEN.some((pattern) => pattern.test(body))) return undefined;
  for (const tag of body.matchAll(/<\s*\/?\s*([a-zA-Z][\w:-]*)/g)) {
    const name = tag[1]?.toLowerCase();
    if (name === undefined || !ICON_TAGS.has(name)) return undefined;
  }
  return { kind: 'svg', viewBox, body };
}
