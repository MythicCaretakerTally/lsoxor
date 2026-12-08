// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把 Financial Modeling Prep 的美股行情注册进核心的微内核。
 *
 * 三个面:
 *  · `ctx.invest`    —— 美股 EOD venue(图表 / 自选 / 标的目录)
 *  · `lake 切面` —— 日线历史采集驱动
 *  · `detail 切面`    —— 标的详情的简况 / 资讯(美股)
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 * 核心不认识 FMP;缺了这个包,图表里就没有 `FMP`,湖里也没有 `fmp/stock`,
 * 详情面板的美股简况/资讯会显示 `not-covered`。
 *
 * 与其它 provider 的唯一差别是**需要 API Key**:配置里给一个明文 `apiKey`(逃生口)
 * 或一个引用名 `apiKeyEnv`(默认 `FMP_API_KEY`),值由宿主凭据域/启动环境持有。
 * 解析发生在**每次请求**,所以在线改引用名不需要重启;Key 本身不进 URL、不进日志。
 *
 * @module dsh-invest-provider-fmp
 */

import type { InvestHostCtx } from 'dsh-invest';
import { readConfig, type ConfigInput } from './config.ts';
import { createFmpAuth, type FmpCredentialOptions } from './host/auth.ts';
import { FMP_ETF_HOLDINGS_DATASET, fmpDatasets } from './host/datasets.ts';
import { createMoversDataset, FMP_MOVERS_DATASET } from './host/movers.ts';
import { registerProviderConfig } from './host/provider-config.ts';
import { credentialSourceLabel, LOG_PREFIX, PLUGIN_NAME } from './shared/descriptor.ts';
import { fmpManifests } from './shared/manifest.ts';

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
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
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[${name}] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[${name}] ${message}`); },
  };
}

export { Config, readConfig } from './config.ts';
export type { ConfigInput, FmpConfig } from './config.ts';

/**
 * 在 `ctx.effect` 里注册；effect 在回调之后抛错时显式撤销，避免注册活过插件生命周期。
 * @param ctx - 宿主 context（只需要 effect）。
 * @param label - effect 的诊断名。
 * @param register - 实际注册；返回值就是它的 disposer。
 */
function registerVenueEffect(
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

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/** 行情源静态注入注册面；湖/详情仍各自动态注入、缺席只告警。 */
export const inject = ['invest'];

/**
 * 从宿主 context 里取凭据缝。
 *
 * 每次解析现取(`ctx.get`),服务晚到也不会把「已经配好的 Key」变成永远读不到;
 * 缝不存在时解析器退到启动环境。
 * @param ctx - 宿主 context。
 * @returns `ctx.credentials`(没有就是 undefined)。
 */
function credentialsOf(ctx: { get?(name: string): unknown; invest?: { credentials?: unknown } }): unknown {
  // 先走核心收窄的 seam：它带工作区 .env 读取层（.env > env > 全局）。
  const seam = ctx.invest?.credentials;
  if (seam !== undefined) return seam;
  return typeof ctx.get === 'function' ? ctx.get('credentials') : undefined;
}

/**
 * 插件入口。
 *
 * 两个面各自动态注入、各自告警:任何一个服务缺席都不该把宿主启动链拖下去。
 * @param ctx - 宿主插件 context。
 * @param config - loader 行 `config:`(三个字段都是 volatile)。
 */
export function apply(ctx: InvestHostCtx & { get?(name: string): unknown }, config?: ConfigInput): void {
  const log = logOf(ctx, 'dsh-invest-provider-fmp');
  /** 每次请求重新读 `apiKey` / `apiKeyEnv`:换 Key 或引用名不需要重启。 */
  const options = (): FmpCredentialOptions => readConfig(config);

  const auth = createFmpAuth({
    options,
    credentials: () => credentialsOf(ctx),
    environment: () => process.env,
  });

  const initial = readConfig(config);
  log.info(
    `数据源 fmp 已注册(Key 来源:${credentialSourceLabel(initial)};盘中取数:${initial.intraday
      ? '开(周期表含分钟)'
      : '关(周期表只有 1D/1W/1M;改开关需重新加载插件)'})`,
  );

  /*
   * 行情源：一份 manifest。`intraday` 只在注册期读这一次 —— manifest 是注册期
   * 数据，capabilities 与 `venue.timeframes` 都从它派生；在线改配置不会换周期表，
   * 必须重新加载插件（与日志里的那句话一致）。
   */
  registerVenueEffect(ctx, 'fmp:venues', () => ctx.invest.provideVenues(
    fmpManifests({ auth, intraday: initial.intraday })
      .map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
  ));

  /*
   * Key 的界面入口:插件页的行页与「提供商配置」共用这一份后端。写的是官方
   * 凭据域里那条引用,所以和配置里的 `apiKeyEnv` 是同一个名字;明文 `apiKey`
   * 在时后端会拒绝写入(它优先级更高,存了也不生效)。
   */
  registerProviderConfig(ctx, options, (message) => log.warn(message));

  /*
   * 指数成分 / ETF 持仓：两条只读 dataset。Key 仍然每次请求经 `auth` 解析，
   * 缺 Key 时是 `upstream-error`（可去设置里补），不会把整个 provider 拖垮。
   */
  ctx.effect(() => {
    if (typeof ctx.invest.provideDatasets !== 'function') {
      log.warn('invest 没有 provideDatasets，FMP 成分/持仓 dataset 未注册（行情与详情不受影响）。');
      return undefined;
    }
    try {
      return ctx.invest.provideDatasets(
        [...fmpDatasets({ auth }), createMoversDataset({ auth })]
          .map((provider) => ({ ...provider, plugin: PLUGIN_NAME })),
      );
    } catch (error) {
      log.warn(`FMP 成分/持仓 dataset 注册失败：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }, 'fmp:datasets');

  /*
   * 首页美股涨跌两榜：原源是东财。Key 没配时 available() 返回 false，
   * 核心不至于把「没配」记成「源坏了」。
   */
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    const configured = async (): Promise<boolean> => {
      try {
        await auth.resolve();
        return true;
      } catch {
        return false;
      }
    };
    ctx.effect(() => {
      if (typeof ctx.invest.provideSceneBinding !== 'function') return undefined;
      const disposers = [
        ...['home:ranking:eastmoney.us-gainers', 'home:ranking:eastmoney.us-losers']
          .map((scene) => ctx.invest.provideSceneBinding!({
            scene,
            sceneVersion: 1,
            source: FMP_MOVERS_DATASET,
            plugin: PLUGIN_NAME,
            available: configured,
          })),
        ctx.invest.provideSceneBinding!({
          scene: 'instrument:etf-holdings',
          sceneVersion: 1,
          source: FMP_ETF_HOLDINGS_DATASET,
          plugin: PLUGIN_NAME,
          available: configured,
          supports: ({ params }) => {
            if (typeof params !== 'object' || params === null) return false;
            const record = params as { readonly market?: unknown; readonly ticker?: unknown };
            return record.market === 'us'
              && typeof record.ticker === 'string'
              && /^[A-Z0-9.^-]{1,16}$/u.test(record.ticker);
          },
        }),
      ];
      return () => {
        for (const dispose of disposers) {
          if (typeof dispose === 'function') dispose();
        }
      };
    }, 'fmp:scene');
  }
}
