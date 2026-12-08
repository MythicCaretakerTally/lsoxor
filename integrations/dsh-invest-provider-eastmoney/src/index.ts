// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把东方财富的场内 ETF 行情注册进核心的微内核。
 *
 * 三个面，全部**动态注入**（缺一个只少一项能力，不让插件 pending）：
 *  · `ctx.invest.provideVenues` —— 公开 K 线 venue（图表 / 自选 / 标的目录）与它的
 *    详情切面（A 股个股新闻/F10、场内 ETF 基金资料/盘口）；
 *  · `ctx.invest.provideDatasets` —— 发现页卡片要的六张横截面榜单（财经日历数据来源华尔街见闻）；
 *  · `ctx.investHomeCards.register` —— 这七张卡的宿主元数据（名字/跨度/目标）。
 *
 * 本模块**不** value-import 核心，也不被核心 import —— 两侧只共享类型契约。
 * 核心不认识东财；缺了这个包，图表里就没有 `EASTMONEY`、发现页那七张卡就停在占位。
 *
 * @module dsh-invest-provider-eastmoney
 */

import type { DatasetProvider, InvestAction, SceneBinding, VenueManifest } from 'dsh-invest';
import type { HomeCardRegistration } from 'dsh-invest-home';
import { researchPdfAction } from './host/actions.ts';
import {
  eastmoneyCardRegistrations,
  eastmoneyDatasetProviders,
} from './host/datasets.ts';
import { popularityItemsOf } from './host/rankings.ts';
import { toHolderCountScene, toLimitUpReviewScene } from './host/scene-adapt.ts';
import { eastmoneyManifests } from './shared/manifest.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-eastmoney';

/** 注入回调拿到的窄面：cordis 的 `ctx.inject(deps, cb)` 只给 `get`。 */
interface InjectedCtx {
  get(name: string): unknown;
}

/** 宿主半的 ctx 最小切面（三个服务接缝都可缺席）。 */
export interface HostCtx {
  /** Cordis 插件运行时；卡片 id 前缀来自这里。 */
  readonly fiber?: { readonly name?: string };
  effect(fn: () => (() => void) | void, label?: string): unknown;
  /** 动态注入：依赖到位才执行回调，依赖缺席不会让插件 pending。 */
  inject?(
    deps: readonly string[],
    fn: (injected: InjectedCtx) => (() => void) | void,
  ): { dispose?: () => void } | void;
  /** cordis 内建日志服务；缺席时静默（本包不写 console）。 */
  logger?: unknown;
}

/** 诊断出口（只用到 warn）。 */
interface LoggerLike {
  warn?(message: string): void;
}

/** `ctx.invest` 的最小面；两个 provide 都只要函数。 */
interface InvestLike {
  provideVenues(batch: readonly VenueManifest[]): (() => void) | void;
  provideDatasets(batch: readonly DatasetProvider[]): (() => void) | void;
  readonly provideSceneBinding?: (binding: SceneBinding) => (() => void) | void;
  /** 出站字节面（研报 PDF）；老核心没有它时动作报 `not-implemented`。 */
  readonly fetchBytes?: (
    url: string,
    init?: { readonly headers?: Readonly<Record<string, string>> },
  ) => Promise<{ readonly status: number; readonly bytes?: Uint8Array }>;
}

/** `ctx.investActions` 的最小面。 */
interface InvestActionsLike {
  register(action: InvestAction): () => void;
  describe?(id: string, text: string): () => void;
}

/** `ctx.investHomeCards` 的最小面。 */
interface HomeCardsLike {
  register(ctx: { readonly fiber?: { readonly name?: string } } | undefined, card: HomeCardRegistration): () => void;
}

/** 异常 → 一句可读文本（不 value-import 核心的 describeError）。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `investActions` 的形状再证（只认 register）。 */
function actionsOf(value: unknown): InvestActionsLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const face = value as Record<string, unknown>;
  return typeof face['register'] === 'function' ? value as InvestActionsLike : undefined;
}

/**
 * 探测宿主 logger 的形状（结构探测，不假定它是函数还是对象）。
 *
 * 没有 logger 时返回空的 warn：本包不写 `console`，日志是诊断而非行为。
 * @param ctx - 宿主 context。
 * @returns 只带 warn 的日志面。
 */
