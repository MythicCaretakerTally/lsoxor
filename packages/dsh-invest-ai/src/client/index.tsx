// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:把 Token Plan 挂进「我的」,并注册详情页。
 *
 * 不新开一级 nav tab —— 这是「我的」的二级页。条目只携带描述符,页面 kind 由
 * `ctx.invest.pages.register` 注册;两者都在本包,dsh-invest-me 只负责读账本。
 *
 * @module dsh-invest-ai/client
 */

import { createElement, type ComponentType, type ReactNode } from 'react';
import { KeyRound } from 'lucide-react';
import type { PageRenderProps } from 'dsh-invest/client/service';
import { createTokenPlanPage } from './components/page.tsx';
import { createTokenPlanAccount } from './account.tsx';
import { createTokenPlanApi } from './api.ts';
import {
  DICT_EN,
  DICT_ZH,
  NAMESPACE,
  boundTranslate,
  createLocaleSource,
  localeIdOf,
  translateWith,
} from './i18n.ts';
import { effectiveRemaining, failureText, formatQuota } from './format.ts';
import { TokenPlanStore, type TokenPlanSnapshot } from './store.ts';
import { ensureAiStyles } from './styles.ts';
import { investHomeOf, localeFaceOf, pagesOf, slotsOf } from './services.ts';
import type { ClientCtx, PagesFace, SlotsLike } from './types.ts';

/** 插件名。 */
export const name = 'dsh-invest-ai';

/** 静态依赖:只有外壳核心服务。 */
export const inject = ['slots'];

/** 页面 kind。 */
export const TOKEN_PLAN_PAGE_KIND = 'me:token-plan';

/** 「我的」条目席位名(契约来自 dsh-invest-me/entries)。 */
const ME_ITEMS_SLOT = 'dsh-invest-me.items';

/** 条目描述符在组件上的键(契约来自 dsh-invest-me/entries)。 */
const ME_ENTRY_TAG = 'dshInvestMeEntry' as const;

/** 已经挂过本插件的宿主。 */
const mountedHosts = new WeakSet<object>();

/** 本包自己的条目描述符(与 dsh-invest-me 的公开形状一致)。 */
interface MeEntryDescriptor {
  readonly title: string | (() => string);
  readonly icon?: (size: number) => ReactNode;
  readonly status?: {
    read(): { readonly text: string; readonly tone?: 'default' | 'accent' | 'warn' | 'alert' } | undefined;
    subscribe?(listener: () => void): () => void;
  };
  readonly target:
    | { readonly kind: 'page'; readonly pageKind: string; readonly params?: Readonly<Record<string, unknown>>; readonly title?: string | (() => string) }
    | { readonly kind: 'nav'; readonly navId: string }
    | { readonly kind: 'plugin'; readonly packageName: string };
  readonly order?: number;
}

/** 带描述符的条目组件。 */
type TaggedEntry = ComponentType<Record<string, never>> & { readonly [ME_ENTRY_TAG]?: MeEntryDescriptor };

/** 造一个只携带描述符、不画东西的组件。 */
function entryComponent(descriptor: MeEntryDescriptor): TaggedEntry {
  const component = (() => null) as TaggedEntry & { [ME_ENTRY_TAG]?: MeEntryDescriptor };
  component[ME_ENTRY_TAG] = descriptor;
  return component;
}

/** 读 options.id / options.key,做二次挂载守卫。 */
function entrySeated(slots: SlotsLike, id: string): boolean {
  try {
    const entries = slots.entries?.(ME_ITEMS_SLOT);
    if (!Array.isArray(entries)) return false;
    return entries.some((entry) => {
      if (typeof entry !== 'object' || entry === null) return false;
      const options = (entry as { options?: unknown }).options;
      if (typeof options !== 'object' || options === null) return false;
      const record = options as { id?: unknown; key?: unknown };
      return record.id === id || record.key === id;
    });
  } catch {
    return false;
  }
}

/** 快照 → 一行状态。 */
function entryStatus(
  snapshot: TokenPlanSnapshot,
  t: (key: string, params?: Record<string, string | number>) => string,
): { readonly text: string; readonly tone: 'default' | 'warn' } | undefined {
  const status = snapshot.value;
  if (snapshot.status === 'loading' && status.endpoints.baseUrl === '') {
    return { text: t('entry.loading'), tone: 'default' };
  }
  if (snapshot.status === 'error' && !status.loggedIn) return { text: t('entry.failed'), tone: 'warn' };
  if (!status.loggedIn) return { text: t('entry.loggedOut'), tone: 'default' };
  if (status.error?.code === 'auth') return { text: t('entry.loggedOut'), tone: 'warn' };
  const balance = status.balance;
  if (balance === undefined) return { text: t('entry.failed'), tone: 'warn' };
  if (status.models.count === 0) return { text: t('entry.noModels'), tone: 'warn' };
  const remaining = formatQuota(balance.remainingQuota, balance, t);
  const used = formatQuota(status.subscription?.amountUsed ?? balance.usedQuota, balance, t);
  const effective = effectiveRemaining(status);
  const reason = status.lastFailure === undefined ? undefined : failureText(t, status.lastFailure.code);
  if (effective !== 'unlimited' && effective <= 0) {
    return { text: t('entry.low'), tone: 'warn' };
  }
  const base = status.subscription === undefined
    ? t('entry.statusLifetime', { remaining, used })
    : t('entry.status', { remaining, used });
  return {
    text: reason === undefined ? base : `${base} · ${t('entry.lastFailure', { reason })}`,
    tone: reason === undefined ? 'default' : 'warn',
  };
}

