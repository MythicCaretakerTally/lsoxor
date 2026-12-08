// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * venue 支持的周期表(Vela 写法),供详情页的周期条按源过滤。
 *
 * venue 投影里有 `timeframes` / `clock` / `caps.stream.channels`，但主图表页
 * 只登记自己那一份：用户从自选直接点进详情时，模块级的 `HOST_VENUES_META` 可能
 * 还是空的。所以这里按需读**一个** venue（`/sources/:id`，请求与 60 秒缓存由
 * `sources-store` 持有）：拿到就按它过滤，拿不到（没有 shell / 请求失败 / 旧宿主）
 * 返回 undefined —— 调用方保留全部档位，这是 fail open，不是把周期条藏起来。
 *
 * 先读已登记的表：图表页已经拉过整份清单时，这条路径一个请求都不发。拿到新行后
 * 注册回 `registerHostVenue`，详情图的 provider 也需要这份元数据（能力/展示名）。
 * 每次调用都按当前语言重登记，切语言后展示名才会跟着变。
 *
 * @module dsh-invest/client/chart/venue-timeframes
 */

import type { ProviderVenueInfo } from '../../shared/sources.ts';
import type { StreamChannel } from '../../shared/invest/stream.ts';
import type { VenueClock } from '../../shared/venue-clock.ts';
import { getShell } from '../shell.ts';
import { hostVenueInfo, hostVenueTimeframes, registerHostVenue } from './host-provider.ts';

/**
 * 取一个 venue 的投影：已登记的直接用，否则按 id 读一条（不是整份清单）。
 *
 * 没有 shell 时不发请求：组件被单独挂载（测试/嵌入）不是「宿主读失败」。
 * @param venue - venue id。
 * @param locale - 登记展示名用的语言。
 * @returns 投影；没有/读不到时 undefined。
 */
async function loadVenue(
  venue: string,
  locale: 'zh' | 'en',
): Promise<ProviderVenueInfo | undefined> {
  const known = hostVenueInfo(venue);
  if (known !== undefined) {
    // 双语展示名就在 known 里；重新登记只换语言，不发请求。
    registerHostVenue(known, locale);
    return known;
  }
  const shell = getShell();
  if (shell === undefined) return undefined;
  const source = await shell.sources.get(venue);
  if (source?.venue === undefined) return undefined;
  registerHostVenue(source.venue, locale);
  return source.venue;
}

/**
 * 取一个 venue 支持的周期。
 * @param venue - provider/venue id(大小写不敏感)。
 * @param locale - 展示名用哪种语言登记(与页面一致)。
 * @returns Vela 写法的周期表;未知时 undefined。
 */
export async function venueTimeframesOf(
  venue: string,
  locale: 'zh' | 'en',
): Promise<readonly string[] | undefined> {
  const known = hostVenueTimeframes(venue);
  if (known !== undefined && known.length > 0) return known;
  const timeframes = (await loadVenue(venue, locale))?.timeframes;
  return timeframes !== undefined && timeframes.length > 0 ? timeframes : undefined;
}

/**
 * 取一个 venue 的完整投影（时钟/通道/周期都在里面）。
 * @param venue - venue id。
 * @param locale - 登记展示名用的语言。
 * @returns 投影；没有/旧宿主/失败时 undefined。
 */
export async function venueInfoOf(
  venue: string,
  locale: 'zh' | 'en',
): Promise<ProviderVenueInfo | undefined> {
  return loadVenue(venue, locale);
}

/**
 * 取一个 venue 的时钟（分时的会话窗口/缓存键用）。
 * @param venue - venue id。
 * @param locale - 登记展示名用的语言。
 * @returns 时钟；没有时 undefined（分时不适用）。
 */
export async function venueClockOf(
  venue: string,
  locale: 'zh' | 'en',
): Promise<VenueClock | undefined> {
  return (await loadVenue(venue, locale))?.clock;
}

/**
 * 取一个 venue 声明了哪些实时通道（分时选 bars/ticker 用）。
 * @param venue - venue id。
 * @param locale - 登记展示名用的语言。
 * @returns 通道表；没有投影时 undefined（旧宿主：调用方按 capabilities 粗判）。
 */
export async function venueStreamChannelsOf(
  venue: string,
  locale: 'zh' | 'en',
): Promise<readonly StreamChannel[] | undefined> {
  return (await loadVenue(venue, locale))?.caps?.stream?.channels;
}
