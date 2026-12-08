/**
 * 宿主半入口:把 CCXT 的交易所注册进 dsh-invest 的微内核。
 *
 * 分两步,因为 `ccxt` 是**动态加载**的依赖(变量说明符,不烘焙进产物):
 *
 * 1. **curated 源**(Coinbase / Hyperliquid / Polymarket 永续 / OKX / Bybit / Kraken)同步注册。它们
 *    各自有周期表、单页上限、ticker 映射或 WS 推送 —— 这些是手写过的协议知识。
 * 2. 其余交易所由 `discoverExchangeIds()` 在 `import('ccxt')` 成功后注册成长尾源。
 *    发现失败只告警:插件照常可用,只是没有长尾。
 *
 * 注册是**逐条隔离**的(见 `shared/context.ts`):一个 venue id 与别的插件撞车,
 * 只让那一条缺席,不会把同批其它源一起废掉。
 *
 * 除了行情,本包还给「标的详情」注册每个 manifest 的 `detail` 切面(投影成
 * `<venue>:detail`),提供盘口。它和数据源用同一份发现结果:curated 五个立即可用,
 * 长尾在发现完成后才 `accepts`。
 *
 * @module dsh-invest-provider-ccxt
 */

import type {
  InvestHostCtx,
  ProviderConfigBackend,
  ProviderConfigField,
  VenueHandle,
} from 'dsh-invest';
import { discoverExchanges, type ExchangeListLoader } from './host/discovery.ts';
import { ccxtVenue } from './host/venue.ts';
import type { CredentialStoreFactory } from './host/exchange.ts';
import { ccxtLongTailManifests, ccxtManifests } from './shared/manifest.ts';
import { exchangeIdOfVenue, PLUGIN_NAME, SOURCES, type CcxtSource } from './shared/descriptor.ts';
import type { CtxLike } from './shared/context.ts';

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

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/** curated 与长尾都走 `ctx.invest`；curated 先注册发现前的最小面，发现后再 `replace` 补 execution。 */
export const inject = ['invest'];

/** 诊断里只放一行人类可读的消息。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `applyWith` 的可注入面(测试用)。 */
export interface CcxtApplyOptions {
  /** 交易所清单+能力加载器;缺省动态 import('ccxt')。 */
  readonly loadExchanges?: ExchangeListLoader;
  /** 诊断出口;缺省 `console.warn`。 */
  readonly warn?: (message: string) => void;
}

/**
 * provider 配置的注册器：curated 源同步注册，发现回来的长尾在之后补注册。
 *
 * 这几百个交易所的配置卡**不在界面里一次画出来**：宿主只投影「已配置」的，
 * 未配置的从一个可搜索的 provider 选择器里选；保存仍是环境变量语义，写进官方
 * 凭据域，覆盖启动环境。
 *
 * @param ctx - 宿主 context。
 * @param warn - 诊断出口。
 * @returns 注册一个交易所配置的函数；旧核心/替身宿主没有配置面时是空操作。
 */
function registerProviderConfigs(
  ctx: InvestHostCtx & CtxLike,
  warn: (message: string) => void,
): (exchangeId: string, label?: string) => void {
  // 旧核心/替身宿主没有这两个面：跳过，行情与交易照常。
  if (typeof ctx.invest.provideProviderConfig !== 'function' || ctx.invest.credentials === undefined) {
    return () => {};
  }
  const seam = ctx.invest.credentials;
  const registered = new Set<string>();

  return (exchangeId: string, label?: string) => {
    const id = `ccxt-${exchangeId}`;
    if (registered.has(id)) return;
    registered.add(id);
    const prefix = exchangeId.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const fields: ProviderConfigField[] = [
      {
        key: 'apiKey',
        label: { zh: 'API Key', en: 'API Key' },
        kind: 'secret',
        env: `${prefix}_API_KEY`,
      },
      {
        key: 'apiSecret',
        label: { zh: 'API Secret', en: 'API Secret' },
        kind: 'secret',
        env: `${prefix}_API_SECRET`,
      },
    ];
    const backend: ProviderConfigBackend = {
      id,
      label: { zh: `CCXT · ${label ?? exchangeId}`, en: `CCXT · ${label ?? exchangeId}` },
      plugin: PLUGIN_NAME,
      fields,
      async read(workspaceRoot) {
        const [apiKey, apiSecret] = await Promise.all(
          fields.map((field) => seam.resolve(field.env!, workspaceRoot)),
        );
        return { apiKey: apiKey?.value ?? '', apiSecret: apiSecret?.value ?? '' };
      },
      async write(values, workspaceRoot) {
        for (const field of fields) {
          const value = values[field.key];
          if (typeof value !== 'string') continue;
          const text = value.trim();
          // 留空 = 不改；要删除请走「连接」或直接编辑凭据文件。
          if (text === '') continue;
          await seam.set(field.env!, text);
        }
        const [apiKey, apiSecret] = await Promise.all(
          fields.map((field) => seam.resolve(field.env!, workspaceRoot)),
        );
        return { apiKey: apiKey?.value ?? '', apiSecret: apiSecret?.value ?? '' };
      },
    };
    try {
      ctx.effect(() => ctx.invest.provideProviderConfig(backend), `ccxt:config:${id}`);
    } catch (error) {
      registered.delete(id);
      warn(`${PLUGIN_NAME} 配置 ${backend.id} 未注册:${describeError(error)}`);
    }
  };
}

/**
 * 插件入口(宿主 loader 调用的那个)。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx & CtxLike): void {
  const log = logOf(ctx, 'dsh-invest-provider-ccxt');
  applyWith(ctx, {});
}

/**
 * 入口的可注入版本。
 *
 * 发现是异步的,而 `apply` 必须同步返回:curated 先注册,长尾在加载完成后补注册。
 * 卸载(dispose)之后到达的发现结果必须被丢弃,否则注册会活过一次插件生命周期。
 *
 * @param ctx - 宿主插件 context。
 * @param options - 注入面。
 */
