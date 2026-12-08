// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * provider 一致性套件（`dsh-invest/testing`）。
 *
 * 文档把「一个新 provider 合不合格」从人工审查变成一次 `describeVenue(manifest)`。
 * 这里只做**纯数据**检查：不建连接、不打网络、不造定时器；execution 检查会构造
 * 工厂返回的执行器对象，但构造本身必须是无副作用的。所以它能在任何 provider 的
 * 单元测试里跑，也能在 CI 里对每个 manifest 跑一遍。
 *
 * 用法（provider 测试里）:
 *
 * ```ts
 * for (const check of describeVenue(manifest)) it(check.name, check.run);
 * ```
 *
 * 或一次性断言：`assertVenue(manifest)`。
 *
 * @module dsh-invest/testing
 */

import { DETAIL_SECTIONS, type DetailSection } from './shared/detail.ts';
import { InvestError } from './shared/invest/errors.ts';
import { marketKey, marketOfKey, type MarketKey } from './shared/invest/identity.ts';
import type { ExecutorScope, TradingExecutor } from './host/trading/executors.ts';
import { executorIdOf } from './shared/trading/executor-id.ts';
import type { Facets, MarketDecl, VenueManifest } from './shared/invest/manifest.ts';
import { canonicalTimeframe } from './shared/market/time.ts';
import { validateManifest, type ExistingVenue } from './shared/invest/validation.ts';

export type { ExistingVenue } from './shared/invest/validation.ts';
import { sanitizePluginIcon } from './shared/sources.ts';
import { isAssetClass } from './shared/market/ids.ts';

/** 一条一致性检查。 */
export interface VenueCheck {
  /** 给人看的一句话；测试里直接当用例名。 */
  readonly name: string;
  /** 失败就抛；成功返回 void。 */
  run(): void;
}

/** `describeVenue` 的入参。 */
export interface DescribeVenueOptions {
  /** 已注册的 venue（用于 V1 撞 id 检查）；provider 自测通常不传。 */
  readonly existing?: readonly ExistingVenue[];
}

/** 抛一条带 venue id 的失败。 */
function fail(manifest: VenueManifest, message: string): never {
  throw new Error(`${manifest.id}: ${message}`);
}

/** 断言一个值是非空字符串。 */
function requireText(manifest: VenueManifest, where: string, value: unknown): void {
  if (typeof value !== 'string' || value.trim() === '') fail(manifest, `${where} 必须是非空字符串`);
}

/** 递归确认一个值是 JSON 纯数据（没有函数/undefined/循环）。 */
function plain(value: unknown, path: string, seen: Set<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return;
  if (typeof value === 'function') throw new Error(`${path} 是函数，caps 必须是纯数据`);
  if (typeof value === 'object') {
    if (seen.has(value)) throw new Error(`${path} 有循环引用`);
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach((one, index) => plain(one, `${path}[${index}]`, seen));
      seen.delete(value);
      return;
    }
    for (const [key, one] of Object.entries(value)) plain(one, `${path}.${key}`, seen);
    // 兄弟位置共享同一个常量（例如三个市场引用同一份交易日历）是合法的纯数据；
    // 只有回到**祖先**的引用才是循环，所以出栈后必须撤销标记。
    seen.delete(value);
  }
}

/** 市场键（已声明的 markets，顺序与 `validateManifest` 一致）。 */
function marketKeysOf(manifest: VenueManifest): MarketKey[] {
  return manifest.markets.map((decl) => marketKey(decl.family, decl.contract));
}

/**
 * 一份**独立于 `marketKey()`** 的期望键。
 *
 * 之前这里用 `validateManifest()` 的返回值与 `marketKeysOf()` 比，两边都调
 * `marketKey()` —— 键拼错了也永远相等，等于没有断言。这个函数按文档语法手写，
 * 专门用来抓「`marketKey()` 被改坏」。
 */
