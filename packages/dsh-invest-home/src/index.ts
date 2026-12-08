/**
 * host 半入口:发现页卡片的**权威状态**在这里(布局 SQLite、期望目录、三条动作、一条
 * 控制 dataset、一次性写路由)。
 *
 * 四件事按「缺了会怎样」分档,全部动态注入:
 *
 * · `ctx.investHomeCards` —— 其它 host 插件(数据源插件)用它注册卡片元数据;缺了只少
 *   卡片,首页仍然是可用的默认布局;
 * · `ctx.invest` —— 布局作为 `dsh-invest-home:layout` 控制 dataset 推给页面;
 * · `webServer` —— `PUT /layout`(UI 保存)与诊断面;
 * · `investActions` —— agent 的 `home.cards.list/set/reset`。
 *
 * 缺任何一条都只 warn,不让插件 pending:首页的表现全在浏览器半,host 接线少一条的
 * 后果是「少一个能力」,绝不能是「整页起不来」。`ctx.effect` 保住卸载时的清理(DB 关闭、
 * 注册表释放);dataset/路由/动作的 disposer 由各自的注入 fiber 持有。
 *
 * @module dsh-invest-home
 */

import { homedir } from 'node:os';
import { join } from 'node:path';
import type {
  ActionRegistry,
  DatasetInfo,
  DatasetProvider,
  SceneBinding,
  SceneDeclaration,
  SceneInfo,
} from 'dsh-invest';
import { registerHomeCardActions } from './host/actions.ts';
import { createHomeCardRegistry } from './host/catalog.ts';
import { createLayoutDataset } from './host/layout-dataset.ts';
import { createLayoutDb } from './host/layout-db.ts';
import { createHomeCardsService } from './host/registry.ts';
import { createHomeRankingCatalog, createHomeRankingsService } from './host/ranking-catalog.ts';
import { createRankingDataset, rankingScenes } from './host/ranking-dataset.ts';
import { HOME_CARD_SCENES } from './shared/card-scenes.ts';
import { HOME_RANKING_SEED, RANKING_SCENE_VERSION } from './shared/rankings.ts';
import {
  handleHomeRoute,
  HOME_ROUTE_PREFIX,
  writeHomeNotFound,
  type HomeRouteRequest,
  type HomeRouteResponse,
} from './host/routes.ts';

/*
 * 卡片的宿主契约面只以**类型**导出:下游插件写
 * `import type { HomeCardRegistration } from 'dsh-invest-home'`,产物里不会因此多出
 * 首页的任何运行期代码。注册表工厂不从这里导出 —— 它是 home 自己的 host 半实现,
 * 由 `apply` 持有;插件只能通过 `ctx.investHomeCards.register` 注册。
 */
export type {
  HomeCardRegistration,
  HomeCardSeed,
  HomeCardTarget,
  HomeCardView,
  LayoutRow,
} from './shared/cards.ts';
export type { CreateHomeCardRegistryOptions, HomeCardRegistry } from './host/catalog.ts';
export type {
  CreateHomeCardsServiceOptions,
  HomeLayoutPatch,
  HomeLayoutSnapshot,
  InvestHomeCardsService,
} from './host/registry.ts';

/** 插件名(宿主 loader 诊断用;健康面与路由前缀都以它为准)。 */
export const name = 'dsh-invest-home';

/** 注入回调拿到的窄面:cordis 的 `ctx.inject(deps, cb)` 只给 `get`。 */
interface InjectedCtx {
  get(name: string): unknown;
}

/** host 半的 ctx 最小切面(与其它 host 半同形:三条服务接缝都可缺席)。 */
export interface HostCtx {
  /** Cordis 的插件运行时；卡片 id 的完整插件名前缀来自这里。 */
  readonly fiber?: { readonly name?: string };
  effect(fn: () => (() => void) | void, label?: string): void;
  /** cordis 内建日志服务;缺席时退回 console。 */
  logger?: unknown;
  /** 提供本插件的服务;cordis 会对重复提供抛错,所以调用方必须兜住。 */
  provide?(name: string, value: unknown): unknown;
  /** 动态注入:依赖到位才执行回调,依赖缺席不会让插件 pending。 */
  inject?(
    deps: readonly string[],
    fn: (injected: InjectedCtx) => (() => void) | void,
  ): { dispose?: () => void } | void;
  /** 同步采样一个已就绪的服务(只用来提前拿 `invest.homeDir`)。 */
  get?(name: string): unknown;
}

/** `ctx.invest` 里本插件用到的三个字段(结构类型,不 import 核心的运行期)。 */
interface InvestSeamLike {
  readonly homeDir?: string;
  provideDataset?(provider: DatasetProvider): (() => void) | void;
  provideScene?(declaration: SceneDeclaration): (() => void) | void;
  provideSceneBinding?(binding: SceneBinding): (() => void) | void;
  datasets?(): readonly DatasetInfo[];
  scenes?(): readonly SceneInfo[];
}

