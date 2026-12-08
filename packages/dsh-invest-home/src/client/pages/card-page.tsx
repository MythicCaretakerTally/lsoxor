// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `home-card` 页面（D-18）：卡片详情作为宿主页面栈的一页。
 *
 * 外壳只注册这个页面并 `pages.open`；页面自己画 header（`PageHeader`：back + 标题），
 * 焦点/滚动/返回键归 `PageStackView`。这里只负责「按 cardId 取卡 + 取详情组件 + 保持同一份
 * dataset 视图」，把 `HomeCardDetailProps` 拼出来——与 D9 时给详情组件的契约
 * 完全一致，provider 不需要改。
 *
 * @module dsh-invest-home/client/pages/card-page
 */

import { createElement, useMemo, type ComponentType, type ReactNode } from 'react';
import type { InvestDataApi, PageRenderProps } from 'dsh-invest/client/service';
import { HOME_CARD_DETAILS_SLOT } from '../constants.ts';
import { readComponents, useSlotEntries } from '../slots.ts';
import type { SlotsLike } from '../types.ts';
import { useCardData } from '../discover/use-card-data.ts';
import { StatusChip } from '../discover/status-chip.tsx';
import { useHomeLayout } from '../discover/use-layout.ts';
import type { HomeCardDetailProps } from '../discover/detail-props.ts';
import type { HomeCardView, HomeOpenTarget } from '../../shared/cards.ts';
import { PageHeader } from 'dsh-invest/client';

/** `home-card` 页的入口参数。 */
export interface HomeCardPageParams {
  readonly cardId: string;
  /**
   * 卡片的视图快照。
   *
   * 外壳打开详情时把**已经拿到的那一份**传进来:页面自己再订阅一次布局会有
   * 一帧「快照还没到」的窗口,那一帧里页面分不清「卡不存在」和「布局还没到」,
   * 只能画「暂无详情」——打开详情偶尔闪一下这个空态就是这么来的。
   */
  readonly card?: HomeCardView;
}

/** 页面组件需要的环境（外壳在 apply 时闭包进来）。 */
export interface HomeCardPageDeps {
  readonly slots: SlotsLike;
  readonly data: InvestDataApi;
  readonly openInstrument: (target: HomeOpenTarget, template?: string, name?: string) => boolean;
  readonly openPage: (pageId: string) => boolean;
}

/**
 * 造 `home-card` 页面组件。
 * @param deps - 席位面、数据面与离开首页的两个动作。
 * @returns 页面组件（`pages.register({ kind: 'home-card', component })`）。
 */
export function createHomeCardPage(deps: HomeCardPageDeps): (props: PageRenderProps<HomeCardPageParams>) => ReactNode {
  return function HomeCardPage({ params, back, t, locale, sessionId, workspace, sharedId }: PageRenderProps<HomeCardPageParams>): ReactNode {
    const layout = useHomeLayout({ data: deps.data, active: true });
    const card = params.card ?? layout.snapshot?.catalog.find((view) => view.id === params.cardId);
    const detailEntries = useSlotEntries(deps.slots, HOME_CARD_DETAILS_SLOT);
    const details = useMemo(
      () => readComponents(detailEntries) as unknown as ReadonlyMap<string, ComponentType<HomeCardDetailProps>>,
      [detailEntries],
    );
    const Detail = details.get(params.cardId);
    const data = useCardData({
      data: deps.data,
      active: true,
      ...(card?.dataset === undefined ? {} : { dataset: card.dataset }),
      ...(card?.resolved === undefined ? {} : { resolved: card.resolved }),
      ...(card?.minIntervalMs === undefined ? {} : { minIntervalMs: card.minIntervalMs }),
      ...(locale === undefined ? {} : { locale }),
    });

    if (card === undefined) {
      // 兼容只带 cardId 的旧调用方:布局还在路上时说「正在读取」,不假装没有这张卡。
      const text = layout.status === 'loading' ? '正在读取详情…' : '暂无详情';
      return createElement('p', { className: 'dsh-invest-home-page-empty' }, text);
    }
    if (Detail === undefined) {
      return createElement('p', { className: 'dsh-invest-home-page-empty' }, '暂无详情');
    }

    return createElement('div', { className: 'dsh-invest-home-detail', 'data-card-id': params.cardId },
      createElement(PageHeader, {
        title: card.name[locale === 'en' ? 'en' : 'zh'],
        back,
        t,
        actions: createElement(StatusChip, {
          data,
          ...(locale === undefined ? {} : { locale }),
        }),
        ...(sharedId === undefined ? {} : { layoutId: sharedId }),
      }),
      createElement('div', { className: 'dsh-invest-home-detail-body' }, createElement(Detail, {
        card,
        data,
        close: back,
        openInstrument: (target: HomeOpenTarget, template?: string, name?: string): void => {
          void deps.openInstrument(target, template, name);
        },
        openPage: (pageId: string): void => { void deps.openPage(pageId); },
        ...(locale === undefined ? {} : { locale }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(workspace === undefined ? {} : { workspace }),
      })));
  };
}
