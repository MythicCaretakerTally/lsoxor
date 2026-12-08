// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 核心四个 tab：盘口 / 资讯 / 公告 / 简况。
 *
 * 它们也走插槽注册表（`core: true`），所以模板可以用 `defaults.tabs` 决定是否
 * 包含、插件可以用 tab filter 隐藏。内容渲染复用 `DetailSectionBody`，与
 * Vela 侧栏面板保持同一套 loading/error/empty 文案。
 *
 * @module dsh-invest/client/instrument/builtin/tabs
 */

import { createElement, type ReactNode } from 'react';
import { DetailSectionBody } from '../../detail-section-body.tsx';
import { BookBody } from '../book-body.tsx';
import type { DetailSection } from '../../../shared/detail.ts';
import type { DetailContext, DetailTabContribution } from '../types.ts';

function CoreTab(ctx: DetailContext, section: DetailSection): ReactNode {
  return createElement(DetailSectionBody, {
    tab: section,
    state: ctx.sections[section],
    locale: ctx.locale,
    onRetry: () => { ctx.refresh(); },
    onMore: () => { ctx.loadMore(); },
  });
}

/**
 * 注册核心 tab。
 * @param register - 插槽注册表的 `registerTab`。
 * @param translate - 字典 key → 当前语言（跟随语言）。
 */
export function registerCoreTabs(
  register: (tab: DetailTabContribution) => void,
  translate: (key: string) => string,
): void {
  register({
    id: 'core:depth',
    core: true,
    title: () => translate('detail.tab.depth'),
    order: 10,
    render: (ctx) => createElement(BookBody, { ctx }),
  });
  register({
    id: 'core:news',
    core: true,
    title: () => translate('detail.tab.news'),
    order: 20,
    render: (ctx) => CoreTab(ctx, 'news'),
  });
  register({
    id: 'core:announcements',
    core: true,
    title: () => translate('detail.tab.announcements'),
    order: 25,
    render: (ctx) => CoreTab(ctx, 'announcements'),
  });
  register({
    id: 'core:profile',
    core: true,
    title: () => translate('detail.tab.profile'),
    order: 30,
    render: (ctx) => CoreTab(ctx, 'profile'),
  });
}
