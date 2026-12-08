/**
 * 宿主半入口：把 TuShare Pro 的 A 股行情与基本面注册进核心的微内核。
 *
 * 三件事，各自独立注册（一块坏了不该拖垮另外两块）：
 *
 *  · `ctx.invest` —— **按交易所三份** A 股 venue（`tushare.sh.stock` / `tushare.sz.stock` /
 *    `tushare.bj.stock`），每份是「目录 + 日/周/月 K 线，前复权/后复权」；
 *  · `ctx.invest.provideDatasets` —— 二十个只读数据面（估值、财务三表、财务指标、
 *    个股资金流、两融汇总与明细、涨停/跌停/炸板、涨跌停价、龙虎榜与机构席位、
 *    股东户数与增减持、分红、解禁、大宗、停复牌、交易日历、筹码、涨跌家数）；
 *  · `ctx.invest.provideProviderConfig` —— 一行 secret 字段的配置卡片，写进官方凭据域。
 *
 * 本模块**不** value-import 核心，也不被核心 import —— 两侧只共享类型契约。
 * 缺了这个包，图表里就没有那三份 `tushare.*` venue，也没有那二十个 dataset。
 *
 * Token 的解析顺序（越具体越优先）：`q.credentials`（宿主按工作区注入，只有
 * `history.fetch` 收得到）→ 官方凭据域（含 `.env`）→ 启动环境。
 *
 * @module dsh-invest-provider-tushare
 */

import type { InvestHostCtx } from 'dsh-invest';
import { tushareDatasets } from './host/datasets.ts';
import { registerProviderConfig } from './host/provider-config.ts';
import { resolveToken } from './host/auth.ts';
import {
  DAILY_BASIC_DATASET,
  DIVIDEND_DATASET,
  FINANCIALS_DATASET,
  HOLDER_NUMBER_DATASET,
  INDEX_VALUATION_DATASET,
  LIMIT_LIST_DATASET,
  MARGIN_DETAIL_DATASET,
  TOP_LIST_DATASET,
} from './shared/dataset.ts';
import { lhbRowsOf } from './host/rankings.ts';
import { toLhbScene } from './host/lhb-scene.ts';
import {
  toCompanyFundamentalScene,
  toDividendScene,
  toFinancialsScene,
  toHolderCountScene,
  toLimitUpScene,
  toMarginScene,
} from './host/scene-adapt.ts';
import { createBreadthDataset, MARKET_BREADTH_DATASET } from './host/breadth.ts';
import { INDEX_VALUATION_TS_CODES, LOG_PREFIX, PLUGIN_NAME } from './shared/descriptor.ts';
import { tushareManifests } from './shared/manifest.ts';

export { tushareManifests } from './shared/manifest.ts';
export type { TushareManifestOptions } from './shared/manifest.ts';
export { tushareDatasets } from './host/datasets.ts';
export type { DatasetOptions } from './host/datasets.ts';

