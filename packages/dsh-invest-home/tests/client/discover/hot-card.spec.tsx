// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 热榜卡片作为**普通卡片 body**:数据来自容器折好的五态；它只是发现页的前 10 名
 * 预告，不再有「查看更多」。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { HomeCardData, HomeCardProps, HomeCardView } from '../../../src/shared/cards.ts';
import { HotRankCard } from '../../../src/client/discover/cards/hot-rank.tsx';
import { DICT_EN } from '../../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function view(id: string): HomeCardView {
  return {
    id,
    local: id.split(':').at(-1) ?? id,
    variants: [],
    name: { zh: id, en: id },
    description: { zh: id, en: id },
    available: true,
    enabled: true,
    position: 0,
    span: 1,
  };
}

/** 一张卡片的 props(只给卡片 body 真正用到的字段)。 */
function propsOf(
  data: HomeCardData,
  options: { locale?: string; openInstrument?: HomeCardProps['openInstrument'] } = {},
): HomeCardProps {
  return {
    id: 'dsh-invest-home:hot',
    card: view('dsh-invest-home:hot'),
    data,
    active: true,
    open: () => undefined,
    openInstrument: options.openInstrument ?? (() => false),
    openPage: () => false,
    ...(options.locale === undefined ? {} : { locale: options.locale }),
  } as unknown as HomeCardProps;
}

/** 人气榜的一帧。 */
function hotData(): HomeCardData {
  return {
    status: 'ready',
    asOf: Date.now(),
    value: {
      items: [
        { ticker: '002242', name: '九阳股份', market: 'sz', rank: 1, changePct: 3.71, reason: '小家电板块反弹' },
        { ticker: '600410', name: '华胜天成', market: 'sh', rank: 2, changePct: -7.21 },
      ],
    },
  };
}

describe('人气榜卡片', () => {
  it('名次/名称/代码/归因/涨跌幅都在,方向按涨跌着色', () => {
    mounted = mount(createElement(HotRankCard, propsOf(hotData())));
    expect(mounted.queryAll('.dsh-invest-home-hotrank-row')).toHaveLength(2);
    expect(mounted.queryAll('.dsh-invest-home-hotrank-rank[data-tier="top"]')).toHaveLength(2);
    expect(mounted.text()).toContain('九阳股份');
    expect(mounted.text()).toContain('002242');
    expect(mounted.text()).toContain('小家电板块反弹');
    expect(mounted.query('.dsh-invest-home-hotrank-pct.is-up')?.textContent).toBe('+3.71%');
    expect(mounted.query('.dsh-invest-home-hotrank-pct.is-down')?.textContent).toBe('-7.21%');
  });

  it('行点击打开对应 A 股详情', () => {
    const openInstrument = vi.fn(() => true);
    mounted = mount(createElement(HotRankCard, propsOf(hotData(), { openInstrument })));
    const rows = mounted.queryAll('button.dsh-invest-home-hotrank-row');
    expect(rows).toHaveLength(2);
    (rows[1] as HTMLElement).click();
    expect(openInstrument).toHaveBeenCalledWith(expect.objectContaining({ venue: 'tencent', ticker: 'sh600410' }), undefined, '华胜天成');
  });

  it('失败态给原因与重试,不再把状态词画一遍在 body 里', () => {    const retry = vi.fn();
    mounted = mount(createElement(HotRankCard, propsOf({
      status: 'error',
      code: 'upstream-error',
      message: '上游限速，5 秒后重试',
      retry,
    }, { locale: 'zh' })));
    expect(mounted.text()).toContain('上游限速，5 秒后重试');
    expect(mounted.text()).toContain(DICT_ZH['card.retry']);
    (mounted.query('.dsh-invest-home-card-state-action') as HTMLElement).click();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('读取中画骨架,不说「暂无数据」', () => {
    mounted = mount(createElement(HotRankCard, propsOf({ status: 'loading' }, { locale: 'zh' })));
    expect(mounted.query('.dsh-invest-home-card-skeleton')).not.toBeNull();
    expect(mounted.text()).toContain(DICT_ZH['card.loading']);
    expect(mounted.text()).not.toContain(DICT_ZH['card.empty']);
  });

  it('空数据说「暂无数据」,不画空列表', () => {
    mounted = mount(createElement(HotRankCard, propsOf({ status: 'empty' }, { locale: 'zh' })));
    expect(mounted.query('.dsh-invest-home-hotrank')).toBeNull();
    expect(mounted.text()).toContain(DICT_ZH['card.empty']);
  });
});
