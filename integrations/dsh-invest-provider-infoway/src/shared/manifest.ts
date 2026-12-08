// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * manifest:九个 venue 的装配。每个市场各自提供目录、历史、盘口和模拟盘。
 *
 * 九个 venue 共用**同一个上游客户端**:限速是按 Key 算的,分客户端反而更容易撞线。
 * 每个 venue 的 caps 都由它自己的声明决定(周期表、市场、目录列表类型),所以
 * 外汇少两个周期这件事只体现在 `infoway.fx` 的 caps 上 —— 校验层会先挡掉,
 * 不会出现「菜单里有、点了报错」。
 *
 * 没有 `snapshot` / `lake`，`stream` 使用 HTTP 轮询。
 *
 *  · 快照:上游没有横截面快照端点(`batch_trade` 是逐标的的),按标的轮询会立刻
 *    撞上每秒 1 次的免费额度;
 *  · 推送:WebSocket 是另一个协议面,本版没接;图表按 3 秒轮询拿形成中的那根;
 *  · 湖:能回填,但免费档的分钟历史只有约半年,回填的收益不值一个新驱动;
 *  · 执行面只有 `paper`:Infoway 是数据源,没有下单 API;在线模拟盘按盘口估算排队,
 *    不声明凭据、不挂 adapter(见 `host/execution.ts`)。
 *
 * @module dsh-invest-provider-infoway/shared/manifest
 */

import type { MarketDecl, VenueManifest } from 'dsh-invest';
import { readConfig, type InfowaySettings } from '../config.ts';
import { createInfowayCatalog } from '../host/catalog.ts';
import { createInfowayDepthReader } from '../host/detail.ts';
import { createInfowayStream } from '../host/stream.ts';
import { infowayExecutionFacet } from '../host/execution.ts';
import { createInfowayHistory } from '../host/history.ts';
import { createInfowayClient, type InfowayClient } from '../host/http.ts';
import type { KeySourceOptions } from '../host/auth.ts';
import { PLUGIN_NAME, SOURCE_LINKS } from './descriptor.ts';
import { VENUES, type MarketSpec, type VenueSpec } from './markets.ts';

/** manifest 工厂的可注入面(测试与镜像用)。 */
export interface InfowayManifestOptions extends KeySourceOptions {
  /** 源站;测试/镜像可换。 */
  readonly origin?: string;
  /** 上游客户端;给了就九个 venue 共用它(测试注入假端口)。 */
  readonly client?: InfowayClient;
  /** 时钟;测试注入固定值。 */
  readonly now?: () => number;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
  /** 只装配哪几个 venue(测试用);缺省全部。 */
  readonly ids?: readonly string[];
  /** 插件设置(volatile);每次请求重新读。缺省用 schema 默认值。 */
  readonly settings?: () => InfowaySettings;
}

/** 一个市场声明:纯数据,caps 与它一一对应。 */
function marketDeclOf(market: MarketSpec): MarketDecl {
  return {
    family: market.family,
    ...(market.contract === undefined ? {} : { contract: market.contract }),
    display: { ...market.display },
    symbols: { matches: market.matches },
    ...(market.clock === undefined ? {} : { clock: market.clock }),
  };
}

/** 一个 venue 的 manifest。 */
function manifestOf(
  spec: VenueSpec,
  client: InfowayClient,
  options: InfowayManifestOptions,
  settingsOf: () => InfowaySettings,
): VenueManifest {
  const shared = {
    client,
    credentialRef: () => settingsOf().credentialRef,
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
    ...(options.environment === undefined ? {} : { environment: options.environment }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
  };
  const history = createInfowayHistory(spec, shared);
  return {
    id: spec.id,
    display: { ...spec.display },
    description: { ...spec.description },
    links: [...SOURCE_LINKS],
    // 宿主按工作区解析凭据(`HistoryQuery.credentials`);读不到时解析器自己退到
    // 凭据域 / `.env` / 启动环境。
    requiresApiKey: true,
    assetClass: spec.assetClass,
    marketType: spec.marketType,
    order: spec.order,
    ...(spec.dynamicScreen === true ? { dynamicScreen: true } : {}),
    defaultInstrument: spec.defaultInstrument,
    plugin: PLUGIN_NAME,
    markets: spec.markets.map(marketDeclOf),
    facets: {
      catalog: createInfowayCatalog(spec, {
        ...shared,
        // 目录缓存时长由设置决定(分钟);getter 让它在线改动下一次就生效。
        ttlMs: () => settingsOf().catalogTtlMinutes * 60_000,
      }),
      history,
      stream: createInfowayStream({
        detail: createInfowayDepthReader(spec, shared),
        ...(options.warn === undefined ? {} : { warn: options.warn }),
      }),
      execution: infowayExecutionFacet(spec, history),
    },
  };
}

/**
 * 造九个 venue 的 manifest。
 * @param options - 凭据、源站、客户端、时钟与诊断出口。
 * @returns manifest 数组(一个市场一个 venue)。
 */
export function infowayManifests(options: InfowayManifestOptions = {}): readonly VenueManifest[] {
  const fallbackSettings = readConfig(undefined);
  const settingsOf = options.settings ?? (() => fallbackSettings);
  const client = options.client ?? createInfowayClient({
    ...(options.origin === undefined ? {} : { origin: options.origin }),
    // 基线间隔每次请求重新读:免费档把设置改成 1100ms 就能完全避开 429。
    baseIntervalMs: () => settingsOf().requestIntervalMs,
  });
  const ids = options.ids;
  const wanted = ids === undefined
    ? VENUES
    : VENUES.filter((spec) => ids.includes(spec.id));
  return wanted.map((spec) => manifestOf(spec, client, options, settingsOf));
}

/** 导出给测试:venue 声明表。 */
export { VENUES } from './markets.ts';
