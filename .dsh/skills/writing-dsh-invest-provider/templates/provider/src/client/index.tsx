// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口样例：首页 tab + 首页卡片（组件 + 详情）+ 标的详情 tab。
 *
 * 这个文件夹默认**不参与构建**（`tsconfig.json` 只 include `src` 下的 `.ts`，
 * `scripts/build.mjs` 只有 `src/index.ts` 一个入口）。要真的启用它，按本目录 README
 * 的四步接线；不用的样例删掉。
 *
 * 两条纪律：静态 `inject` 只有 `['slots']`；其它服务一律动态注入 + 形状再证。
 * 规则见 https://docs.dsh-invest.com/page-tabs 。
 */
import { createElement } from 'react';
import type { InvestHomeTabProps } from 'dsh-invest-home/client/service';
import type { InvestWorkbenchServiceLike } from 'dsh-invest/client/service';
import { registerAcmeDetailTab } from './detail-tab.tsx';
import { HotStocksCard, HotStocksDetail } from './home-card.tsx';
import { AcmeTab } from './home-tab.tsx';

export const name = 'dsh-invest-provider-__slug__';

/** 静态依赖：外壳核心服务。 */
export const inject = ['slots'];

/** 席位名的字面量类型来自首页的公开契约；值只写一次。 */
const HOME_TABS = 'dsh-invest-home.tabs' as const;
const HOME_CARDS = 'dsh-invest-home.cards' as const;
const HOME_CARD_DETAILS = 'dsh-invest-home.card-details' as const;

/** 首页组件 id；必须与宿主半 `src/host/home-card.ts` 里的 `id` 逐字一致。 */
const CARD_ID = '__slug__:hot-stocks';

interface SlotsLike {
  inject(name: string, fn: () => (() => void) | undefined): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries?(name: string): unknown;
}

interface ClientCtx {
  effect(fn: () => (() => void) | void, label?: string): unknown;
  slots?: SlotsLike;
  inject?(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void): unknown;
}

/** 形状再证：服务缺席或形状不符时返回 undefined（旧宿主只是少几块 UI）。 */
function slotsOf(ctx: ClientCtx): SlotsLike | undefined {
  const slots = ctx.slots;
  if (slots === undefined) return undefined;
  if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return undefined;
  return slots;
}

/** 账本里已经坐着这个 id 吗（跨两次挂载去重；失败开放）。 */
function seated(slots: SlotsLike, name: string, id: string): boolean {
  try {
    const entries = slots.entries?.(name);
    if (!Array.isArray(entries)) return false;
    return entries.some((entry) => {
      const options = (entry as { options?: Record<string, unknown> } | undefined)?.options;
      return options?.['id'] === id || options?.['key'] === id;
    });
  } catch {
    return false;
  }
}

/** 浏览器半入口。 */
export function apply(ctx: ClientCtx): void {
  const slots = slotsOf(ctx);
  if (ctx.inject === undefined || slots === undefined) return;

  ctx.inject(['invest'], (injected) => {
    const invest = injected.get('invest') as InvestWorkbenchServiceLike | undefined;
    if (invest === undefined) return;

    // 首页 tab：首页不传数据端口，要取数就把它闭包进组件。
    ctx.effect(() => slots.inject(HOME_TABS, () => {
      if (seated(slots, HOME_TABS, '__slug__:feed')) return undefined;
      try {
        return slots.register({
          name: HOME_TABS,
          id: '__slug__:feed',
          order: 10,
          label: () => '__display_zh__',        // thunk 才跟随语言；真实包用自己的字典
        }, (props: InvestHomeTabProps) => createElement(AcmeTab, { ...props, data: invest.data }));
      } catch {
        return undefined;
      }
    }), '__slug__:home-tab');

    // 卡片组件与详情：id 与宿主半一致，缺一半卡片就不会出现。
    ctx.effect(() => slots.inject(HOME_CARDS, () => {
      if (seated(slots, HOME_CARDS, CARD_ID)) return undefined;
      try {
        return slots.register({ name: HOME_CARDS, id: CARD_ID }, HotStocksCard);
      } catch {
        return undefined;
      }
    }), '__slug__:home-card');

    ctx.effect(() => slots.inject(HOME_CARD_DETAILS, () => {
      if (seated(slots, HOME_CARD_DETAILS, CARD_ID)) return undefined;
      try {
        return slots.register({ name: HOME_CARD_DETAILS, id: CARD_ID }, HotStocksDetail);
      } catch {
        return undefined;
      }
    }), '__slug__:home-card-detail');

    // 标的详情 tab：走核心的插槽注册表（不是宿主 slots，不能用 seated 查）。
    const disposeDetail = registerAcmeDetailTab(invest);
    if (typeof disposeDetail === 'function') ctx.effect(disposeDetail, '__slug__:detail-tab');
  });
}