function loggerOf(ctx: HostCtx): LoggerLike {
  const source = ctx.logger;
  if (typeof source === 'function') {
    try {
      const named = (source as (namespace?: string) => unknown)(name);
      if (typeof named === 'object' && named !== null) return named as LoggerLike;
    } catch {
      // 老宿主的 logger 形状不同：按「没有日志」处理，不改注册行为。
    }
  }
  if (typeof source === 'object' && source !== null) return source as LoggerLike;
  return { warn: () => {} };
}

/** 收窄 `ctx.invest`；两个 provide 缺一个就当没有这个服务。 */
function investOf(value: unknown): InvestLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as { provideVenues?: unknown; provideDatasets?: unknown };
  if (typeof record.provideVenues !== 'function' || typeof record.provideDatasets !== 'function') {
    return undefined;
  }
  return value as InvestLike;
}

/** 收窄 `ctx.investHomeCards`。 */
function homeCardsOf(value: unknown): HomeCardsLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as { register?: unknown };
  return typeof record.register === 'function' ? value as HomeCardsLike : undefined;
}

/**
 * 在 `ctx.effect` 里注册；effect 在回调之后抛错时显式撤销，避免注册活过插件生命周期。
 * @param ctx - 宿主 context（只需要 effect）。
 * @param log - 诊断出口。
 * @param label - effect 的诊断名。
 * @param register - 实际注册；返回值就是它的 disposer。
 */
function registerEffect(
  ctx: HostCtx,
  log: LoggerLike,
  label: string,
  register: () => (() => void) | undefined,
): void {
  let dispose: (() => void) | undefined;
  try {
    ctx.effect(() => {
      dispose = register();
      return dispose;
    }, label);
  } catch (error) {
    if (typeof dispose === 'function') dispose();
    log.warn?.(`${label} 注册失败：${describeError(error)}`);
  }
}

/**
 * 逐项注册；一项失败不影响其余项，返回撤销全部成功项的 disposer。
 *
 * 卡片的同 id 去重由 home 注册表做，重复注册会抛错（重挂/HMR 会撞 id）；所以这里
 * 逐项注册、单项失败不影响其余，而不是把整批当一次事务。
 * @param items - 待注册项。
 * @param register - 单项注册；返回值是 disposer。
 * @param log - 诊断出口。
 * @param what - 诊断用的动作名。
 * @returns 撤销函数。
 */
