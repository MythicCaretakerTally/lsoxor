// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 核心的 domain 声明与记录键。
 *
 * ## 一个 domain,四张表,`per-record`
 *
 * **一个 domain** 而不是四个:同一个 domain 共享**一条写链**,于是"先记流水、
 * 再更新持仓缓存"这两次写在介质上的顺序是确定的。宿主的 domain 层不提供跨表事务,
 * 全序是它能给的最强保证,而全序正是我们需要的(见 `records.ts` 的文件头:
 * 持仓是派生物,所以真正需要的是"流水先落盘")。
 *
 * **`per-record`** 而不是默认的 `single`:dsh-git 实测过代价 —— 单文档布局下
 * 整个 unit 是一个文件,**每次写入重写全文**(它那份文件 96 KB,其中 64% 是缓存),
 * 而且整文件重写会**掩盖读-改-写**:换到 per-record 之后如果还放在同一个 key 上,
 * 两个写者就会真的互相覆盖。所以:每类数据一张表,每条记录一个文档。
 *
 * **没有 `global`**:偏好归 `Config`(schemastery,唯一会出现在设置页的路径)。
 * 顺带绕开了宿主那条"global 的 schema 必须拒绝 null,否则与'从未写过'的哨兵
 * 无法区分"的陷阱 —— 我们根本没有那个哨兵。
 *
 * ## 版本策略
 *
 * `version: 1` 期间**不许**为了"结构变了"就 bump:宿主对 `single` 布局要求严格相等,
 * 对 `per-record` 只接受 `version ∪ compatibleVersions` 里列的版本,而
 * **不在列表里的记录会被直接丢弃**(不是报错)。所以 bump 版本必须与
 * `compatibleVersions` 或迁移同时落地,否则表现是"用户的数据消失了"。
 *
 * @module dsh-invest/host/storage/domains
 */

import { epochMs } from '../../shared/market/time.ts';
import {
  assertDomainSpec,
  defineInvestDomain,
  recordKey,
  table,
  toRecordKey,
  type InvestTableSpec,
} from './shape.ts';
import {
  fill,
  holdingSnapshot,
  providerConfig,
  watchlistEntry,
  type Fill,
  type HoldingSnapshot,
  type ProviderConfig,
  type WatchlistEntry,
} from './records.ts';
import { instrumentId, type InstrumentId } from '../../shared/market/ids.ts';

/** domain 名。同时是后端 unit 名,所以必须匹配 `^[a-z][a-z0-9_]*$`。 */
export const INVEST_DOMAIN_NAME = 'dsh_invest';

/**
 * 自选与持仓的键:由 `(instrumentId, venue)` 复合而成。
 *
 * 键用 `venue` 而不只是 instrument:同一只股票在两地的行情不同,
 * "600519@SSE"与"0700@HKEX"本来就是两条自选。
 * @param instrument - 标的 id。
 * @param venue - 市场 id。
 * @returns 合法的记录键。
 */
export function watchlistKey(instrument: InstrumentId, venue: string): string {
  return keyOf('watchlist', instrument, venue);
}

/**
 * 持仓快照的键。与自选同形 —— 两者是同一组 `(标的, 市场)` 上的不同事实。
 * @param instrument - 标的 id。
 * @param venue - 市场 id。
 * @returns 合法的记录键。
 */
export function holdingKey(instrument: InstrumentId, venue: string): string {
  return keyOf('holding', instrument, venue);
}

/**
 * 成交流水的键。
 * @param id - 成交 id。
 * @returns 合法的记录键。
 */
export function fillKey(id: string): string {
  return keyOf('fill', id);
}

/**
 * 数据源配置的键。
 * @param id - provider id(可能含 `:`,所以必须编码)。
 * @returns 合法的记录键。
 */
export function providerKey(id: string): string {
  return keyOf('provider', id);
}

/** 记录键的唯一构造入口:先无歧义编码,再过键的字符集校验。 */
function keyOf(...parts: readonly string[]): string {
  return recordKey(toRecordKey(...parts));
}

/** 自选表的 probe。字段全填、值都非默认。 */
const WATCHLIST_PROBE: WatchlistEntry = {
  instrumentId: instrumentId('probe-instrument-1'),
  venue: 'SSE',
  group: 'core',
  order: 7,
  note: 'probe',
  addedAt: epochMs(1_700_000_000_000),
};