function expectedKeyOf(decl: MarketDecl): string {
  const contract = decl.contract;
  if (decl.family === 'perp') {
    if (contract === undefined) throw new Error('perp 缺 contract');
    return `${contract.margin}-${contract.settle.trim().toLowerCase()}`;
  }
  if (decl.family === 'future' || decl.family === 'option') {
    if (contract === undefined || contract.expiry === undefined) throw new Error(`${decl.family} 缺 contract.expiry`);
    const day = new Date(contract.expiry).toISOString().slice(0, 10).replaceAll('-', '');
    if (decl.family === 'future') return `future-${contract.margin}-${contract.settle.trim().toLowerCase()}-${day}`;
    if (contract.strike === undefined || contract.right === undefined) throw new Error('option 缺 strike/right');
    return `option-${contract.margin}-${contract.settle.trim().toLowerCase()}-${day}-${contract.strike}-${contract.right === 'call' ? 'C' : 'P'}`;
  }
  return decl.family;
}

/** 带 caps.markets 的切面。 */
const MARKET_FACETS = ['catalog', 'history', 'snapshot', 'stream', 'quote', 'lake', 'execution'] as const;

/**
 * 生成一个 manifest 的一致性检查。
 *
 * 每条检查独立可跑；它们合起来覆盖 V1–V8 里**纯数据**能判的部分。
 * @param manifest - 待检查的 manifest。
 * @param options - 已注册 venue（撞 id）等。
 * @returns 检查列表，顺序稳定。
 */
