// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把运行时发现到的 ccxt 交易所折成「长尾源」。
 *
 * curated 源(`descriptor.ts` 的 `SOURCES`)是手写的:各自有周期表、单页上限、
 * ticker 映射或 WS 推送,这些是交易所协议知识,只能一个交易所写一次。其余 100+ 个
 * 交易所没有这类差异,同一条规则就够用 —— 所以它们不抄进 `SOURCES`,而由发现结果在
 * 这里折成源。不然 `SOURCES` 会膨胀成一百多条几乎相同的记录,每加一个交易所都要改
 * 代码。
 *
 * 本模块不 import 核心,也不碰宿主:它只是注册面之前的纯数据变换。
 *
 * @module dsh-invest-provider-ccxt/shared/catalog
 */

import { exchangeIdOfVenue, SOURCES, venueIdOfExchange } from './descriptor.ts';

/** 一条长尾源(注册面只用到这几个字段)。 */
export interface CatalogSource {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly order: number;
  /** 长尾源不知道具体市场身份,用 'any'(venue 侧会按 ccxt 市场表过滤)。 */
  readonly market: string;
  /**
   * 该交易所支持的 Vela 周期;缺省表示「不知道,用 venue 的全集」。
   *
   * 发现器从 ccxt `timeframes` 读到的原始 key 在这里折成 Vela 写法。空数组是
   * **有意的**:ccxt `has.fetchOHLCV === false` 的交易所仍然注册(清单要全),
   * 但任何周期都会被 HostFeed 判成 not-covered,而不是发出一个必然失败的请求。
   */
  readonly timeframes?: readonly string[];
}

/** ccxt timeframe key → Vela 规范写法(只收两边都认的档位)。 */
const VELA_TIMEFRAMES: Record<string, string> = {
  '1m': '1',
  '3m': '3',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '2h': '120',
  '4h': '240',
  '6h': '360',
  '8h': '480',
  '12h': '720',
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
  '3M': '3M',
};

/**
 * 把发现器给的 ccxt `timeframes` 折成 Vela 周期。
 * @param value - ccxt 的 key 数组(不保证形状)。
 * @returns 去重后的 Vela 周期;一个都认不出时 undefined(交给 venue 的全集)。
 */
export function ccxtVelaTimeframes(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const mapped: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string') continue;
    const vela = VELA_TIMEFRAMES[raw.trim()];
    if (vela !== undefined && !mapped.includes(vela)) mapped.push(vela);
  }
  return mapped.length === 0 ? undefined : mapped;
}

/** 发现器给的一条输入:可以只是 id,也可以带能力。 */
interface CatalogInput {
  readonly id?: unknown;
  readonly timeframes?: unknown;
  readonly hasFetchOHLCV?: unknown;
}

/**
 * curated 的五个 id。
 *
 * 从 `SOURCES` 派生而不是手抄第二份:两份列表一旦漂移,curated 的交易所在长尾里又
 * 出现一次,注册就会撞同 id。
 */
export const CURATED_IDS: readonly string[] = SOURCES.map((source) => source.id);

/**
 * 原生 Binance 插件已经覆盖的 venue id。
 *
 * ccxt 的交易所清单里同时有 `binance` / `binanceusdm` / `binancecoinm`;不跳过它们,
 * 「谁先注册谁赢」会取决于插件顺序 —— 原生插件先到,ccxt 那一条撞 id 报错;ccxt 先到,
 * 原生 Binance 整份 manifest 被拒。这两条路由的数据面/执行面并不等价，不能随机让位。
 * `binanceus` 是另一家交易所，不在原生插件覆盖范围，保留。
 */
export const NATIVE_VENUE_IDS: readonly string[] = ['binance', 'binanceusdm', 'binancecoinm'];

/**
 * curated 已经占用的**上游交易所 id**(把 venue 命名空间剥掉)。
 *
 * 长尾发现拿到的是 ccxt 的交易所 id,而 curated 的 venue 是 `ccxt.<id>`;两边比较
 * 必须落在同一个轴上,否则 `ccxt.polymarket` 与发现里的 `polymarket` 对不上,
 * 长尾会再注册一份。
 */
const CLAIMED = new Set(
  SOURCES
    .map((source) => exchangeIdOfVenue(source.id))
    .filter((exchangeId): exchangeId is string => exchangeId !== undefined),
);

/** 模块加载时建一次:调用期不再建集合,`catalogSources` 因此没有可变状态。 */
const NATIVE = new Set(NATIVE_VENUE_IDS);

/**
 * 把发现到的 ccxt id 折成长尾源。
 *
 * 输入按「发现器可能给任何东西」对待:ccxt 是本包动态加载的运行时依赖,发现那一步
 * 拿到的可能是任意形状。这里把不可用折成空结果,让调用方不必在注册前再判一遍,
 * 也不会因为一个坏元素丢掉整份列表。
 *
 * @param ids - 发现到的交易所 id(不保证是数组,元素不保证是字符串)。
 * @returns 归一、去重、去掉 curated 后的长尾源,顺序即首次出现的顺序。
 *
 * **只排除原生插件已覆盖的 id**:除 curated(含它们的 `exchangeId`)与 {@link NATIVE_VENUE_IDS} 外，其余
 * 交易所全部进入注册尝试。`binance` 这类与原生接入撞 venue id 的条目若留在这里，
 * 「谁先注册谁赢」会随插件顺序变化；所以在这里就确定性跳过。
 */
export function catalogSources(ids: readonly unknown[]): CatalogSource[] {
  // 声明面是数组,而运行时未必:守卫留在这里,而不是让每个调用点自己判。
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const sources: CatalogSource[] = [];
  for (const raw of ids) {
    // 发现器可以只给 id(旧路径/测试),也可以给带能力的对象(生产路径)。
    const info = typeof raw === 'object' && raw !== null ? raw as CatalogInput : undefined;
    const rawId = typeof raw === 'string' ? raw : info?.id;
    if (typeof rawId !== 'string') continue;
    // 发现结果来自运行时而不是这里的字面量,大小写与首尾空白都不受控;venue id
    // 必须小写,否则同一场所会以两种写法各注册一次。
    const id = rawId.trim().toLowerCase();
    if (id === '') continue;
    if (seen.has(id)) continue;
    seen.add(id);
    if (CLAIMED.has(id) || NATIVE.has(id)) continue;
    // `has.fetchOHLCV === false`:注册但把周期表设成空 —— 清单要全,取数要可读地拒绝。
    const timeframes = info === undefined
      ? undefined
      : info.hasFetchOHLCV === false
        ? ([] as const)
        : ccxtVelaTimeframes(info.timeframes);
    // 100 起排:curated 的名次(1–22 之间)不因发现了多少交易所而变,长尾始终在末尾。
    // 公共身份是命名空间里的 venue id;上游 id 只留在 label/description 里给人看。
    // 反解析再解析是幂等的:发现器给 venue id 时不会拼出 `ccxtccxt…`。
    const venueId = venueIdOfExchange(exchangeIdOfVenue(id) ?? id);
    sources.push({
      id: venueId,
      label: id,
      description: `${id} public data (ccxt)`,
      order: 100 + sources.length,
      market: 'any',
      ...(timeframes === undefined ? {} : { timeframes }),
    });
  }
  return sources;
}