/** 流水表的 probe。 */
const FILL_PROBE: Fill = {
  id: 'probe-fill-1',
  instrumentId: instrumentId('probe-instrument-1'),
  venue: 'SSE',
  side: 'buy',
  quantity: 100,
  price: 1_234.56,
  fee: 5.5,
  currency: 'CNY',
  tradedAt: epochMs(1_700_000_000_000),
  note: 'probe',
};

/** 持仓表的 probe。 */
const HOLDING_PROBE: HoldingSnapshot = {
  instrumentId: instrumentId('probe-instrument-1'),
  venue: 'SSE',
  quantity: 100,
  costBasis: 123_456,
  currency: 'CNY',
  asOf: epochMs(1_700_000_000_000),
  derivedFromRevision: 3,
};

/** 数据源表的 probe。三个可选字段**都填上** —— 可选字段被静默丢弃同样要被抓到。 */
const PROVIDER_PROBE: ProviderConfig = {
  id: 'builtin:public-quote',
  kind: 'public-endpoint',
  enabled: true,
  credentialsRef: 'DEEPSEEK_API_KEY',
  filePath: '/tmp/quotes.csv',
  baseUrl: 'https://example.invalid/quotes',
};

/**
 * 核心的 domain。
 *
 * 表名刻意用复数(它们都是集合),而 domain 名用单数命名空间 —— 后者是宿主
 * `UNIT_NAME_RE` 要求的 `[a-z][a-z0-9_]*`,所以 `dsh-invest` 在这里写作 `dsh_invest`。
 */
export const INVEST_DOMAIN = defineInvestDomain({
  name: INVEST_DOMAIN_NAME,
  version: 1,
  layout: 'per-record',
  tables: {
    watchlist: table<'watchlist', WatchlistEntry>(watchlistEntry, WATCHLIST_PROBE),
    fills: table<'fills', Fill>(fill, FILL_PROBE),
    holdings: table<'holdings', HoldingSnapshot>(holdingSnapshot, HOLDING_PROBE),
    providers: table<'providers', ProviderConfig>(providerConfig, PROVIDER_PROBE),
  },
});

// 模块加载期自检:校验器与记录类型不同步时**在碰介质之前**炸,
// 而不是等到某次写入之后的某个读取把字段静默剥掉(见 shape.ts 的 selfCheckDomain)。
assertDomainSpec(INVEST_DOMAIN);

/**
 * 表名 → 记录类型的映射。
 *
 * 它是记录类型的**类型级单一真源**:存储 API 泛型化之后,`store.table('fills')`
 * 能推出 `Fill` 而不是 `unknown`,靠的就是这张表。
 */
export interface TableRecords {
  readonly watchlist: WatchlistEntry;
  readonly fills: Fill;
  readonly holdings: HoldingSnapshot;
  readonly providers: ProviderConfig;
}

/** 表名。 */
export type TableName = keyof TableRecords;

/**
 * 声明与映射必须严丝合缝。两条方向都查:
 * - 声明里有的表,映射里必须有(否则 `table()` 会取到一个没有校验器的表);
 * - 映射里有的表,声明里必须有(否则会在运行期取到不存在的表)。
 *
 * 这是**类型级**断言:不产生任何运行期代码,错了就是编译错误。
 */
type _SpecMatchesRecords = {
  readonly [N in TableName]: InvestTableSpec<N, TableRecords[N]>;
};
type _TablesAreExactlyRecords = [
  Exclude<keyof typeof INVEST_DOMAIN.tables, TableName>,
  Exclude<TableName, keyof typeof INVEST_DOMAIN.tables>,
] extends [never, never] ? true : never;

/** 把声明投影成按表名精确索引的形状(赋值而不是断言,于是它本身是一次编译期检查)。 */
const TABLES: _SpecMatchesRecords = INVEST_DOMAIN.tables;

/**
 * 取一张表的声明。
 * @param name - 表名。
 * @returns 该表的声明(值类型精确到 {@link TableRecords})。
 */
export function tableSpecOf<N extends TableName>(name: N): InvestTableSpec<N, TableRecords[N]> {
  return TABLES[name];
}