export function describeVenue(
  manifest: VenueManifest,
  options: DescribeVenueOptions = {},
): readonly VenueCheck[] {
  const existing = options.existing ?? [];
  const checks: VenueCheck[] = [];

  checks.push({
    name: '注册期校验（V1–V7）',
    run() {
      validateManifest(manifest, existing);
    },
  });

  checks.push({
    name: 'markets 合法（详情源允许为空）、marketKey 可重现且不重复',
    run() {
      if (manifest.markets.length === 0 && manifest.facets.detail === undefined) {
        fail(manifest, 'markets 为空时必须提供 detail 切面');
      }
      const keys = marketKeysOf(manifest);
      const unique = new Set(keys);
      if (unique.size !== keys.length) fail(manifest, `marketKey 重复：${keys.join(' / ')}`);
      const expected = manifest.markets.map(expectedKeyOf);
      if (JSON.stringify(keys) !== JSON.stringify(expected)) {
        fail(manifest, `marketKey 与文档语法不一致：${keys.join(',')} vs ${expected.join(',')}`);
      }
    },
  });

  checks.push({
    name: '每个市场的 display 是双语且非空',
    run() {
      for (const decl of manifest.markets) {
        requireText(manifest, 'markets[].display.zh', decl.display.zh);
        requireText(manifest, 'markets[].display.en', decl.display.en);
      }
    },
  });

  checks.push({
    name: '每个切面的 caps.markets 都属于声明市场',
    run() {
      const keys = new Set(marketKeysOf(manifest));
      for (const facet of MARKET_FACETS) {
        const caps = (manifest.facets as Facets)[facet]?.caps as { readonly markets?: readonly MarketKey[] } | undefined;
        for (const market of caps?.markets ?? []) {
          if (!keys.has(market)) fail(manifest, `${facet}.caps.markets 含未声明市场 '${market}'`);
        }
      }
    },
  });

  checks.push({
    name: 'history 周期能翻成 Vela、pageSize 为正',
    run() {
      const history = manifest.facets.history;
      if (history === undefined) return;
      if (history.caps.timeframes.length === 0) fail(manifest, 'history.caps.timeframes 不能为空');
      for (const timeframe of history.caps.timeframes) {
        if (canonicalTimeframe(timeframe) === undefined) fail(manifest, `history 周期 '${String(timeframe)}' 不是合法周期`);
      }
      if (!Number.isInteger(history.caps.pageSize) || history.caps.pageSize <= 0) {
        fail(manifest, 'history.caps.pageSize 必须是正整数');
      }
    },
  });

  checks.push({
    name: 'stream 每个 channel × market 的 connKey 非空，且声明 unwatch',
    run() {
      const stream = manifest.facets.stream;
      if (stream === undefined) return;
      if (typeof stream.caps.unwatch !== 'boolean') fail(manifest, 'stream.caps.unwatch 必须是布尔值');
      // 只对切面声明覆盖的市场抽样：`caps.markets` 允许是 manifest 市场的子集
      // （多市场 venue 里只有部分市场有推送）。遍历全部市场会误报。
      const covered = new Set(stream.caps.markets ?? marketKeysOf(manifest));
      for (const channel of stream.caps.channels) {
        for (const decl of manifest.markets.filter((one) => covered.has(marketKey(one.family, one.contract)))) {
          const where = `channel='${channel}', market='${marketKey(decl.family, decl.contract)}'`;
          let key: unknown;
          try {
            key = stream.caps.connKey({
              key: 'probe',
              series: {
                venue: manifest.id,
                family: decl.family,
                ...(decl.contract === undefined ? {} : { contract: decl.contract }),
                symbol: 'PROBE',
                timeframe: '1m',
              },
              channel,
            });
          } catch (error) {
            fail(manifest, `stream.caps.connKey(${where}) 抛错：${error instanceof Error ? error.message : String(error)}`);
          }
          requireText(manifest, `stream.caps.connKey(${where})`, key);
        }
      }
    },
  });

  checks.push({
    name: 'assetClass / marketType 显式声明',
    run() {
      if (!isAssetClass(manifest.assetClass)) {
        fail(manifest, `assetClass 必须显式声明（缺省会被当成 crypto），收到 ${JSON.stringify(manifest.assetClass)}`);
      }
      const marketTypes = ['spot', 'perp', 'future', 'option', 'stock', 'fx'] as const;
      if (manifest.marketType === undefined || !(marketTypes as readonly string[]).includes(manifest.marketType)) {
        fail(manifest, `marketType 必须显式声明，收到 ${JSON.stringify(manifest.marketType)}`);
      }
    },
  });

  checks.push({
    name: 'detail 的 sections 与实现一一对应',
    run() {
      const detail = manifest.facets.detail;
      if (detail === undefined) return;
      if (detail.caps.sections.length === 0) fail(manifest, 'detail.caps.sections 不能为空');
      for (const section of detail.caps.sections) {
        if (!(DETAIL_SECTIONS as readonly string[]).includes(section)) {
          fail(manifest, `detail.caps.sections 含未知 section '${String(section)}'`);
        }
      }
      for (const section of DETAIL_SECTIONS) {
        const advertised = detail.caps.sections.includes(section as DetailSection);
        const implemented = typeof detail[section] === 'function';
        if (advertised !== implemented) {
          fail(manifest, `detail '${section}' 声明=${String(advertised)} 实现=${String(implemented)}`);
        }
      }
    },
  });

  checks.push({
    name: 'lake 的市场在 history 里可读，或显式 backfillOnly',
    run() {
      const lake = manifest.facets.lake;
      if (lake === undefined) return;
      if (lake.caps.backfillOnly === true) return;
      const history = manifest.facets.history;
      const readable = new Set<MarketKey>(history === undefined
        ? []
        : (history.caps.markets ?? marketKeysOf(manifest)));
      const exempt = new Set<MarketKey>(lake.caps.backfillOnlyMarkets ?? []);
      for (const market of lake.caps.markets) {
        if (exempt.has(market)) continue;
        if (!readable.has(market)) fail(manifest, `lake 市场 '${market}' 没有 history，也没声明 backfillOnly`);
      }
    },
  });

  checks.push({
    name: 'execution caps 非空，且执行器都有 adapter 声明',
    run() {
      const execution = manifest.facets.execution;
      if (execution === undefined) return;
      if (execution.caps.modes.length === 0) fail(manifest, 'execution.caps.modes 不能为空');
      if (execution.caps.markets.length === 0) fail(manifest, 'execution.caps.markets 不能为空');
      if (execution.caps.methods.length === 0) fail(manifest, 'execution.caps.methods 不能为空');
      if (!Array.isArray(execution.credential)) fail(manifest, 'execution.credential 必须是数组');
      const adapter = execution.adapter;
      // paper-only 切面没有凭据面/探针/账户卡可挂；与 validation.ts 同一条豁免。
      const paperOnly = execution.caps.modes.length > 0
        && execution.caps.modes.every((mode) => mode === 'paper')
        && execution.caps.markets.length > 0
        && execution.caps.markets.every((market) => (execution.modesFor?.(market) ?? execution.caps.modes).every((mode) => mode === 'paper'));
      if (adapter === undefined && !paperOnly) fail(manifest, 'execution 缺少 adapter（执行器必须带凭据/探针面）');
      if (adapter === undefined) return;
      if (!Array.isArray(adapter.executorIds)) fail(manifest, 'adapter.executorIds 必须是数组');
      // 与 validation/投影同一条判据：非 perMarket 的执行器挂在 caps 的第一个市场。
      const suffix = execution.caps.markets[0]!;
      const projected = execution.perMarket === true
        ? execution.caps.markets.flatMap((market) => (execution.modesFor?.(market) ?? execution.caps.modes).map((mode) =>
          execution.executorId?.(mode, market) ?? executorIdOf(mode, manifest.id, market)))
        : (execution.modesFor?.(suffix) ?? execution.caps.modes).map((mode) =>
          execution.executorId?.(mode, suffix) ?? executorIdOf(mode, manifest.id, suffix));
      for (const id of projected) {
        if (!adapter.executorIds.includes(id)) fail(manifest, `executor '${id}' 没有被 adapter 声明`);
      }
    },
  });

  checks.push({
    name: 'execution 执行器带齐身份与账户能力',
    run() {
      const execution = manifest.facets.execution;
      if (execution === undefined) return;
      const suffix = execution.caps.markets[0];
      if (suffix === undefined) return;
      const scope = {
        root: '/tmp/dsh-invest-conformance',
        now: () => 1_700_000_000_000,
        egress: async () => async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }),
        warn: () => { /* conformance 不收集日志 */ },
      } as unknown as ExecutorScope;
      const projected = execution.perMarket === true
        ? execution.caps.markets.flatMap((market) => (execution.modesFor?.(market) ?? execution.caps.modes).map((mode) => ({
          mode, market, id: execution.executorId?.(mode, market) ?? executorIdOf(mode, manifest.id, market),
        })))
        : (execution.modesFor?.(suffix) ?? execution.caps.modes).map((mode) => ({
          mode, market: suffix, id: execution.executorId?.(mode, suffix) ?? executorIdOf(mode, manifest.id, suffix),
        }));
      for (const entry of projected) {
        let executor: TradingExecutor | undefined;
        try {
          executor = execution.perMarket === true
            ? execution.createIn?.(entry.mode, entry.market, scope)
            : execution.create?.(entry.mode, scope);
        } catch (error) {
          fail(manifest, `executor '${entry.id}' 构造失败：${error instanceof Error ? error.message : String(error)}`);
        }
        if (executor === undefined) fail(manifest, `executor '${entry.id}' 没有构造出来`);
        if (executor.id !== entry.id) fail(manifest, `executor '${entry.id}' 返回的 id 是 '${executor.id}'`);
        requireText(manifest, `executor '${entry.id}'.venue`, executor.venue);
        requireText(manifest, `executor '${entry.id}'.mode`, executor.mode);
        if (executor.mode !== entry.mode) fail(manifest, `executor '${entry.id}' 的 mode 是 '${executor.mode}'`);
        if (!executor.modes.includes(entry.mode)) fail(manifest, `executor '${entry.id}' 的 modes 不包含 '${entry.mode}'`);
        if (executor.marketType !== entry.market) fail(manifest, `executor '${entry.id}' 的 marketType 是 '${executor.marketType ?? ''}'`);
        const family = marketOfKey(entry.market)?.family;
        const derivative = family === 'perp' || family === 'future' || family === 'option';
        if (executor.market !== (derivative ? 'perp' : 'spot')) {
          fail(manifest, `executor '${entry.id}' 的 market 是 '${executor.market ?? ''}'，应为 '${derivative ? 'perp' : 'spot'}'`);
        }
        if (executor.accountKind !== 'cash' && executor.accountKind !== 'margin' && executor.accountKind !== 'derivative') {
          fail(manifest, `executor '${entry.id}' 缺 accountKind`);
        }
        if (typeof executor.supportsLeverage !== 'boolean') fail(manifest, `executor '${entry.id}' 缺 supportsLeverage`);
        if (typeof executor.supportsShort !== 'boolean') fail(manifest, `executor '${entry.id}' 缺 supportsShort`);
        if (!derivative) continue;
        if (executor.accountKind !== 'derivative') fail(manifest, `executor '${entry.id}' 是衍生品但 accountKind 不是 derivative`);
        if (executor.supportsLeverage !== true) fail(manifest, `executor '${entry.id}' 是衍生品但不支持杠杆`);
        if (executor.supportsShort !== true) fail(manifest, `executor '${entry.id}' 是衍生品但不支持做空`);
        requireText(manifest, `executor '${entry.id}'.settleCurrency`, executor.settleCurrency);
      }
    },
  });

  checks.push({
    name: '图标经过 sanitize 后不含可执行内容',
    run() {
      const icon = sanitizePluginIcon(manifest.icon);
      if (icon === undefined) return;
      const text = JSON.stringify(icon);
      if (/<script|javascript:|on\w+\s*=/i.test(text)) fail(manifest, 'sanitize 后图标仍含可执行内容');
    },
  });

  checks.push({
    name: 'caps 是可 JSON 序列化的纯数据（stream.connKey 除外）',
    run() {
      for (const facet of MARKET_FACETS) {
        const caps = (manifest.facets as Facets)[facet]?.caps as Record<string, unknown> | undefined;
        if (caps === undefined) continue;
        const copy = facet === 'stream'
          ? Object.fromEntries(Object.entries(caps).filter(([key]) => key !== 'connKey'))
          : caps;
        plain(copy, `${facet}.caps`, new Set());
        const round = JSON.parse(JSON.stringify(copy)) as unknown;
        if (JSON.stringify(round) !== JSON.stringify(copy)) fail(manifest, `${facet}.caps JSON 往返不一致`);
      }
    },
  });

  checks.push({
    name: 'display/description 是双语且非空',
    run() {
      for (const [where, value] of [['display', manifest.display], ['description', manifest.description]] as const) {
        if (value === undefined) continue;
        requireText(manifest, `${where}.zh`, value.zh);
        requireText(manifest, `${where}.en`, value.en);
      }
    },
  });

  return checks;
}

/**
 * 一次跑完全部检查；失败时把**所有**失败列在一句话里。
 * @param manifest - 待检查的 manifest。
 * @param options - 已注册 venue 等。
 * @throws Error 含每条失败的检查名与原因。
 */
export function assertVenue(manifest: VenueManifest, options: DescribeVenueOptions = {}): void {
  const failures: string[] = [];
  for (const check of describeVenue(manifest, options)) {
    try {
      check.run();
    } catch (error) {
      if (error instanceof InvestError) failures.push(`${check.name} [${error.code}] ${error.message}`);
      else failures.push(`${check.name} ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`venue ${manifest.id} 一致性检查失败:\n- ${failures.join('\n- ')}`);
  }
}