export function applyWith(ctx: InvestHostCtx & CtxLike, options: CcxtApplyOptions = {}): void {
  const log = logOf(ctx, 'dsh-invest-provider-ccxt');
  const warn = options.warn ?? ((message: string) => log.warn(message));

  /*
   * curated 五个先注册 manifest（catalog/history/stream/lake/detail）。
   * execution 刻意不在这里投影：curated 的 apiUrl/requiredCredentials 只能从
   * ccxt 实例读到，手写一份就是第二套元数据（`.ccxt.invalid` 这种占位值会进
   * 账户卡）。发现回来后再用真实 info `replace` 一次。
   *
   * 注册本身就是一次 `ctx.effect`：注销/失败回滚都归它管，不再有「先注册、
   * 事后补一个卸载守卫」的窗口 —— 那个窗口里抛错会让源活过插件生命周期。
   */
  /*
   * 凭据存储由宿主注入（官方凭据域 + 启动环境兜底），provider 只声明字段与地址。
   * 核心不读这里任何值。
   */
  const credentialStore: CredentialStoreFactory | undefined = typeof ctx.invest.credentialStore === 'function'
    ? (options) => ctx.invest.credentialStore(options)
    : undefined;
  const registerProviderConfig = registerProviderConfigs(ctx, warn);
  // 配置卡按**上游交易所**注册(环境变量名是 `COINBASE_API_KEY`),不是 venue id。
  for (const source of SOURCES) registerProviderConfig(exchangeIdOfVenue(source.id) ?? source.id, source.label);

  const curated = new Map<string, VenueHandle>();
  for (const source of SOURCES) {
    let registered: VenueHandle | undefined;
    try {
      ctx.effect(() => {
        const manifest = ccxtManifests([source], undefined, credentialStore)[0];
        if (manifest === undefined) throw new Error('ccxt curated manifest 未生成');
        const handle = ctx.invest.provideVenue({ ...manifest, plugin: PLUGIN_NAME });
        registered = handle;
        curated.set(source.id, handle);
        return handle;
      }, `ccxt:${source.id}`);
    } catch (error) {
      // effect 在回调之后自己抛错时，注册已经发生：显式撤掉，不留半条。
      registered?.();
      curated.delete(source.id);
      warn(`${PLUGIN_NAME} curated 源 ${source.id} 未注册:${describeError(error)}`);
    }
  }

  /** 卸载后到达的发现结果不再注册。 */
  let disposed = false;
  if (typeof ctx.effect === 'function') {
    try {
      ctx.effect(() => () => { disposed = true; }, 'ccxt:discovery');
    } catch (error) {
      warn(`${PLUGIN_NAME} 卸载守卫注册失败(发现结果可能晚到):${describeError(error)}`);
    }
  }

  void discoverExchanges(options.loadExchanges)
    .then((infos) => {
      if (disposed) return;
      /*
       * 几百个交易所也都要能在 provider 设置里配置：发现完成后逐个补注册。
       * curated 已注册过的由注册器自己去重；界面只画「已配置」的卡片，所以
       * 数量不会变成一次性渲染几百张卡。
       */
      for (const info of infos) registerProviderConfig(info.id);
      const byId = new Map(infos.map((info) => [info.id, info]));
      // curated 的 execution 切面用真实发现信息补上（apiUrl/requiredCredentials 不再手写）。
      for (const [venueId, handle] of curated) {
        const info = byId.get(exchangeIdOfVenue(venueId) ?? venueId);
        if (info === undefined) continue;
        const replacement = ccxtManifests(SOURCES.filter((source) => source.id === venueId), byId, credentialStore)[0];
        if (replacement === undefined) continue;
        try {
          handle.replace({ ...replacement, plugin: PLUGIN_NAME });
        } catch (error) {
          warn(`${PLUGIN_NAME} curated 源 ${venueId} 的执行切面未注册:${describeError(error)}`);
        }
      }
      // 长尾按市场身份逐个过滤：settle 未知 / future / option 跳过，一个都不剩才整条不注册（见共享 manifest）。
      const manifests = ccxtLongTailManifests(infos, credentialStore);
      for (const manifest of manifests) {
        // 逐条注册（每条各一个 effect）：某个长尾 id 与别的插件撞车时，只让那一条
        // 缺席；失败的那条不留下半条注册。
        let registered: VenueHandle | undefined;
        try {
          ctx.effect(() => {
            registered = ctx.invest.provideVenue({ ...manifest, plugin: PLUGIN_NAME });
            return registered;
          }, `ccxt:${manifest.id}`);
        } catch (error) {
          registered?.();
          warn(`${PLUGIN_NAME} 长尾源 ${manifest.id} 未注册:${describeError(error)}`);
        }
      }
      /*
       * 空 `executorIds` 的适配器会被核心判成 `declares no executor` 并逐条告警。
       * 这种条目只可能来自连构造函数都拿不到的能力缺失；不注册它，而不是交给核心
       * 拒收。正常发现的交易所都有至少一个市场身份（见 discovery 的现货兜底）。
       */
      log.info(
        `${PLUGIN_NAME}: 发现 ${infos.length} 个 ccxt 交易所,注册 ${manifests.length} 个长尾 manifest`
        + '（适配器/执行器/湖/详情均随 manifest）',
      );
    })
    .catch((error: unknown) => {
      // ccxt 加载失败 / 版本太旧:curated 五个仍然注册了,取数时才会报加载错误。
      warn(`${PLUGIN_NAME} 交易所清单不可用,只保留 curated 源:${describeError(error)}`);
    });
}