/**
 * 插件入口。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: ClientCtx): void {
  const slots = slotsOf(ctx);
  if (slots === undefined) return;
  if (mountedHosts.has(slots)) return;
  mountedHosts.add(slots);
  ensureAiStyles();

  const localeSource = createLocaleSource();
  const store = new TokenPlanStore(createTokenPlanApi());
  store.start();

  try {
    ctx.effect(() => () => {
      store.dispose();
      mountedHosts.delete(slots);
    }, 'dsh-invest-ai: client runtime');
  } catch {
    /* 没有 effect 的替身宿主:不影响页面注册 */
  }

  /*
   * 首页账号:本包提供登录协议,首页只画头像与账号弹层。
   * 首页缺席时只是少这一个入口,页面与「我的」行照常。
   */
  ctx.inject?.(['investHome'], (injected) => {
    const registry = investHomeOf(injected.get('investHome'));
    if (registry === undefined) return;
    let dispose: (() => void) | undefined;
    try {
      dispose = registry.registerAccount(createTokenPlanAccount({ store, localeSource }));
    } catch {
      return;
    }
    return () => {
      try {
        dispose?.();
      } catch {
        /* 已清理 */
      }
    };
  });

  // 语言面可能晚到;先注册字典再持有它。
  ctx.inject?.(['locale'], (injected) => {
    const face = localeFaceOf(injected.get('locale'));
    if (face === undefined) return;
    localeSource.set(face);
    const dispose = face.register(NAMESPACE, { zh: DICT_ZH, en: DICT_EN });
    return () => {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
      localeSource.set(undefined);
    };
  });

  /** 「我的」条目:页面 kind 已注册时才登记,避免出现点了没有去处的行。 */
  const registerEntry = (): (() => void) | undefined => {
    try {
      return slots.inject(ME_ITEMS_SLOT, () => {
        if (entrySeated(slots, 'token-plan')) return undefined;
        const component = entryComponent({
          title: () => translateWith(localeSource, 'entry.title'),
          icon: (size: number) => createElement(KeyRound, { size, strokeWidth: 1.75, 'aria-hidden': 'true' }),
          status: {
            read: () => entryStatus(
              store.getSnapshot(),
              (key, params) => boundTranslate(localeSource.getSnapshot())(key, params),
            ),
            subscribe: store.subscribe,
          },
          target: {
            kind: 'page',
            pageKind: TOKEN_PLAN_PAGE_KIND,
            params: {},
            title: () => translateWith(localeSource, 'entry.title'),
          },
        });
        try {
          return slots.register({
            name: ME_ITEMS_SLOT,
            id: 'token-plan',
            order: 15,
            label: () => translateWith(localeSource, 'entry.title'),
          }, component);
        } catch {
          return undefined;
        }
      });
    } catch {
      return undefined;
    }
  };

  // 页面栈由 core 提供;页面与「我的」条目一起登记,条目才有去处。
  ctx.inject?.(['invest'], (injected) => {
    const pages: PagesFace | undefined = pagesOf(injected.get('invest'));
    if (pages === undefined) return;
    const disposers: Array<() => void> = [];
    let registered = false;
    try {
      registered = pages.registration?.(TOKEN_PLAN_PAGE_KIND) !== undefined;
      if (!registered) {
        disposers.push(pages.register({
          kind: TOKEN_PLAN_PAGE_KIND,
          title: () => translateWith(localeSource, 'page.title'),
          component: createTokenPlanPage(store, localeSource),
        }));
        registered = true;
      }
    } catch {
      /* 页面已由另一次挂载注册 */
    }
    if (registered) {
      const disposeEntry = registerEntry();
      if (disposeEntry !== undefined) disposers.push(disposeEntry);
    }
    return () => {
      for (const dispose of disposers.splice(0).reverse()) {
        try { dispose(); } catch { /* 已清理 */ }
      }
    };
  });
}

export { failureText, localeIdOf };
export type { PageRenderProps };
