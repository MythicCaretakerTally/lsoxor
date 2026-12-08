/**
 * 浏览器半入口:向 dsh-invest **首页**注入两个社交 tab(`dsh-invest-home.tabs` 席位)
 * —— 关注(order 10)/ 推荐(20);发现、热榜、今天炒什么与卡片详情都由首页内建。
 *
 * 首页账号由 `dsh-invest-ai` 提供,本包不再注册登录协议;`/dsh-invest-viben/*`
 * 的 OAuth 与 session 路由仍留给 host 级调用。
 *
 * 所有宿主服务都是动态注入:缺 `investHome` 只少默认 tab 提名,不会让插件 pending
 * 挡住整条客户端启动链。静态 `inject` 只有 `slots`(外壳核心服务)。
 *
 * @module dsh-invest-provider-viben/client
 */

import type { ReactElement } from 'react';
import type {
  HomeTabsSlotName,
  InvestHomeTabProps,
} from 'dsh-invest-home/client/service';
import { createVibenApi } from './api.ts';
import { makeFeedPanel } from './feed-panel.tsx';
import { createLocaleSource, DICT_EN, DICT_ZH, translateWith, type LocaleSource } from './i18n.ts';
import { ensureStyles } from './styles.ts';
import type { ClientCtx, SlotsLike } from './types.ts';
import { LOG_PREFIX, PLUGIN_NAME } from '../shared/descriptor.ts';

/** Cordis 插件名。 */
export const name = PLUGIN_NAME;

/** 静态依赖:只有外壳核心服务。 */
export const inject = ['slots'];

/**
 * 首页 tablist 席位名。
 *
 * 类型来自首页的公开契约;写成字面量是刻意的 —— 本包**不** value-import 首页
 * (那会把首页的整份浏览器半打进本产物)。名字对不上时 typecheck 会红。
 */
const HOME_TABS_SLOT: HomeTabsSlotName = 'dsh-invest-home.tabs';

/** 已经挂过本插件的宿主(同一页的第二次挂载不再重复注册 tab)。 */
const mountedHosts = new WeakSet<object>();

/** 把未知值收窄成普通对象(数组不算)。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 取席位面。 */
function slotsOf(ctx: ClientCtx): SlotsLike | undefined {
  const slots = ctx.slots;
  if (slots === undefined) return undefined;
  if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return undefined;
  return slots;
}

/** 首页「初始 tab 提名」的最小面(老首页缺席时只是退回第一项)。 */
interface DefaultTabNominee {
  setDefaultTab?(id: string): () => void;
}

/** 取首页的 tab 提名面。 */
function defaultTabOf(value: unknown): DefaultTabNominee | undefined {
  const face = asRecord(value);
  if (face === null || typeof face['setDefaultTab'] !== 'function') return undefined;
  return value as DefaultTabNominee;
}

/** 两个社交 tab 的静态描述(发现 / 热榜由首页内建,不在这里注册)。 */
const TAB_SPECS = [
  { id: 'following', order: 10, titleKey: 'tab.following', kind: 'following' },
  { id: 'recommended', order: 20, titleKey: 'tab.recommended', kind: 'recommended' },
] as const;

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: ClientCtx): void {
  ensureStyles();
  const slots = slotsOf(ctx);
  if (slots === undefined) {
    console.warn(`${LOG_PREFIX} slots 形状不符,首页 tab 未注入。`);
    return;
  }
  if (mountedHosts.has(slots)) {
    console.info(`${LOG_PREFIX} 本页已挂载过本插件,跳过重复注册。`);
    return;
  }
  if (typeof ctx.inject !== 'function') {
    console.warn(`${LOG_PREFIX} ctx.inject 不可用,首页 tab 未注入。`);
    return;
  }
  mountedHosts.add(slots);
  ctx.effect(() => () => { mountedHosts.delete(slots); }, 'dsh-invest-provider-viben: mount guard');

  const localeSource: LocaleSource = createLocaleSource();
  const api = createVibenApi();
  const warn = (message: string): void => { console.warn(`${LOG_PREFIX} ${message}`); };

  // 语言:注册字典 + 把服务面交给面板。缺了走本地默认语言。
  ctx.inject(['locale'], (injected) => {
    const face = asRecord(injected.get('locale'));
    if (face === null || typeof face['register'] !== 'function' || typeof face['bind'] !== 'function'
      || typeof face['getSnapshot'] !== 'function' || typeof face['subscribe'] !== 'function') {
      console.warn(`${LOG_PREFIX} locale 形状不符,面板回退默认语言。`);
      return;
    }
    const service = face as unknown as Parameters<LocaleSource['set']>[0];
    localeSource.set(service);
    let disposeDictionaries = (): void => { /* 未注册成功时无事可撤 */ };
    try {
      disposeDictionaries = (face['register'] as (ns: string, dicts: Record<string, Record<string, string>>) => () => void)(
        PLUGIN_NAME,
        { zh: DICT_ZH, en: DICT_EN },
      );
    } catch (error) {
      console.warn(`${LOG_PREFIX} 字典注册被拒(面板回退默认语言):${String(error)}`);
    }
    return () => {
      localeSource.set(undefined);
      disposeDictionaries();
    };
  });

  /*
   * 默认落在「发现」:匿名时「关注」只有登录引导,没有一个可读的内容入口。
   * 首页不认识 tab 名,所以由提供方提名;这个方法缺席的老首页只是退回第一项。
   */
  ctx.inject(['investHome'], (injected) => {
    const registry = defaultTabOf(injected.get('investHome'));
    if (registry?.setDefaultTab === undefined) return;
    try {
      const dispose = registry.setDefaultTab('discover');
      console.info(`${LOG_PREFIX} 默认 tab 提名 = discover。`);
      return () => {
        try {
          dispose();
        } catch {
          /* 已清理 */
        }
      };
    } catch (error) {
      console.warn(`${LOG_PREFIX} 默认 tab 提名被拒:${error instanceof Error ? error.message : String(error)}`);
      return;
    }
  });

  /*
   * 两个社交 tab。注册要在核心声明席位之后才生效,所以走 `slots.inject`:席位没声明
   * 时它会等,声明之后自动跑;插件卸载时这里也跟着撤。
   */
  ctx.effect(() => slots.inject(HOME_TABS_SLOT, () => {
    const disposers: Array<() => void> = [];
    for (const spec of TAB_SPECS) {
      const component = makeFeedPanel({ api, kind: spec.kind, localeSource });
      const label = (): string => translateWith(localeSource, spec.titleKey);
      try {
        disposers.push(slots.register({
          name: HOME_TABS_SLOT,
          id: spec.id,
          order: spec.order,
          label,
        }, component as (props: InvestHomeTabProps) => ReactElement));
      } catch (error) {
        warn(`tab '${spec.id}' 注册失败:${error instanceof Error ? error.message : String(error)}`);
      }
    }
    console.info(`${LOG_PREFIX} 已注入 ${disposers.length}/${TAB_SPECS.length} 个首页 tab。`);
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          /* 已清理 */
        }
      }
    };
  }), 'dsh-invest-provider-viben: home tabs');

  /*
   * 预取相邻 tab:发现是默认页,推荐是左滑一格就到的地方。先让 host 的本地缓存和
   * 浏览器短缓存热起来,切 tab 时就不用再等一轮网络。
   */
  const preloadTimer = setTimeout(() => { api.preload(); }, 0);
  ctx.effect(() => () => clearTimeout(preloadTimer), 'dsh-invest-provider-viben: preload');
}

export type { InvestHomeTabProps };
