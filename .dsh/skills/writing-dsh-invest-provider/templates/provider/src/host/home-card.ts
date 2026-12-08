/**
 * 首页卡片元数据的样例（**宿主半**）。
 *
 * 接线：`ctx.inject(['investHomeCards'], (injected) => ctx.effect(() =>
 * registerHomeCard(injected.get('investHomeCards')), 'acme:home-card'))`。
 * 下一半是浏览器半的组件（`src/client/home-card.tsx`，同一个 id）。
 *
 * 真实包请 `import type { HomeCardRegistration } from 'dsh-invest-home'`；模板不引入
 * 首页依赖（否则最小包要多一个包与一条 tsconfig path），所以这里只重述用到的字段。
 * 规则见 https://docs.dsh-invest.com/page-tabs。
 */
import type { LocalizedText } from 'dsh-invest';

/** 与 `HomeCardTarget` 同形的最小子集。 */
type CardTarget =
  | { readonly kind: 'detail' }
  | { readonly kind: 'instrument'; readonly instrumentId: string; readonly template?: string; readonly name?: string }
  | { readonly kind: 'page'; readonly pageId: string }
  | { readonly kind: 'stack'; readonly pageKind: string; readonly params?: unknown; readonly title?: string | (() => string) };

/** 与 `HomeCardRegistration` 同形的最小子集。 */
export interface HomeCardRegistrationLike {
  readonly id: string;
  readonly board?: 'discover' | 'hotboard';
  readonly name: LocalizedText;
  readonly description: LocalizedText;
  readonly source?: LocalizedText;
  readonly defaultOrder?: number;
  readonly defaultSpan?: 1 | 2;
  readonly dataset?: { readonly id: string; readonly params?: Readonly<Record<string, unknown>> };
  readonly target?: CardTarget;
}

/** 首页宿主服务的最小面。 */
interface HomeCardsFace {
  register(card: HomeCardRegistrationLike): () => void;
}

/** 形状再证：服务缺席或形状不符时返回 undefined（旧宿主只是少一张卡）。 */
function homeCardsOf(value: unknown): HomeCardsFace | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const register = (value as { register?: unknown }).register;
  return typeof register === 'function' ? value as HomeCardsFace : undefined;
}

/** 这张卡的元数据；客户端组件的 id 必须与 `id` 逐字一致。 */
export function hotStocksCard(): HomeCardRegistrationLike {
  return {
    id: '__slug__:hot-stocks',
    name: { zh: '__display_zh__ 热股', en: '__display_en__ hot stocks' },
    description: { zh: '按热度排序', en: 'Ranked by heat' },
    source: { zh: '__display_zh__', en: '__display_en__' },
    defaultSpan: 1,
    // 数据来自本包注册的 dataset；没注册时卡片显示 dataset-missing，不报错。
    dataset: { id: '__slug__:hot-list' },
    target: { kind: 'detail' },
  };
}

/**
 * 注册卡片元数据。
 * @param value - `ctx.investHomeCards`（可能是 undefined）。
 * @returns 撤销函数；服务缺席时是空函数。
 */
export function registerHomeCard(value: unknown): () => void {
  const cards = homeCardsOf(value);
  if (cards === undefined) return () => undefined;
  return cards.register(hotStocksCard());
}
