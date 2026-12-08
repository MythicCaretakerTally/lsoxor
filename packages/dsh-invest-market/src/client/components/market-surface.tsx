/**
 * 行情页的壳：页头（hero）+ 粘滞分类条 + 翻页轨道 + 懒挂载的分类页。
 *
 * 布局与 `dsh-invest-home` 同源：根节点是唯一纵向滚动容器，滚动只写
 * `--market-scroll` / `--market-fade` / `data-scrolled`（见 `scroll.ts`），页头据此做
 * 视差与淡出；分类条粘在顶部；横向翻页由 `Pager` 的手势层接管。这里不订阅业务
 * dataset —— 每个分类页自己订阅，壳只额外拿 `market:a-share-indices` 场景一条来
 * 回答「A 股现在是什么时段」。
 *
 * ## 懒挂载
 *
 * 面板外壳永远渲染（track 位移与 aria 关系靠它），内容只挂「已访问 ∪ 相邻」：
 * 相邻是为了拖动时看得见下一屏，已访问是为了切回来不丢状态。非当前页 `inert`
 * + `aria-hidden`，焦点与读屏都不会落进去。
 *
 * ## 隐藏页不订阅
 *
 * 留在树上的分类页通过 `MarketVisibilityContext` 拿到「不可见」：其中的
 * `useDataset` 退订并保留最后一帧，不再跟着推帧重渲染；切回来时重新订阅。
 * 整页被藏起来（文档后台、侧栏收起）同样按不可见处理。
 *
 * @module dsh-invest-market/client/components/market-surface
 */

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type UIEvent as ReactUIEvent,
} from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { MARKET_CATEGORIES } from '../categories.tsx';
import { DEFAULT_CATEGORY_ID } from '../category-meta.ts';
import type { LocaleSource, Translate } from '../i18n.ts';
import type { IndexQuotesPayload } from '../market-data.ts';
import { isMarketStatus, resolveMarketPhase } from '../market-phase.ts';
import { SCENE_A_SHARE_INDICES } from '../../shared/scenes.ts';
import { applyScroll, scrollTopOf } from '../scroll.ts';
import { MarketSearchButton } from './search-button.tsx';
import type {
  MarketCategory,
  MarketCategoryId,
  MarketTabProps,
  OpenInstrumentTarget,
} from '../types.ts';
import { useDataset } from '../use-dataset.ts';
import { MarketVisibilityContext, useDocumentVisible, useElementVisible } from '../visibility.ts';
import { Pager } from './pager.tsx';
import { MarketTabStrip } from './tab-strip.tsx';
import { useLocale } from './modules/shared.tsx';

/** 页面 props。 */
export interface MarketSurfaceProps {
  /** 浏览器数据面（只有推送）。 */
  readonly data: InvestDataApi;
  /** 语言面；晚到时页面自己重渲染。 */
  readonly localeSource: LocaleSource;
  /** 核心命名空间的翻译（头部搜索面板的文案都在核心字典）；缺席时退回语言面。 */
  readonly symbolT?: Translate;
  /** 整页都没有数据时的「让引导看看数据源」。 */
  readonly onRestartGuide?: () => void;
  /** 快照缓存；缺省用页面级单例，测试注入内存替身。 */
  /** 时钟（测试注入）；缺省 `Date.now`。 */
  readonly now?: () => number;
  /** 打开标的详情；缺省时卡片/行不可点（没有详情能力的旧宿主）。 */
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}

/** 两个 DOM id 的构造器（aria 关系与面板一一对应）。 */
function domId(base: string, part: string): string {
  return `${base}-${part}`;
}

/** 一个分类面板的入参。 */
interface PanelProps {
  readonly category: MarketCategory;
  readonly page: MarketTabProps;
  readonly visible: boolean;
}

/**
 * 不可见的面板不重渲染：壳会跟着当前页重渲染，但隐藏页的整棵表格没有理由
 * 跟着重画。隐藏期间变了的 prop 在它重新可见时一次生效。
 */
function samePanel(prev: PanelProps, next: PanelProps): boolean {
  if (prev.category !== next.category || prev.visible !== next.visible) return false;
  const a = prev.page;
  const b = next.page;
  if (a.data !== b.data || a.localeSource !== b.localeSource) return false;
  if (!prev.visible) return true;
  return a.nonce === b.nonce
    && a.activeId === b.activeId
    && a.selectTab === b.selectTab
    && a.categories === b.categories
    && a.onOpenInstrument === b.onOpenInstrument
    && a.onRestartGuide === b.onRestartGuide
    && a.now === b.now;
}

/** 一个分类面板：可见性按 context 往下给，隐藏时跳过重渲染。 */
const CategoryPanel = memo(function CategoryPanel(props: PanelProps): ReactElement {
  const Component = props.category.component;
  return (
    <MarketVisibilityContext.Provider value={props.visible}>
      <Component {...props.page} />
    </MarketVisibilityContext.Provider>
  );
}, samePanel);

/**
 * 行情页。
 * @param props - 数据面、语言面、缓存与时钟。
 * @returns 页面。
 */