function registerEach<T>(
  items: readonly T[],
  register: (item: T) => (() => void) | undefined,
  log: LoggerLike,
  what: string,
): () => void {
  const disposers: Array<() => void> = [];
  for (const item of items) {
    try {
      const dispose = register(item);
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch (error) {
      log.warn?.(`${what} 有一项注册失败：${describeError(error)}`);
    }
  }
  return () => {
    // 倒序撤销，但不原地 reverse：同一个清理函数可能被 effect 与注入 fiber 各调一次。
    for (const dispose of [...disposers].reverse()) {
      try {
        dispose();
      } catch {
        // 已撤销（重挂/宿主先行清理）；清理链不能因此中断。
      }
    }
  };
}

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: HostCtx): void {
  const log = loggerOf(ctx);
  if (typeof ctx.inject !== 'function') {
    log.warn?.('ctx.inject 不可用：venue / dataset / 卡片都未注册（首页显示占位）。');
    return;
  }

  /*
   * 动作的依赖来自两条注入：`fetchBytes` 在 `invest` 上、注册表在 `investActions` 上。
   * 先到一个、后到一个都不影响：动作在 run 时才读 `seams`，缺面时给 `not-implemented`。
   */
  const seams: { fetchBytes?: NonNullable<InvestLike['fetchBytes']> } = {};

  try {
    ctx.inject(['invest'], (injected) => {
      const invest = investOf(injected.get('invest'));
      if (invest === undefined) {
        log.warn?.('invest 未就绪：venue 与 dataset 未注册（首页六张数据卡会显示缺少数据源；数据中心入口仍是静态的）。');
        return;
      }
      registerEffect(ctx, log, 'eastmoney:venues', () => {
        const dispose = invest.provideVenues(
          eastmoneyManifests().map((manifest) => ({ ...manifest, plugin: name })),
        );
        return typeof dispose === 'function' ? dispose : () => {};
      });
      // dataset 与 venue 是两套身份（没有 symbol/周期轴），所以分两次注册；
      // 各自随 provider fiber 撤销，缺一个不影响另一个。
      registerEffect(ctx, log, 'eastmoney:datasets', () => {
        const dispose = invest.provideDatasets(
          eastmoneyDatasetProviders().map((provider) => ({ ...provider, plugin: name })),
        );
        return typeof dispose === 'function' ? dispose : () => {};
      });
      if (typeof invest.fetchBytes === 'function') {
        const fetchBytes = invest.fetchBytes.bind(invest);
        seams.fetchBytes = (url, init) => fetchBytes(url, init);
      }
      // 自荐行情页的涨跌家数场景；旧核心没有这个面时只少一个候选。
      if (typeof invest.provideSceneBinding === 'function') {
        registerEffect(ctx, log, 'eastmoney:scene', () => {
          const breadthDispose = invest.provideSceneBinding!({
            scene: 'market:breadth',
            sceneVersion: 1,
            source: 'eastmoney:breadth',
            plugin: name,
          });
          const indexDispose = invest.provideSceneBinding!({
            scene: 'market:a-share-indices',
            sceneVersion: 1,
            source: 'eastmoney:index-quotes',
            plugin: name,
          });
          const convertibleDispose = invest.provideSceneBinding!({
            scene: 'market:convertible-ranking',
            sceneVersion: 1,
            source: 'eastmoney:convertible-quotes',
            plugin: name,
          });
          const worldDispose = invest.provideSceneBinding!({
            scene: 'market:world-indices',
            sceneVersion: 1,
            source: 'eastmoney:world-indices',
            plugin: name,
          });
          const etfDispose = invest.provideSceneBinding!({
            scene: 'market:etf-ranking',
            sceneVersion: 1,
            source: 'eastmoney:etf-quotes',
            plugin: name,
          });
          // 行情页 A 股「涨停池」的主源：结构化口径（连板数 / 封板时间 / 行业）。
          const limitUpDispose = invest.provideSceneBinding!({
            scene: 'market:a-share-limit-up',
            sceneVersion: 1,
            source: 'eastmoney:limit-up',
            plugin: name,
          });
          // 行情页 A 股「龙虎榜」的主源：结构化口径（净买入 / 买卖额 / 换手率）。
          const lhbDispose = invest.provideSceneBinding!({
            scene: 'market:a-share-lhb',
            sceneVersion: 1,
            source: 'eastmoney:lhb',
            plugin: name,
          });
          // 详情页「成分股」：东财覆盖面最广，排场景 order 的第一位。
          const constituentsDispose = invest.provideSceneBinding!({
            scene: 'instrument:index-constituents',
            sceneVersion: 1,
            source: 'eastmoney:index-constituents',
            plugin: name,
            supports: ({ params }) => {
              if (typeof params !== 'object' || params === null) return false;
              const index = (params as { readonly index?: unknown }).index;
              return typeof index === 'string' && /^\d{6}$/u.test(index);
            },
          });
          // 详情页「ETF 持仓」：东财只供 A 股 ETF；美股由 FMP / Finnhub 自荐。
          const etfHoldingsDispose = invest.provideSceneBinding!({
            scene: 'instrument:etf-holdings',
            sceneVersion: 1,
            source: 'eastmoney:etf-holdings',
            plugin: name,
            supports: ({ params }) => {
              if (typeof params !== 'object' || params === null) return false;
              const record = params as { readonly market?: unknown; readonly ticker?: unknown };
              return record.market === 'cn'
                && typeof record.ticker === 'string'
                && /^\d{6}$/u.test(record.ticker);
            },
          });
          // 详情页「股东户数」：从五段 bundle 里挑出 holders 段。
          const holderCountDispose = invest.provideSceneBinding!({
            scene: 'instrument:shareholder-count',
            sceneVersion: 1,
            source: 'eastmoney:stock-ownership',
            plugin: name,
            supports: ({ params }) => {
              if (typeof params !== 'object' || params === null) return false;
              const record = params as { readonly market?: unknown; readonly ticker?: unknown };
              return record.market === 'cn'
                && typeof record.ticker === 'string'
                && /^\d{6}$/u.test(record.ticker);
            },
            adapt: toHolderCountScene,
          });
          // 行情页 A 股「昨日涨停表现」：从涨停四池的昨日段折出平均/中位数/晋级率。
          const limitUpReviewDispose = invest.provideSceneBinding!({
            scene: 'market:a-share-limit-up-review',
            sceneVersion: 1,
            source: 'eastmoney:limit-pools',
            plugin: name,
            adapt: toLimitUpReviewScene,
          });
          // 行情页 A 股「个股四榜」：结构化口径，四张榜都有。
          const moversDispose = invest.provideSceneBinding!({
            scene: 'market:a-share-movers',
            sceneVersion: 1,
            source: 'eastmoney:a-share-movers',
            plugin: name,
          });
          // 首页「人气」榜原源是同花顺；东财人气榜是第二家，行形状不同，走 adapt。
          const popularityDispose = invest.provideSceneBinding!({
            scene: 'home:ranking:dsh-invest-home.ths-hot',
            sceneVersion: 1,
            source: 'eastmoney:hot-rank',
            plugin: name,
            adapt: popularityItemsOf,
          });
          // 首页「全球指数」榜原源是新浪，东财是第二家（同一套九个 id）。
          const worldHomeDispose = invest.provideSceneBinding!({
            scene: 'home:ranking:sina.world-indices',
            sceneVersion: 1,
            source: 'eastmoney:world-indices',
            plugin: name,
          });
          /*
           * 首页可转债三条榜的源是新浪（`sina:convertibles`）；东财是第二家。
           * 场景 id 里的 `sina` 是原榜名，不改。
           */
          const convertibleHomeDispose = [
            'home:ranking:sina.convertible-gainers',
            'home:ranking:sina.convertible-amount',
            'home:ranking:sina.convertible-losers',
          ].map((scene) => invest.provideSceneBinding!({
            scene,
            sceneVersion: 1,
            source: 'eastmoney:convertible-quotes',
            plugin: name,
          }));
          /*
           * 首页发现页卡片的场景：东财是这些槽位的主源，必须自己自荐，否则场景
           * 只剩第二家。载荷就是卡片现在的形状，不需要 adapt。
           */
          // 行情页「两融」的第二家：东财 datacenter 覆盖沪深全市场（官方源只覆盖沪市）。
          const marginDispose = invest.provideSceneBinding!({
            scene: 'market:a-share-margin',
            sceneVersion: 1,
            source: 'eastmoney:margin-trading',
            plugin: name,
          });
          // 行情页原先直连的四组卡片：快讯 / 热点 / 成交额 / 资金流。
          const liveSceneDispose = [
            { scene: 'market:headlines', source: 'eastmoney:headlines' },
            { scene: 'market:flash', source: 'eastmoney:flash' },
            { scene: 'market:hotspots', source: 'eastmoney:hotspots' },
            { scene: 'market:hot-sectors', source: 'eastmoney:hot-sectors' },
            { scene: 'market:turnover', source: 'eastmoney:turnover' },
            { scene: 'market:capital-flow', source: 'eastmoney:capital-flow' },
          ].map((binding) => invest.provideSceneBinding!({
            ...binding,
            sceneVersion: 1,
            plugin: name,
          }));
          /*
           * 行情页剩下的直连槽位：单源也走场景。源与 dataset 同形，不需要 adapt；
           * params 原样透传（limit / date / venue + ticker）。
           */
          const directSceneDispose = [
            { scene: 'market:intraday-trends', source: 'eastmoney:trends' },
            { scene: 'market:limit-pools', source: 'eastmoney:limit-pools' },
            { scene: 'market:sector-flow', source: 'eastmoney:board-flow' },
            { scene: 'market:hk-movers', source: 'eastmoney:hk-movers' },
            { scene: 'market:us-movers', source: 'eastmoney:us-movers' },
            { scene: 'instrument:stock-sectors', source: 'eastmoney:stock-sectors' },
            { scene: 'instrument:stock-research', source: 'eastmoney:stock-research' },
            { scene: 'instrument:stock-ownership', source: 'eastmoney:stock-ownership' },
            { scene: 'instrument:stock-fund-flow', source: 'eastmoney:stock-fund-flow' },
            { scene: 'instrument:board-members', source: 'eastmoney:board-members' },
          ].map((binding) => invest.provideSceneBinding!({
            ...binding,
            sceneVersion: 1,
            plugin: name,
          }));
          // 行情页新增的两个横截面槽位：全市场涨跌分布与大小盘对比。
          const crossSectionDispose = [
            { scene: 'market:a-share-distribution', source: 'eastmoney:distribution' },
            { scene: 'market:a-share-size', source: 'eastmoney:size-style' },
          ].map((binding) => invest.provideSceneBinding!({
            ...binding,
            sceneVersion: 1,
            plugin: name,
          }));
          const homeCardDispose = [
            { scene: 'home:today', source: 'eastmoney:headlines' },
            { scene: 'home:hot-stocks', source: 'eastmoney:hot-stocks' },
            { scene: 'home:hot-sectors', source: 'eastmoney:hot-sectors' },
            { scene: 'home:limit-up', source: 'eastmoney:limit-up' },
            { scene: 'home:turnover', source: 'eastmoney:turnover' },
            { scene: 'home:capital-flow', source: 'eastmoney:capital-flow' },
            { scene: 'home:calendar', source: 'eastmoney:calendar' },
          ].map((binding) => invest.provideSceneBinding!({
            ...binding,
            sceneVersion: 1,
            plugin: name,
          }));
          return () => {
            if (typeof breadthDispose === 'function') breadthDispose();
            if (typeof constituentsDispose === 'function') constituentsDispose();
            if (typeof etfHoldingsDispose === 'function') etfHoldingsDispose();
            if (typeof holderCountDispose === 'function') holderCountDispose();
            if (typeof limitUpReviewDispose === 'function') limitUpReviewDispose();
            if (typeof moversDispose === 'function') moversDispose();
            if (typeof lhbDispose === 'function') lhbDispose();
            if (typeof limitUpDispose === 'function') limitUpDispose();
            if (typeof indexDispose === 'function') indexDispose();
            if (typeof convertibleDispose === 'function') convertibleDispose();
            if (typeof worldDispose === 'function') worldDispose();
            if (typeof etfDispose === 'function') etfDispose();
            if (typeof worldHomeDispose === 'function') worldHomeDispose();
            if (typeof popularityDispose === 'function') popularityDispose();
            for (const dispose of convertibleHomeDispose) {
              if (typeof dispose === 'function') dispose();
            }
            for (const dispose of liveSceneDispose) {
              if (typeof dispose === 'function') dispose();
            }
            for (const dispose of homeCardDispose) {
              if (typeof dispose === 'function') dispose();
            }
            for (const dispose of directSceneDispose) {
              if (typeof dispose === 'function') dispose();
            }
            for (const dispose of crossSectionDispose) {
              if (typeof dispose === 'function') dispose();
            }
            if (typeof marginDispose === 'function') marginDispose();
          };
        });
      }
    });
  } catch (error) {
    log.warn?.(`invest 接线失败（行情与榜单不注册）：${describeError(error)}`);
  }

  try {
    ctx.inject(['investActions'], (injected) => {
      const registry = actionsOf(injected.get('investActions'));
      if (registry === undefined) {
        log.warn?.('investActions 未就绪：research.download_pdf 未注册。');
        return;
      }
      registerEffect(ctx, log, 'eastmoney:actions', () => {
        const disposeAction = registry.register(researchPdfAction(seams));
        const disposeHint = typeof registry.describe === 'function'
          ? registry.describe('research', '研究资料:research.download_pdf;把研报 PDF 下载到工作区。')
          : undefined;
        return () => {
          disposeHint?.();
          disposeAction();
        };
      });
    });
  } catch (error) {
    log.warn?.(`investActions 接线失败（研报下载动作不注册）：${describeError(error)}`);
  }

  try {
    ctx.inject(['investHomeCards'], (injected) => {
      const cards = homeCardsOf(injected.get('investHomeCards'));
      if (cards === undefined) {
        log.warn?.('investHomeCards 未就绪：七张东财卡片未注册（发现页保留占位）。');
        return;
      }
      registerEffect(ctx, log, 'eastmoney:cards', () => registerEach(
        eastmoneyCardRegistrations(),
        (card) => cards.register(ctx, card),
        log,
        'eastmoney:cards',
      ));
    });
  } catch (error) {
    log.warn?.(`investHomeCards 接线失败（卡片不注册）：${describeError(error)}`);
  }
}