/** 宿主 webServer 的最小面(`kind: 'prefix'` 一条就够)。 */
interface WebServerLike {
  register(route: {
    kind: 'prefix';
    path: string;
    handler: (req: HomeRouteRequest, res: HomeRouteResponse) => Promise<boolean>;
    auth?: 'anonymous' | 'required' | 'deny';
  }): (() => void) | void;
}

/** 日志端口:宿主给什么用什么,拿不到就退回 console(与其它子插件同一条纪律)。 */
interface HomeLogger {
  warn(message: string): void;
  info(message: string): void;
}

/** 把异常折成一句可读文本(不 value-import 核心的 describeError)。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 探测宿主 logger 的形状;结构探测,不假定它是函数还是对象。 */
function loggerOf(ctx: HostCtx): HomeLogger {
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof ctx.logger === 'function') {
    try {
      named = (ctx.logger as (name?: string) => { warn?(message: string): void; info?(message: string): void })(
        name,
      );
    } catch {
      named = undefined;
    }
  } else if (typeof ctx.logger === 'object' && ctx.logger !== null) {
    named = ctx.logger as { warn?(message: string): void; info?(message: string): void };
  }
  return {
    warn: (message) => {
      if (typeof named?.warn === 'function') named.warn(message);
      else console.warn(`[${name}] ${message}`);
    },
    info: (message) => {
      if (typeof named?.info === 'function') named.info(message);
      else console.info(`[${name}] ${message}`);
    },
  };
}

/** 只按结构收窄 `ctx.invest`;字段在使用点各自再证。 */
function asInvestSeam(value: unknown): InvestSeamLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  return value as InvestSeamLike;
}

