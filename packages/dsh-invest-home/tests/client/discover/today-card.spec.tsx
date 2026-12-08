// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「今天炒什么」卡片与详情:五态由外框/容器折好,这里只证明 body 的画法。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { HomeCardData, HomeCardProps, HomeCardView } from '../../../src/shared/cards.ts';
import type { HomeCardDetailProps } from '../../../src/client/discover/detail-props.ts';
import { TodayCard, TodayDetail } from '../../../src/client/discover/cards/today.tsx';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function view(): HomeCardView {
  return {
    id: 'dsh-invest-home:today',
    local: 'today',
    variants: [],
    name: { zh: '今天炒什么', en: "What's hot today" },
    description: { zh: '今日要闻', en: "Today's headlines" },
    available: true,
    enabled: true,
    position: 0,
    span: 2,
  };
}

function propsOf(data: HomeCardData): HomeCardProps {
  return {
    id: 'dsh-invest-home:today',
    card: view(),
    data,
    active: true,
    open: () => undefined,
    openInstrument: () => false,
    openPage: () => false,
  } as unknown as HomeCardProps;
}

function detailProps(data: HomeCardData): HomeCardDetailProps {
  return {
    card: view(),
    data,
    close: () => undefined,
    openInstrument: () => false,
    openPage: () => false,
  } as unknown as HomeCardDetailProps;
}

const NEWS = {
  items: Array.from({ length: 8 }, (_, index) => ({
    id: `n${index}`,
    title: `要闻标题 ${index + 1}`,
    time: `2026-12-09 09:${String(30 + index).padStart(2, '0')}:00`,
    summary: index === 0 ? '导语摘要' : '',
    ...(index === 0 ? { url: 'https://example.com/a' } : {}),
  })),
};

function ready(value: unknown): HomeCardData {
  return { status: 'ready', asOf: Date.now(), value };
}

describe('今天炒什么卡', () => {
  it('导语 + 快读列表,卡片最多 6 条', () => {
    mounted = mount(createElement(TodayCard, propsOf(ready(NEWS))));
    expect(mounted.queryAll('[data-today-index]')).toHaveLength(6);
    expect(mounted.query('[data-lead="true"]')?.textContent).toContain('要闻标题 1');
    expect(mounted.text()).toContain('导语摘要');
    expect(mounted.text()).toContain('09:30');
  });

  it('标题有原文地址时就是链接', () => {
    mounted = mount(createElement(TodayCard, propsOf(ready(NEWS))));
    const lead = mounted.query('[data-today-index="0"] .dsh-invest-home-today-title a');
    expect(lead?.getAttribute('href')).toBe('https://example.com/a');
    expect(lead?.getAttribute('target')).toBe('_blank');
    expect(lead?.getAttribute('rel')).toBe('noreferrer noopener');
    expect(lead?.textContent).toBe('要闻标题 1');
    expect(mounted.query('[data-today-index="1"] a')).toBeNull();
  });

  it('详情画更多条目并给原文链接', () => {
    mounted = mount(createElement(TodayDetail, detailProps(ready(NEWS))));
    expect(mounted.queryAll('[data-today-index]')).toHaveLength(8);
    expect(mounted.text()).toContain(DICT_ZH['detail.today']);
    expect(mounted.query('a')?.getAttribute('href')).toBe('https://example.com/a');
  });

  it('空载荷与坏行是空态,不编造标题', () => {
    mounted = mount(createElement(TodayCard, propsOf(ready({ items: [{}] }))));
    expect(mounted.text()).toContain(DICT_ZH['card.empty']);
  });

  it('读取中画骨架,失败给原因与重试', () => {
    mounted = mount(createElement(TodayCard, propsOf({ status: 'loading' })));
    expect(mounted.query('.dsh-invest-home-card-skeleton')).not.toBeNull();

    const retry = vi.fn();
    mounted.rerender(createElement(TodayCard, propsOf({
      status: 'error',
      code: 'upstream-error',
      message: '上游限速,5 秒后重试',
      retry,
    })));
    expect(mounted.text()).toContain('上游限速,5 秒后重试');
    (mounted.query('.dsh-invest-home-card-state-action') as HTMLElement).click();
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
