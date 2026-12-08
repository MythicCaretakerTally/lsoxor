// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 注册期校验：整份 manifest 一次说清哪里不对。
 *
 * 这里只做**纯数据**校验，不碰注册表、不建连接。规则与 mvp3 §06.2 对应:
 * id 形状 / 双语 label / markets 非空且键唯一 / 切面键必须被本版本实现 /
 * caps.markets 是声明市场的子集 / history 周期能翻成 Vela / pageSize 为正。
 *
 * 失败一律抛 {@link InvestError}，消息里点名字段，方便注册方直接定位。
 *
 * @module dsh-invest/shared/invest/validation
 */

import { InvestError } from './errors.ts';
import { describeError } from '../errors.ts';
import { marketKey, venueId, type MarketKey } from './identity.ts';
import { isAssetClass } from '../market/ids.ts';
import type { VenueManifest } from './manifest.ts';
import type { StreamChannel, StreamSpec } from './stream.ts';
import { DETAIL_SECTIONS } from '../detail.ts';
import { isSceneId } from './scene.ts';
import { canonicalTimeframe, type Timeframe, type TimeframeInput } from '../market/time.ts';

/** 本版本实现的切面。新增切面时**同时**在这里加名字，否则会被当成未知切面拒绝。 */
const SUPPORTED_FACETS: readonly string[] = ['catalog', 'history', 'snapshot', 'stream', 'detail', 'quote', 'lake', 'execution'];
const STREAM_CHANNELS: readonly StreamChannel[] = [
  'bars', 'ticker', 'orderbook', 'trades', 'markPrice', 'fundingRate', 'liquidations', 'bidsAsks',
  'balance', 'orders', 'positions', 'myTrades',
];

/** 一条已注册的 venue（只供撞 id 判断）。 */
export interface ExistingVenue {
  readonly id: string;
  readonly markets: readonly MarketKey[];
}

/** 校验通过的结果。 */
export interface ValidatedManifest {
  readonly manifest: VenueManifest;
  readonly marketKeys: readonly MarketKey[];
}

/** 抛一个 `invalid-manifest`。 */
function invalid(message: string): never {
  throw new InvestError(message, 'invalid-manifest');
}

/** 抛一个 `capability-conflict`。 */
function conflict(message: string): never {
  throw new InvestError(message, 'capability-conflict');
}

/** 双语且都非空。 */
function checkLabel(manifest: VenueManifest): void {
  const label = manifest.display;
  if (typeof label.zh !== 'string' || typeof label.en !== 'string'
    || label.zh.trim() === '' || label.en.trim() === '') {
    invalid(`venue ${manifest.id} 的 display 必须双语且非空`);
  }
}

/** `plugin` 是可选归属：给了就必须是一个非空包名，空串不算「没给」。 */
function checkPlugin(manifest: VenueManifest): void {
  if (manifest.plugin === undefined) return;
  if (typeof manifest.plugin !== 'string' || manifest.plugin.trim() === '') {
    invalid(`venue ${manifest.id} 的 plugin 必须是非空包名`);
  }
}

/** 切面键必须被本版本实现；未知键拒绝，不静默忽略。 */
function checkFacetNames(manifest: VenueManifest): void {
  for (const name of Object.keys(manifest.facets)) {
    if (!SUPPORTED_FACETS.includes(name)) {
      throw new InvestError(
        `venue ${manifest.id} 声明了本版本不支持的切面 '${name}'（支持：${SUPPORTED_FACETS.join(' / ')}）`,
        'unsupported-feature',
      );
    }
  }
}

/** caps.markets ⊆ 声明的市场。 */
function checkCapsMarkets(
  manifest: VenueManifest,
  facet: string,
  capsMarkets: readonly MarketKey[] | undefined,
  marketKeys: readonly MarketKey[],
): void {
  for (const market of capsMarkets ?? []) {
    if (!marketKeys.includes(market)) {
      conflict(`venue ${manifest.id} 的 ${facet}.caps.markets 含未声明的市场 '${market}'`);
    }
  }
}

/** 场景平面键：小写，`family[:region]`，只允许 `[a-z0-9._-]` 与一个冒号。 */
const PLANE_KEY = /^[a-z0-9][a-z0-9._-]*(?::[a-z0-9][a-z0-9._-]*)?$/;