/** `$DSH_HOME`;不直接读 `process` 全局,免得 `types: []` 下拿不到那份全局声明。 */
function envHome(): string | undefined {
  const env = (globalThis as {
    process?: { env?: Record<string, string | undefined> };
  }).process?.env;
  const value = env?.['DSH_HOME'];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * 解析本机 home。
 *
 * 优先用宿主已经解析好的 `invest.homeDir` —— 插件各自再读一遍环境变量的结果,就是设了
 * `DSH_HOME` 之后各看各的。拿不到才按同一条规则回落。
 * @param ctx - 宿主上下文。
 * @returns 绝对路径。
 */
function homeDirOf(ctx: HostCtx): string {
  try {
    const seam = asInvestSeam(ctx.get?.('invest'));
    const homeDir = seam?.homeDir;
    if (typeof homeDir === 'string' && homeDir.trim() !== '') return homeDir;
  } catch {
    // `get` 在构造期抛错(极旧宿主)按「拿不到」处理,回落环境变量。
  }
  return envHome() ?? join(homedir(), '.dsh');
}

/**
 * 插件入口。
 * @param ctx - 宿主上下文。
 */
export function apply(ctx: HostCtx): void {
  const log = loggerOf(ctx);
  const registry = createHomeCardRegistry({ warn: (message) => log.warn(message) });

  /*
   * **defaultCards 必须是闭包,不是启动时快照。** 它既是「没存过」的读视图,也是
   * `reset` 写回的行:写成空数组会让用户点一次「恢复默认」就把十张卡全丢掉。
   */
  const dbFile = join(homeDirOf(ctx), 'invest', 'home', 'home.sqlite');
  const db = createLayoutDb({
    file: dbFile,
    defaultCards: (board) => registry.defaults(board),
    warn: (message) => log.warn(message),
  });
  /** 控制 dataset 是否真的注册成功 —— 健康面要如实报它,而不是报「我们试过」。 */
  let controlDataset = false;

  /** 注入回调里看到的最新 `ctx.invest`;`datasets()` 每次读取时现取,不缓存投影。 */
  let liveSeam: InvestSeamLike | undefined;
  const datasetsOf = (): readonly DatasetInfo[] => {
    try {
      // `ctx.get` 优先:服务被替换时它才是最新的;`liveSeam` 只是没有 get 的宿主的退路。
      const seam = asInvestSeam(ctx.get?.('invest')) ?? liveSeam;
      const list = seam?.datasets?.();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };

  const scenesOf = (): readonly SceneInfo[] => {
    try {
      const seam = asInvestSeam(ctx.get?.('invest')) ?? liveSeam;
      const list = seam?.scenes?.();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };

  const service = createHomeCardsService({
    db,
    registry,
    datasets: datasetsOf,
    scenes: scenesOf,
    warn: (message) => log.warn(message),
  });

  const rankingCatalog = createHomeRankingCatalog({ warn: (message) => log.warn(message) });
  const rankingsService = createHomeRankingsService({
    catalog: rankingCatalog,
    datasets: datasetsOf,
    scenes: scenesOf,
    warn: (message) => log.warn(message),
  });

  /*
   * 发现页的卡片由首页自己画（组件在 `client/discover/cards/`），数据仍由 provider 的
   * dataset 或场景供：换源只换绑定，不换卡片。有 seed 的卡不重复写标题与说明 ——
   * 注册项缺这两项时按 seed 的文案合成（见 `host/catalog.ts` 的 `mergeEntry`）。
   *
   * 「人气榜」订阅的是榜单面那条已有双源的场景（同花顺 + 东财），不再另开一张
   * `hot-rank` 卡：同一个概念只该有一个 local，来源差异交给场景。
   */
  const disposeHomeCards = [
    service.register(ctx, {
      local: 'today',
      dataset: { id: 'eastmoney:headlines', scene: 'home:today', params: { limit: 10 } },
      target: { kind: 'detail' },
    }),
    service.register(ctx, {
      local: 'hot',
      name: { zh: '热榜', en: 'Hot list' },
      description: { zh: '按人气排名的 A 股日榜', en: 'Daily A-share popularity ranking' },
      defaultOrder: 11,
      dataset: { id: 'ths:hot-list', scene: 'home:ranking:dsh-invest-home.ths-hot', params: { limit: 10, period: 'day' } },
    }),
    service.register(ctx, {
      local: 'hot-stocks',
      dataset: { id: 'eastmoney:hot-stocks', scene: 'home:hot-stocks' },
      target: { kind: 'detail' },
    }),
    service.register(ctx, {
      local: 'hot-sectors',
      dataset: { id: 'eastmoney:hot-sectors', scene: 'home:hot-sectors' },
      target: { kind: 'detail' },
    }),
    service.register(ctx, {
      local: 'limit-up',
      dataset: { id: 'eastmoney:limit-up', scene: 'home:limit-up' },
      target: { kind: 'detail' },
    }),
    service.register(ctx, {
      local: 'capital-flow',
      dataset: { id: 'eastmoney:capital-flow', scene: 'home:capital-flow', params: { limit: 20 } },
      target: { kind: 'detail' },
    }),
    service.register(ctx, {
      local: 'calendar',
      dataset: { id: 'eastmoney:calendar', scene: 'home:calendar', params: { limit: 20 } },
      target: { kind: 'detail' },
    }),
    service.register(ctx, {
      local: 'turnover',
      dataset: { id: 'tencent:turnover', scene: 'home:turnover', params: { limit: 30 } },
      target: { kind: 'detail' },
    }),
    service.register(ctx, {
      local: 'global',
      dataset: { id: 'sina:global', scene: 'market:global' },
      target: { kind: 'detail' },
    }),
  ];

  ctx.effect(() => () => {
    // 先摘注册表与首页自己的卡片(它们会通知一遍),再关库:反过来会让最后一次通知读到已释放的 DB。
    liveSeam = undefined;
    controlDataset = false;
    for (const dispose of disposeHomeCards.reverse()) {
      try {
        dispose();
      } catch {
        // 注册表已经释放时撤销是空操作;卸载路径上抛错会连累同一 fiber 的其它清理。
      }
    }
    registry.dispose();
    rankingCatalog.dispose();
    db.dispose();
  }, 'dsh-invest-home: lifecycle');

  if (typeof ctx.provide !== 'function') {
    log.warn('ctx.provide 不可用,investHomeCards 未提供(其它 host 插件拿不到卡片服务)。');
  } else {
    try {
      ctx.provide('investHomeCards', service);
    } catch (error) {
      log.warn(`investHomeCards 未提供(可能已被提供):${describeError(error)}`);
    }
    try {
      ctx.provide('investHomeRankings', rankingsService);
    } catch (error) {
      log.warn(`investHomeRankings 未提供(可能已被提供):${describeError(error)}`);
    }
  }

  if (typeof ctx.inject !== 'function') {
    log.warn('ctx.inject 不可用:布局控制 dataset / 写路由 / 卡片动作都未注册(首页可用默认布局)。');
    return;
  }

  ctx.inject(['invest'], (injected) => {
    const seam = asInvestSeam(injected.get('invest'));
    if (seam === undefined) {
      log.warn('invest 未就绪,布局控制 dataset 未注册(页面退回默认布局)。');
      return;
    }
    liveSeam = seam;
    if (typeof seam.provideDataset !== 'function') {
      log.warn('invest 没有 provideDataset,布局控制 dataset 未注册(页面退回默认布局)。');
      return;
    }
    const disposers: Array<() => void> = [];
    let layoutDispose: (() => void) | undefined;
    try {
      layoutDispose = seam.provideDataset(createLayoutDataset(service, { warn: (message) => log.warn(message) })) ?? undefined;
      controlDataset = true;
      log.info('已注册控制 dataset dsh-invest-home:layout');
    } catch (error) {
      // 同 id 已注册(重挂/HMR):只告警,布局仍然能读 —— 页面只是收不到这一条推送。
      log.warn(`布局控制 dataset 未注册(可能已被注册):${describeError(error)}`);
    }
    try {
      const dispose = seam.provideDataset(createRankingDataset(rankingsService));
      if (typeof dispose === 'function') disposers.push(dispose);
      log.info('已注册控制 dataset dsh-invest-home:rankings');
    } catch (error) {
      log.warn(`榜单控制 dataset 未注册(可能已被注册):${describeError(error)}`);
    }
    if (typeof seam.provideScene === 'function') {
      for (const scene of [...HOME_CARD_SCENES, ...rankingScenes()]) {
        try {
          const dispose = seam.provideScene(scene);
          if (typeof dispose === 'function') disposers.push(dispose);
        } catch (error) {
          log.warn(`场景 ${scene.id} 注册失败:${describeError(error)}`);
        }
      }
    }
    if (typeof seam.provideSceneBinding === 'function') {
      for (const entry of HOME_RANKING_SEED) {
        if (entry.dataset.scene === undefined) continue;
        try {
          const dispose = seam.provideSceneBinding({
            scene: entry.dataset.scene,
            sceneVersion: RANKING_SCENE_VERSION,
            source: entry.dataset.id,
            plugin: entry.provider ?? name,
          });
          if (typeof dispose === 'function') disposers.push(dispose);
        } catch (error) {
          log.warn(`榜单场景 ${entry.dataset.scene} 的默认绑定失败:${describeError(error)}`);
        }
      }
    }
    return () => {
      // 注入 fiber 重载/卸载:健康面要立刻改口说「没有控制 dataset」。
      controlDataset = false;
      if (typeof layoutDispose === 'function') layoutDispose();
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          /* 已清理 */
        }
      }
    };
  });

  ctx.inject(['webServer'], (injected) => {
    const webServer = injected.get('webServer') as WebServerLike | undefined;
    if (webServer === undefined || typeof webServer.register !== 'function') {
      log.warn('webServer 未就绪,布局写路由未注册(界面只能读,不能保存)。');
      return;
    }
    try {
      const dispose = webServer.register({
        kind: 'prefix',
        path: HOME_ROUTE_PREFIX,
        auth: 'required',
        /*
         * 前缀路由**必须答满**:webServer 不看返回值,谁都不写响应就是挂住连接。
         * `handleHomeRoute` 已经认领整段前缀;这里再兜一次,覆盖「载体把前缀剥掉、
         * 交给我们一条相对路径」的形态(那种路径在它眼里是前缀之外的)。
         */
        handler: async (req, res) => {
          const handled = await handleHomeRoute(req, res, {
            service,
            dbFile,
            controlDataset,
            warn: (message) => log.warn(message),
          });
          if (!handled) writeHomeNotFound(req, res);
          return handled;
        },
      });
      log.info(`已注册 ${HOME_ROUTE_PREFIX}/*`);
      return typeof dispose === 'function' ? dispose : undefined;
    } catch (error) {
      log.warn(`布局写路由未注册(可能已被注册):${describeError(error)}`);
      return;
    }
  });

  ctx.inject(['investActions'], (injected) => {
    const actionsRegistry = injected.get('investActions') as ActionRegistry | undefined;
    if (actionsRegistry === undefined || typeof actionsRegistry.register !== 'function') {
      log.warn('investActions 未就绪,home.cards.* 动作未注册(界面不受影响)。');
      return;
    }
    try {
      const dispose = registerHomeCardActions(actionsRegistry, service);
      log.info('已注册 home.cards.list / set / reset 宿主动作');
      return dispose;
    } catch (error) {
      log.warn(`home.cards.* 动作注册失败(可能已被注册):${describeError(error)}`);
      return;
    }
  });

  /*
   * 依赖晚到时 `ctx.inject` 只是挂着,回调永远不会执行 —— 没有地方可以报「它一直没来」。
   * 所以在装配点采样一次(只在有 `ctx.get` 的宿主上),把它记成一句「尚未就绪」:真的
   * 没装是诊断,晚到也只是多一句无害的话(注入到位后仍会自动注册)。
   */
  if (typeof ctx.get === 'function') {
    for (const [dep, what] of [
      ['invest', '布局控制 dataset'],
      ['webServer', '布局写路由'],
      ['investActions', 'home.cards.* 动作'],
    ] as const) {
      let present: unknown;
      try {
        present = ctx.get(dep);
      } catch {
        present = undefined;
      }
      if (present === undefined || present === null) {
        log.warn(`${dep} 尚未就绪,${what}会在它到位后自动注册。`);
      }
    }
  }
}
