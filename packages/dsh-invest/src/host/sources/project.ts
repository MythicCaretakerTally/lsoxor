/**
 * manifest 投影 → 可过 wire 的元数据。
 *
 * M5 之后没有第二份注册形状：`/sources`、feed、设置页都从 manifest 直接投影。
 * 展示字段只在这里读一次，取数 venue 由 `host/invest/project.ts` 单独生成。
 *
 * @module dsh-invest/host/sources/project
 */

import {
  sanitizePluginIcon,
  type PluginSourceInfo,
  type ProviderVenueCaps,
  type ProviderVenueInfo,
} from '../../shared/sources.ts';
import { normalizeVenueClock } from '../../shared/venue-clock.ts';
import type { Venue } from '../feed/venues.ts';
import type { VenueManifest } from '../../shared/invest/manifest.ts';
import type { MarketIdentity } from '../../shared/invest/identity.ts';
import { projectVenueInfo, type VenueCaps } from '../../shared/invest/projection.ts';

/**
 * wire 上不带 `lake` 切面。
 *
 * 它的 `calendars` 是 host 侧路由用的：按市场整份节假日表，同市场的每个 venue
 * 各带一份，单条可以到几十 KB。浏览器侧没有任何消费者读 `caps.lake`（图表只用
 * `caps.history` 的存在性与 `caps.stream.channels`），实测它占了 `/sources` 体积
 * 的八成。需要 lake 能力的 host 代码直接读 `projectVenueInfo(manifest).caps`。
 * @param caps - manifest 的能力投影。
 * @returns 去掉 `lake` 的副本。
 */
function wireCapsOf(caps: VenueCaps): VenueCaps {
  const wire: Record<string, unknown> = { ...caps };
  delete wire['lake'];
  return wire as VenueCaps;
}

/**
 * `Venue` → 可过 wire 的元数据。
 * @param venue - manifest 投影出的取数 venue。
 * @param manifest - 同一份 manifest（展示名与能力来自它）。
 * @param caps - 已补全 `caps.markets` 的能力投影。
 * @param hasStream - 是否声明了 stream 切面。
 * @returns 只含标量与数组的投影。
 */
function venueInfoOf(
  venue: Venue,
  manifest: VenueManifest,
  caps: ProviderVenueCaps,
  hasStream: boolean,
): ProviderVenueInfo {
  const clock = normalizeVenueClock(venue.clock);
  const markets: MarketIdentity[] = manifest.markets.map((market) => ({
    family: market.family,
    ...(market.contract === undefined ? {} : { contract: { ...market.contract } }),
    ...(market.display === undefined ? {} : { display: { ...market.display } }),
  }));
  const enumerate = venue.symbols !== undefined
    || (venue.symbolsRequest !== undefined && venue.parseSymbols !== undefined);
  return {
    id: venue.id,
    timeframes: [...venue.timeframes],
    maxLimit: venue.maxLimit,
    displayName: { ...manifest.display },
    ...(manifest.marketType === undefined ? {} : { marketType: manifest.marketType }),
    ...(manifest.plugin === undefined ? {} : { plugin: manifest.plugin }),
    ...(markets.length === 0 ? {} : { markets }),
    ...(venue.defaultMarket === undefined ? {} : { defaultMarket: venue.defaultMarket }),
    ...(venue.requiresApiKey === true ? { requiresApiKey: true } : {}),
    ...(clock === undefined ? {} : { clock }),
    ...(manifest.symbolIcon === undefined || manifest.symbolIcon.trim() === ''
      ? {}
      : { symbolIcon: manifest.symbolIcon }),
    /*
     * `symbolInfo` 不能只看目录:长桥没有目录,但 `clockOf` 能回答「这个标的的
     * 时区/时段」,而 Vela 的 session 功能只认 `getSymbolInfo()` 的返回值。
     */
    capabilities: {
      enumerate,
      stream: hasStream,
      symbolInfo: enumerate || clock !== undefined || venue.clockOf !== undefined,
    },
    caps,
  };
}

/**
 * manifest → 可过 wire 的源元数据。
 * @param manifest - 已注册（或待注册）的 manifest。
 * @param venue - 取数 venue；detail-only 源为 undefined。
 * @param hasStream - 是否声明了 stream 切面。
 * @returns 只含标量与数组的投影。
 */
export function sourceInfoOf(
  manifest: VenueManifest,
  venue: Venue | undefined,
  hasStream: boolean,
): PluginSourceInfo {
  const icon = sanitizePluginIcon(manifest.icon);
  // `projectVenueInfo` 的 caps 已是纯数据（stream 不含 connKey），可直接过 wire；
  // 但 `lake` 只服务 host 路由，不上 wire（见 {@link wireCapsOf}）。
  const caps: ProviderVenueCaps | undefined = venue === undefined
    ? undefined
    : wireCapsOf(projectVenueInfo(manifest).caps);
  return {
    id: manifest.id,
    label: { ...manifest.display },
    ...(manifest.description === undefined ? {} : { description: { ...manifest.description } }),
    ...(icon === undefined ? {} : { icon }),
    ...(manifest.links === undefined ? {} : { links: manifest.links.map((link) => ({ ...link })) }),
    ...(manifest.assetClass === undefined ? {} : { assetClass: manifest.assetClass }),
    ...(manifest.marketType === undefined ? {} : { marketType: manifest.marketType }),
    ...(manifest.plugin === undefined ? {} : { plugin: manifest.plugin }),
    ...(manifest.order === undefined ? {} : { order: manifest.order }),
    ...(manifest.dynamicScreen === true ? { dynamicScreen: true } : {}),
    ...(manifest.defaultInstrument === undefined ? {} : { defaultInstrument: { ...manifest.defaultInstrument } }),
    ...(manifest.aliases === undefined ? {} : { aliases: [...manifest.aliases] }),
    ...(venue === undefined || caps === undefined ? {} : { venue: venueInfoOf(venue, manifest, caps, hasStream) }),
  };
}