/**
 * `history.caps.planes` 的键必须是本 venue 声明的市场，值必须是平面键。
 *
 * 键写错不会报错、只会让这个市场悄悄落回缺省平面（与其它区域混在一起），
 * 那正是这张表要防的事。
 */
function checkPlanes(manifest: VenueManifest, marketKeys: readonly MarketKey[]): void {
  const planes = manifest.facets.history?.caps.planes;
  if (planes === undefined) return;
  for (const [market, plane] of Object.entries(planes)) {
    if (!marketKeys.includes(market)) {
      conflict(`venue ${manifest.id} 的 history.caps.planes 含未声明的市场 '${market}'`);
    }
    if (typeof plane !== 'string' || !PLANE_KEY.test(plane)) {
      invalid(`venue ${manifest.id} 的 history.caps.planes['${market}'] 不是合法的平面键：${JSON.stringify(plane)}`);
    }
  }
}

/** 校验一份 manifest。 */
export function validateManifest(
  manifest: VenueManifest,
  existing: readonly ExistingVenue[] = [],
): ValidatedManifest {
  let id: string;
  try {
    id = venueId(manifest.id);
  } catch (error) {
    invalid(error instanceof Error ? error.message : `venue id 不合法：${String(manifest.id)}`);
  }
  /*
   * trim 是**规范化**的一部分：运行时按这个 id 存、旧表按它查重、路由按它取数。
   * 只校验不落库会让 `' sse '` 通过校验却以带空格的 id 提交，于是 `'sse'` 与
   * `' sse '` 在 `ids()`/`list()` 里是两行，而 `/data/sse/*` 找不到它。
   */
  const normalized: VenueManifest = id === manifest.id ? manifest : { ...manifest, id };
  checkLabel(normalized);
  checkPlugin(normalized);
  /*
   * 空 markets 只对「详情源」合法：RSS / 币种资料没有市场轴，硬塞一个假市场等于
   * 把「不知道」写成「知道」。反过来，带市场轴的切面没有市场声明就是自相矛盾。
   */
  const marketFacets = ['catalog', 'history', 'snapshot', 'stream', 'quote', 'lake', 'execution'] as const;
  if (normalized.markets.length === 0) {
    if (normalized.facets.detail === undefined) {
      invalid(`venue ${id} 没有声明任何市场，也没有 detail 切面`);
    }
    for (const name of marketFacets) {
      if (normalized.facets[name] !== undefined) {
        invalid(`venue ${id} 没有声明市场，却声明了带市场轴的 ${name} 切面`);
      }
    }
  }

  let marketKeys: MarketKey[];
  try {
    marketKeys = normalized.markets.map((decl) => marketKey(decl.family, decl.contract));
  } catch (error) {
    invalid(error instanceof Error ? error.message : 'marketKey 生成失败');
  }
  const unique = new Set<string>();
  for (const key of marketKeys) {
    if (unique.has(key)) invalid(`venue ${id} 的 marketKey '${key}' 重复`);
    unique.add(key);
  }

  const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const checkClock = (where: string, value: unknown): void => {
    if (!isPlainObject(value)) invalid(`venue ${id} 的 ${where} 必须是对象`);
    // 快照阶段会直接 `sessions.map(...)`：缺少 sessions / 不是数组在这里放行，
    // 注册时就会变成裸 TypeError，而不是一条点名字段的注册错误。
    if (!Array.isArray(value.sessions)) invalid(`venue ${id} 的 ${where}.sessions 必须是数组`);
    if (value.extended !== undefined && !Array.isArray(value.extended)) {
      invalid(`venue ${id} 的 ${where}.extended 必须是数组`);
    }
    if (value.holidays !== undefined && !Array.isArray(value.holidays)) {
      invalid(`venue ${id} 的 ${where}.holidays 必须是数组`);
    }
  };
  for (const decl of normalized.markets) {
    if (decl.assetClass !== undefined && !isAssetClass(decl.assetClass)) {
      invalid(`venue ${id} 的 markets[].assetClass 不是已知品种类别：${JSON.stringify(decl.assetClass)}`);
    }
    if (decl.clock !== undefined) checkClock('markets[].clock', decl.clock);
    if (decl.clocks !== undefined) {
      if (!isPlainObject(decl.clocks)) invalid(`venue ${id} 的 markets[].clocks 必须是对象`);
      for (const [suffix, value] of Object.entries(decl.clocks)) {
        checkClock(`markets[].clocks['${suffix}']`, value);
      }
    }
    if (decl.tick === undefined) continue;
    // Infinity 也满足 `> 0`，但它过 wire 会变成 `null`；必须是有限正数。
    if (!Number.isFinite(decl.tick.price) || decl.tick.price <= 0
      || !Number.isFinite(decl.tick.amount) || decl.tick.amount <= 0) {
      invalid(`venue ${id} 的 markets[].tick 必须是两个有限正数`);
    }
  }

  if (existing.some((one) => one.id === id)) {
    throw new InvestError(`venue '${id}' 已经注册过了`, 'duplicate-venue');
  }

  if (normalized.defaultMarket !== undefined && !marketKeys.includes(normalized.defaultMarket)) {
    conflict(`venue ${id} 的 defaultMarket '${normalized.defaultMarket}' 未声明`);
  }

  checkFacetNames(normalized);
  if (Object.keys(normalized.facets).length === 0) {
    invalid(`venue ${id} 至少要实现一个切面（catalog / history / snapshot / stream / detail / quote / lake / execution）`);
  }
  checkCapsMarkets(normalized, 'catalog', normalized.facets.catalog?.caps.markets, marketKeys);
  checkCapsMarkets(normalized, 'snapshot', normalized.facets.snapshot?.caps.markets, marketKeys);
  checkCapsMarkets(normalized, 'quote', normalized.facets.quote?.caps.markets, marketKeys);
  const history = normalized.facets.history;
  if (history !== undefined) {
    checkCapsMarkets(normalized, 'history', history.caps.markets, marketKeys);
    checkPlanes(normalized, marketKeys);
    if (history.caps.timeframes.length === 0) {
      conflict(`venue ${id} 的 history.caps.timeframes 不能为空`);
    }
    for (const timeframe of history.caps.timeframes) {
      if (canonicalTimeframe(timeframe) === undefined) {
        conflict(`venue ${id} 的 history 周期 '${String(timeframe)}' 不是合法周期（例如 1h 或 60）`);
      }
    }
    if (!Number.isInteger(history.caps.pageSize) || history.caps.pageSize <= 0) {
      invalid(`venue ${id} 的 history.caps.pageSize 必须是正整数`);
    }
    if (history.caps.adjust.length === 0) {
      conflict(`venue ${id} 的 history.caps.adjust 不能为空`);
    }
  }
  const detail = normalized.facets.detail;
  if (detail !== undefined) {
    if (!Array.isArray(detail.caps.sections) || detail.caps.sections.length === 0) {
      invalid(`venue ${id} 的 detail.caps.sections 不能为空`);
    }
    if (typeof detail.accepts !== 'function') invalid(`venue ${id} 的 detail 缺少 accepts()`);
    if (detail.planeOf !== undefined && typeof detail.planeOf !== 'function') {
      invalid(`venue ${id} 的 detail.planeOf 必须是函数`);
    }
    // 平面直接拼进场景 id；形状不对会让 pin/exclude 路由把合法请求判成 400。
    const planes = detail.caps.planes;
    if (planes !== undefined) {
      if (!Array.isArray(planes) || planes.length === 0) {
        invalid(`venue ${id} 的 detail.caps.planes 不能为空`);
      }
      for (const plane of planes) {
        if (!isSceneId(plane)) {
          invalid(`venue ${id} 的 detail.caps.planes 含非法平面 '${String(plane)}'`);
        }
      }
    }
    // caps.sections 是闭集：只认 DETAIL_SECTIONS。多写一个拼错的 section 不会被
    // 下面的双向检查抓到（它只遍历已知 section），于是注册成功、面板永远读不到它。
    for (const section of detail.caps.sections) {
      if (!(DETAIL_SECTIONS as readonly string[]).includes(section)) {
        invalid(`venue ${id} 的 detail.caps.sections 含未知 section '${String(section)}'`);
      }
    }
    for (const section of DETAIL_SECTIONS) {
      const advertised = detail.caps.sections.includes(section);
      const implemented = typeof detail[section] === 'function';
      if (advertised && !implemented) {
        conflict(`venue ${id} 的 detail 声明了 '${section}' 却没有实现`);
      }
      if (implemented && !advertised) {
        conflict(`venue ${id} 的 detail 实现了 '${section}' 却没有在 caps.sections 里声明`);
      }
    }
  }
  const quote = normalized.facets.quote;
  if (quote !== undefined) {
    if (typeof quote.quote !== 'function') invalid(`venue ${id} 的 quote 缺少 quote()`);
    if (quote.caps.batch !== undefined
      && (!Number.isSafeInteger(quote.caps.batch) || quote.caps.batch <= 0)) {
      invalid(`venue ${id} 的 quote.caps.batch 必须是正整数`);
    }
  }
  const lake = normalized.facets.lake;
  if (lake !== undefined) {
    checkCapsMarkets(normalized, 'lake', lake.caps.markets, marketKeys);
    if (lake.caps.kinds.length === 0) conflict(`venue ${id} 的 lake.caps.kinds 不能为空`);
    if (!Number.isFinite(lake.caps.weightPerMinute) || lake.caps.weightPerMinute <= 0) {
      invalid(`venue ${id} 的 lake.caps.weightPerMinute 必须是正数`);
    }
    if (lake.caps.calendars === undefined) {
      invalid(`venue ${id} 的 lake.caps.calendars 必须给每个湖市场一份交易日历`);
    } else {
      for (const market of Object.keys(lake.caps.calendars)) {
        if (!lake.caps.markets.includes(market)) {
          conflict(`venue ${id} 的 lake.caps.calendars 含未声明的市场 '${market}'`);
        }
      }
      for (const market of lake.caps.markets) {
        if (lake.caps.calendars[market] === undefined) {
          conflict(`venue ${id} 的 lake.caps.calendars 缺少市场 '${market}' 的交易日历`);
        }
      }
    }
    /*
     * V7：能回填的市场必须也能读，否则湖里的数据没有出口。只采集不读的源
     * （Binance COIN-M 这种）用 `backfillOnly` 显式豁免，而不是让检查静默放过。
     */
    if (lake.caps.backfillOnly !== true) {
      const readable = new Set<MarketKey>(history === undefined ? [] : (history.caps.markets ?? marketKeys));
      const exempt = new Set<MarketKey>(lake.caps.backfillOnlyMarkets ?? []);
      for (const market of lake.caps.markets) {
        if (exempt.has(market)) continue;
        if (!readable.has(market)) {
          conflict(`venue ${id} 的 lake.caps.markets 含不可读的市场 '${market}'（没有 history；只回填请设 backfillOnly）`);
        }
      }
    }
    if (typeof lake.create !== 'function') invalid(`venue ${id} 的 lake 缺少 create()`);
    /*
     * 湖的唯一读写身份（`map`）与多市场身份（`maps`）是二选一的两种声明；
     * 同现时投影只认一个，另一份就成了「声明了但永远不生效」的死配置。
     */
    if (lake.map !== undefined && lake.maps !== undefined) {
      conflict(`venue ${id} 的 lake 不能同时声明 map 与 maps`);
    }
    const checkLakeMap = (where: string, map: { readonly venue?: unknown; readonly marketType?: unknown; readonly ticker?: unknown }): void => {
      if (typeof map.venue !== 'string' || map.venue.trim() === '') {
        invalid(`venue ${id} 的 ${where}.venue 必须是非空字符串`);
      }
      if (typeof map.marketType !== 'string' || map.marketType.trim() === '') {
        invalid(`venue ${id} 的 ${where}.marketType 必须是非空字符串`);
      }
      if (map.ticker !== undefined && typeof map.ticker !== 'function') {
        invalid(`venue ${id} 的 ${where}.ticker 必须是函数`);
      }
    };
    const isMapObject = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value);
    if (lake.map !== undefined) {
      if (!isMapObject(lake.map)) invalid(`venue ${id} 的 lake.map 必须是对象`);
      checkLakeMap('lake.map', lake.map);
    }
    if (lake.maps !== undefined) {
      if (!isMapObject(lake.maps)) invalid(`venue ${id} 的 lake.maps 必须是对象`);
      if (Object.keys(lake.maps).length === 0) conflict(`venue ${id} 的 lake.maps 不能为空对象`);
      for (const [market, map] of Object.entries(lake.maps)) {
        if (!marketKeys.includes(market)) {
          conflict(`venue ${id} 的 lake.maps 含未声明的市场 '${market}'`);
        }
        if (!isMapObject(map)) invalid(`venue ${id} 的 lake.maps['${market}'] 必须是对象`);
        checkLakeMap(`lake.maps['${market}']`, map);
      }
    }
  }
  const execution = normalized.facets.execution;
  if (execution !== undefined) {
    checkCapsMarkets(normalized, 'execution', execution.caps.markets, marketKeys);
    if (execution.caps.markets.length === 0) conflict(`venue ${id} 的 execution.caps.markets 不能为空`);
    /*
     * 执行器必须挂在 adapter 上：没有 adapter 就没有凭据面、探针与账户卡，
     * 投影出的执行器是「能建但没地方连」的空壳。拒绝注册，而不是让它在运行时
     * 静默失效。
     */
    /*
     * paper-only 切面没有凭据面/探针/账户卡可挂，adapter 只会造出一个假的交易所连接；
     * 只要投影出的执行器全是 paper，就允许不带 adapter。live/testnet 仍必须带。
     */
    const paperOnly = execution.caps.modes.length > 0
      && execution.caps.modes.every((mode) => mode === 'paper')
      && execution.caps.markets.length > 0
      && execution.caps.markets.every((market) => (execution.modesFor?.(market) ?? execution.caps.modes).every((mode) => mode === 'paper'));
    if (execution.adapter === undefined && !paperOnly) {
      invalid(`venue ${id} 的 execution 缺少 adapter（执行器必须带凭据/探针面）`);
    }
    /*
     * 非 perMarket 的投影只取 `execution.caps.markets[0]`（见 `host/invest/execution.ts`）。
     * 覆盖多个市场却不按市场拆分，等于把其余市场静默漏掉 —— 注册期就拒绝。
     */
    if (execution.caps.markets.length > 1 && execution.perMarket !== true) {
      conflict(`venue ${id} 的 execution 覆盖 ${execution.caps.markets.length} 个市场，必须声明 perMarket: true`);
    }
    if (execution.caps.modes.length === 0) conflict(`venue ${id} 的 execution.caps.modes 不能为空`);
    if (execution.caps.methods.length === 0) conflict(`venue ${id} 的 execution.caps.methods 不能为空`);
    if (!Array.isArray(execution.credential)) invalid(`venue ${id} 的 execution.credential 必须是数组`);
    if (execution.perMarket === true) {
      if (typeof execution.createIn !== 'function') invalid(`venue ${id} 的 execution.perMarket 需要 createIn()`);
    } else if (typeof execution.create !== 'function') invalid(`venue ${id} 的 execution 缺少 create()`);
    if (execution.executorId !== undefined && typeof execution.executorId !== 'function') {
      invalid(`venue ${id} 的 execution.executorId 必须是函数`);
    }
    /*
     * V6（闭集）：manifest 会创建的执行器必须都在 adapter 的 executorIds 里。
     * 反方向不检查 —— 一个 adapter 可以被多个 manifest 共用（Binance 的
     * spot/linear-usdt/inverse-btc 用同一个），它多声明的 id 属于别的 manifest。
     */
    const adapter = execution.adapter;
    if (adapter !== undefined && Array.isArray(adapter.executorIds)) {
      // 与 `projectExecution` 同一条判据：非 perMarket 的执行器挂在 caps 的第一个市场。
      const suffix = execution.caps.markets[0]!;
      const projected = execution.perMarket === true
        ? execution.caps.markets.flatMap((market) => (execution.modesFor?.(market) ?? execution.caps.modes).map((mode) =>
          execution.executorId?.(mode, market) ?? `${mode}:${id}:${market}`))
        : (execution.modesFor?.(suffix) ?? execution.caps.modes).map((mode) => execution.executorId?.(mode, suffix) ?? `${mode}:${id}:${suffix}`);
      for (const executorId of projected) {
        if (!adapter.executorIds.includes(executorId)) {
          conflict(`venue ${id} 的 execution 会创建 '${executorId}'，但 adapter 的 executorIds 没有声明它`);
        }
      }
    }
  }
  const stream = normalized.facets.stream;
  if (stream !== undefined) {
    checkCapsMarkets(normalized, 'stream', stream.caps.markets, marketKeys);
    if (stream.caps.channels.length === 0) {
      conflict(`venue ${id} 的 stream.caps.channels 不能为空`);
    }
    if (typeof stream.caps.unwatch !== 'boolean') {
      invalid(`venue ${id} 的 stream.caps.unwatch 必须是布尔值`);
    }
    for (const timeframe of stream.caps.timeframes ?? []) {
      if (canonicalTimeframe(timeframe) === undefined) {
        conflict(`venue ${id} 的 stream 周期 '${String(timeframe)}' 不是合法周期（例如 1h 或 60）`);
      }
    }
    // V5：对 caps 覆盖的**每个**通道 × 每个市场抽样，contract 家族必须带上条款。
    // 只遍历 caps 自己覆盖的市场：stream 只推 spot 的多市场 venue 是合法的，
    // 拿 manifest 的全部市场去抽样会把它误判成「认领了不支持的合约市场」。
    const streamMarkets = new Set(stream.caps.markets ?? marketKeys);
    for (const channel of stream.caps.channels) {
      if (!STREAM_CHANNELS.includes(channel)) {
        invalid(`venue ${id} 的 stream 通道 '${String(channel)}' 不认识`);
      }
      for (const market of normalized.markets.filter((one) =>
        streamMarkets.has(marketKey(one.family, one.contract)))) {
        const sample: StreamSpec = {
          key: 'probe',
          series: {
            venue: id,
            family: market.family,
            ...(market.contract === undefined ? {} : { contract: market.contract }),
            symbol: 'PROBE',
            timeframe: '1m',
          },
          channel,
        };
        const where = `channel '${channel}', market '${marketKey(market.family, market.contract)}'`;
        let key: unknown;
        try {
          key = stream.caps.connKey(sample);
        } catch (error) {
          // provider 的 connKey 是注册期纯函数；它抛错时裸 TypeError 会逃出校验层，
          // 注册方只看到一句无上下文的堆栈。折成 conflict 并点名 venue/channel/market。
          conflict(`venue ${id} 的 stream.caps.connKey(${where}) 抛错：${describeError(error)}`);
        }
        if (typeof key !== 'string' || key.trim() === '') {
          conflict(`venue ${id} 的 stream.caps.connKey(${where}) 返回空`);
        }
      }
    }
  }
  /*
   * 契约接受 N+单位（`1h`）与 Vela 写法（`60` / `D`）；注册后统一存成规范
   * N+单位，后续比较不必各自再认一遍两套写法。
   */
  const normalizeTimeframes = (list: readonly TimeframeInput[]): readonly Timeframe[] =>
    list.map((timeframe) => canonicalTimeframe(timeframe)!);
  const historyFacet = normalized.facets.history;
  const streamFacet = normalized.facets.stream;
  const normalizedHistory = historyFacet === undefined
    ? undefined
    : {
      ...historyFacet,
      caps: { ...historyFacet.caps, timeframes: normalizeTimeframes(historyFacet.caps.timeframes) },
    };
  const normalizedStream = streamFacet === undefined
    ? undefined
    : {
      ...streamFacet,
      caps: {
        ...streamFacet.caps,
        ...(streamFacet.caps.timeframes === undefined
          ? {}
          : { timeframes: normalizeTimeframes(streamFacet.caps.timeframes) }),
      },
    };
  const withNormalizedTimeframes = normalizedHistory === undefined && normalizedStream === undefined
    ? normalized
    : {
      ...normalized,
      facets: {
        ...normalized.facets,
        ...(normalizedHistory === undefined ? {} : { history: normalizedHistory }),
        ...(normalizedStream === undefined ? {} : { stream: normalizedStream }),
      },
    };
  return { manifest: withNormalizedTimeframes, marketKeys };
}