/** 本次 apply 的 logger；宿主没提供时退回 console 后备。 */
function logOf(ctx: unknown, name: string): { warn(message: string): void; info(message: string): void } {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void; info?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`${LOG_PREFIX} ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`${LOG_PREFIX} ${message}`); },
  };
}

/** 插件名（宿主 loader 诊断用）。 */
export const name = PLUGIN_NAME;

/** 静态注入注册面；核心不在时保持 pending，而不是降级成一个空插件。 */
export const inject = ['invest'];

/**
 * 在 `ctx.effect` 里注册；effect 在回调之后抛错时显式撤销，避免注册活过插件生命周期。
 * @param ctx - 宿主 context（只需要 effect）。
 * @param label - effect 的诊断名。
 * @param register - 实际注册；返回值就是它的 disposer。
 */
function registerEffect(
  ctx: { effect(callback: () => (() => void) | void, label: string): unknown },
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
    throw error;
  }
}

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  const log = logOf(ctx, PLUGIN_NAME);

  // venue 与服务面之外的依赖都按「缺席就少一块」处理：核心旧版本没有
  // `provideDatasets` 时，行情照旧可用。
  const origin = process.env.TUSHARE_ORIGIN;
  const options = () => ({
    credentials: () => ctx.invest.credentials,
    environment: () => process.env,
    warn: (message: string) => log.warn(message),
    ...(origin === undefined || origin === '' ? {} : { origin }),
  });

  registerEffect(ctx, 'tushare:venues', () => ctx.invest.provideVenues(
    tushareManifests(options()).map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
  ));

  ctx.effect(() => {
    if (typeof ctx.invest.provideDatasets !== 'function') {
      log.warn('invest 没有 provideDatasets，TuShare 的估值/财务/资金面 dataset 未注册（行情不受影响）。');
      return undefined;
    }
    try {
      return ctx.invest.provideDatasets(
        [...tushareDatasets(options()), createBreadthDataset(options())]
          .map((provider) => ({ ...provider, plugin: PLUGIN_NAME })),
      );
    } catch (error) {
      log.warn(`TuShare dataset 注册失败：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }, 'tushare:datasets');

  /*
   * 指数估值场景自荐：与理杏仁一起供 `market:index-valuation`。`available` 只检查
   * Token 是否已配置，不发请求；两个都缺时核心返回 unconfigured，估值卡默认隐藏。
   */
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => {
      try {
        return ctx.invest.provideSceneBinding!({
          scene: 'market:index-valuation',
          sceneVersion: 1,
          source: INDEX_VALUATION_DATASET,
          plugin: PLUGIN_NAME,
          available: async () => (await resolveToken({
            credentials: () => ctx.invest.credentials,
            environment: () => process.env,
          })) !== undefined,
          // 只覆盖上游枚举的那几只宽基指数；表里没有的交给理杏仁/中证。
          supports: ({ params }) => {
            if (typeof params !== 'object' || params === null) return false;
            const record = params as { readonly market?: unknown; readonly index?: unknown };
            return record.market === 'cn'
              && typeof record.index === 'string'
              && INDEX_VALUATION_TS_CODES[record.index] !== undefined;
          },
        });
      } catch (error) {
        log.warn(`注册指数估值场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, 'tushare:scene');

    // 首页龙虎榜原源是东财；TuShare 的列名不同，走 adapt。
    ctx.effect(() => {
      try {
        return ctx.invest.provideSceneBinding!({
          scene: 'home:ranking:eastmoney.a-share-lhb',
          sceneVersion: 1,
          source: TOP_LIST_DATASET,
          plugin: PLUGIN_NAME,
          available: async () => (await resolveToken({
            credentials: () => ctx.invest.credentials,
            environment: () => process.env,
          })) !== undefined,
          adapt: lhbRowsOf,
        });
      } catch (error) {
        log.warn(`注册龙虎榜场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, 'tushare:scene-lhb');

    // 行情页涨跌家数的第二源；原源是东财。
    ctx.effect(() => {
      try {
        return ctx.invest.provideSceneBinding!({
          scene: 'market:breadth',
          sceneVersion: 1,
          source: MARKET_BREADTH_DATASET,
          plugin: PLUGIN_NAME,
          available: async () => (await resolveToken({
            credentials: () => ctx.invest.credentials,
            environment: () => process.env,
          })) !== undefined,
        });
      } catch (error) {
        log.warn(`注册涨跌家数场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, 'tushare:scene-breadth');

    // 行情页 A 股「龙虎榜」的兜底：TuShare 的列名与主源不同，走 adapt。
    ctx.effect(() => {
      try {
        return ctx.invest.provideSceneBinding!({
          scene: 'market:a-share-lhb',
          sceneVersion: 1,
          source: TOP_LIST_DATASET,
          plugin: PLUGIN_NAME,
          available: async () => (await resolveToken({
            credentials: () => ctx.invest.credentials,
            environment: () => process.env,
          })) !== undefined,
          adapt: toLhbScene,
        });
      } catch (error) {
        log.warn(`注册龙虎榜场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, 'tushare:scene-lhb-scene');

    // 详情页「财务」「分红」「股东户数」：同义槽位，TuShare 是第二源（列名不同，走 adapt）。
    const detailScenes = [
      { scene: 'instrument:financials', source: FINANCIALS_DATASET, adapt: toFinancialsScene, label: 'tushare:scene-financials' },
      { scene: 'instrument:dividend', source: DIVIDEND_DATASET, adapt: toDividendScene, label: 'tushare:scene-dividend' },
      { scene: 'instrument:shareholder-count', source: HOLDER_NUMBER_DATASET, adapt: toHolderCountScene, label: 'tushare:scene-holder-count' },
      // 估值卡：主源是理杏仁（要 Token）；没有它时这张卡原本没有候选，TuShare 补一个。
      { scene: 'instrument:company-fundamental', source: DAILY_BASIC_DATASET, adapt: toCompanyFundamentalScene, label: 'tushare:scene-company-fundamental' },
    ] as const;
    for (const one of detailScenes) {
      ctx.effect(() => {
        try {
          return ctx.invest.provideSceneBinding!({
            scene: one.scene,
            sceneVersion: 1,
            source: one.source,
            plugin: PLUGIN_NAME,
            available: async () => (await resolveToken({
              credentials: () => ctx.invest.credentials,
              environment: () => process.env,
            })) !== undefined,
            supports: ({ params }) => {
              if (typeof params !== 'object' || params === null) return false;
              const record = params as { readonly market?: unknown; readonly ticker?: unknown };
              return record.market === 'cn'
                && typeof record.ticker === 'string'
                && /^\d{6}$/u.test(record.ticker);
            },
            adapt: one.adapt,
          });
        } catch (error) {
          log.warn(`注册 ${one.scene} 场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
          return undefined;
        }
      }, one.label);
    }

    /*
     * 行情页的「两融」与「涨停池」：东财是主源，TuShare 排在其后，只在前者失败时接。
     * 两张表的列名与主源不同，走 adapt；没有 Token 时不进候选（卡片回退到主源）。
     */
    const marketScenes = [
      { scene: 'market:a-share-margin', source: MARGIN_DETAIL_DATASET, adapt: toMarginScene, label: 'tushare:scene-margin' },
      { scene: 'market:a-share-limit-up', source: LIMIT_LIST_DATASET, adapt: toLimitUpScene, label: 'tushare:scene-limit-up' },
    ] as const;
    for (const one of marketScenes) {
      ctx.effect(() => {
        try {
          return ctx.invest.provideSceneBinding!({
            scene: one.scene,
            sceneVersion: 1,
            source: one.source,
            plugin: PLUGIN_NAME,
            available: async () => (await resolveToken({
              credentials: () => ctx.invest.credentials,
              environment: () => process.env,
            })) !== undefined,
            adapt: one.adapt,
          });
        } catch (error) {
          log.warn(`注册 ${one.scene} 场景绑定失败：${error instanceof Error ? error.message : String(error)}`);
          return undefined;
        }
      }, one.label);
    }
  }

  registerProviderConfig(ctx, (message) => log.warn(message));

  log.info('数据源 tushare 已注册（沪/深/北三份 venue：目录 + 日/周/月 K 线，前复权/后复权；二十个 dataset）');
}