export function MarketSurface(props: MarketSurfaceProps): ReactNode {
  const { data, localeSource } = props;
  const now = props.now ?? (() => Date.now());
  const { t } = useLocale(localeSource);
  const rootRef = useRef<HTMLElement | null>(null);
  const base = useId().replace(/:/g, '');

  const categories: readonly MarketCategory[] = MARKET_CATEGORIES;
  const [activeId, setActiveId] = useState<MarketCategoryId>(DEFAULT_CATEGORY_ID);
  const [visited, setVisited] = useState<ReadonlySet<MarketCategoryId>>(() => new Set<MarketCategoryId>());
  /*
   * 页头不再提供「刷新」入口：每个分区自己带重试，切回来也会重新订阅。
   * nonce 保留给分类页的 `useDataset` 依赖（恒为 0）。
   */
  const nonce = 0;

  const activeIndex = Math.max(0, categories.findIndex((one) => one.id === activeId));

  /*
   * 壳只订阅一条指数：页头的「交易中 / 已收盘」是 A 股时段，用户最先看的就是它。
   * A 股分类页会再订阅同一条，核心的数据层按 key 去重，不会打两次上游。
   * 整页被藏起来（文档后台、侧栏收起）时这条也暂停，页头没人看。
   */
  const rootVisible = useElementVisible(rootRef);
  const docVisible = useDocumentVisible();
  const pageVisible = rootVisible && docVisible;
  const indices = useDataset<IndexQuotesPayload>(
    data,
    SCENE_A_SHARE_INDICES,
    undefined,
    nonce,
    { scene: true, visible: pageVisible },
  );
  const reported = indices.status === 'ready' ? indices.value.marketStatus : undefined;
  const phase = resolveMarketPhase(isMarketStatus(reported) ? reported : undefined, now());

  useLayoutEffect(() => {
    setVisited((previous) => (previous.has(activeId) ? previous : new Set(previous).add(activeId)));
  }, [activeId]);

  const isMounted = (index: number, id: MarketCategoryId): boolean =>
    Math.abs(index - activeIndex) <= 1 || visited.has(id);

  const idOf = useCallback((index: number): string => domId(base, `tab-${index}`), [base]);
  const panelIdOf = useCallback((index: number): string => domId(base, `panel-${index}`), [base]);

  /** 切页时回到顶部：否则新 tab 的第一屏会落在被上一页滚过的位置。 */
  const resetScroll = useCallback((): void => {
    const node = rootRef.current;
    if (node === null) return;
    node.scrollTop = 0;
    applyScroll(node, scrollTopOf(node));
  }, []);

  const selectTab = useCallback((id: MarketCategoryId): void => {
    setActiveId(id);
    resetScroll();
  }, [resetScroll]);

  const shift = useCallback((direction: -1 | 1): void => {
    const next = categories[activeIndex + direction];
    if (next === undefined) return;
    selectTab(next.id);
  }, [activeIndex, categories, selectTab]);

  // 首帧同步一次滚动变量：浏览器恢复滚动位置时不会先发一次 scroll。
  useEffect(() => {
    const node = rootRef.current;
    if (node !== null) applyScroll(node, scrollTopOf(node));
  }, []);

  const onScroll = useCallback((event: ReactUIEvent<HTMLElement>): void => {
    applyScroll(event.currentTarget, scrollTopOf(event.currentTarget));
  }, []);

  return (
    <main
      ref={rootRef}
      className="dsh-invest-market-root"
      aria-label={t('page.title')}
      data-testid="market-root"
      data-scrolled="false"
      data-category={activeId}
      onScroll={onScroll}
    >
      <header className="dsh-invest-market-hero">
        <div className="dsh-invest-market-hero-inner">
          <div className="dsh-invest-market-heading">
            <h2 className="dsh-invest-market-title">{t('page.title')}</h2>
            <span className={`dsh-invest-market-status is-${phase}`}>
              <span className="dsh-invest-market-status-dot" aria-hidden="true" />
              {t(`status.${phase}`)}
            </span>
          </div>
          <MarketSearchButton
            t={t}
            localeSource={localeSource}
            {...(props.symbolT === undefined ? {} : { symbolT: props.symbolT })}
            {...(props.onOpenInstrument === undefined ? {} : { onOpenInstrument: props.onOpenInstrument })}
          />
          {/* 右侧留一格空白，搜索按钮才会落在页头正中。 */}
          <div className="dsh-invest-market-hero-spacer" aria-hidden="true" />
        </div>
      </header>

      <MarketTabStrip
        categories={categories}
        activeId={activeId}
        onSelect={selectTab}
        label={t('tabs.label')}
        titleOf={(category) => t(category.titleKey)}
        idOf={idOf}
        panelIdOf={panelIdOf}
      />

      <Pager index={activeIndex} count={categories.length} onShift={shift}>
        {categories.map((category, index) => {
          const current = category.id === activeId;
          const pageProps: MarketTabProps = {
            data,
            localeSource,
            nonce,
            active: current,
            activeId,
            categories,
            selectTab,
            ...(props.onOpenInstrument === undefined ? {} : { onOpenInstrument: props.onOpenInstrument }),
            ...(props.onRestartGuide === undefined ? {} : { onRestartGuide: props.onRestartGuide }),
            ...(props.now === undefined ? {} : { now: props.now }),
          };
          return (
            <div
              key={category.id}
              id={panelIdOf(index)}
              role="tabpanel"
              aria-labelledby={idOf(index)}
              className="dsh-invest-market-panel"
              data-category={category.id}
              aria-hidden={current ? undefined : true}
              tabIndex={current ? 0 : -1}
              ref={(node: HTMLDivElement | null): void => {
                if (node !== null) node.inert = !current;
              }}
            >
              {isMounted(index, category.id) ? (
                <CategoryPanel category={category} page={pageProps} visible={current && pageVisible} />
              ) : null}
            </div>
          );
        })}
      </Pager>

    </main>
  );
}
