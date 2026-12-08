/**
 * 详情 tab 注册表：逐条隔离、模板/可见性透传、清理幂等。
 */

import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { InstrumentDetailFace } from 'dsh-invest/client/service';
import { DETAIL_TABS, registerDetailTabs } from '../../../src/client/detail-tabs/registry.ts';
import type { DetailTabSpec } from '../../../src/client/detail-tabs/types.ts';
import { createLocaleSource } from '../../../src/client/i18n.ts';
import { MarketVisibilityContext } from '../../../src/client/visibility.ts';

function detailWith(registerTab: ReturnType<typeof vi.fn>): InstrumentDetailFace {
  return {
    open: vi.fn(),
    slots: { registerTab, registerTabFilter: vi.fn(() => () => {}) },
  } as unknown as InstrumentDetailFace;
}

describe('registerDetailTabs', () => {
  it('当前 tab 表里的每条都能注册；title 跟随语言', () => {
    const registerTab = vi.fn((_spec: unknown) => () => {});
    const dispose = registerDetailTabs(detailWith(registerTab), {
      data: {} as never,
      localeSource: createLocaleSource(),
    });
    expect(registerTab).toHaveBeenCalledTimes(DETAIL_TABS.length);
    for (const call of registerTab.mock.calls) {
      const spec = call[0] as { id: string; title: () => string; render: unknown };
      expect(spec.id.startsWith('market:')).toBe(true);
      expect(typeof spec.render).toBe('function');
      expect(spec.title()).toBeTruthy();
    }
    dispose();
  });

  it('render 把 ctx.visible 交给 MarketVisibilityContext，隐藏时 dataset 能退订', () => {
    const registerTab = vi.fn((_spec: unknown) => () => {});
    const dispose = registerDetailTabs(detailWith(registerTab), {
      data: {} as never,
      localeSource: createLocaleSource(),
    });
    const spec = registerTab.mock.calls[0]?.[0] as { render: (ctx: unknown) => { type: unknown; props: { value: unknown } } };
    const node = spec.render({ visible: false, target: { instrumentId: 'tencent:sh600519' } });
    expect(node.type).toBe(MarketVisibilityContext.Provider);
    expect(node.props.value).toBe(false);
    dispose();
  });

  it('一条抛错只让它缺席，其余照常注册；撤销幂等', () => {
    const warn = vi.fn();
    const registerTab = vi.fn((spec: unknown) => {
      const id = (spec as { id: string }).id;
      if (id === DETAIL_TABS[0]?.id) throw new Error('dup');
      return () => {};
    });
    // 临时替换一条会抛错的 spec
    const original = [...DETAIL_TABS];
    const fake: DetailTabSpec = {
      id: 'market:__boom',
      titleKey: 'detail.constituents',
      templates: ['index'],
      render: () => createElement('span'),
    };
    (DETAIL_TABS as DetailTabSpec[]).splice(0, DETAIL_TABS.length, fake);
    try {
      const dispose = registerDetailTabs(detailWith(registerTab), {
        data: {} as never,
          localeSource: createLocaleSource(),
      }, { warn });
      expect(warn).toHaveBeenCalledTimes(1);
      dispose();
      dispose();
    } finally {
      (DETAIL_TABS as DetailTabSpec[]).splice(0, DETAIL_TABS.length, ...original);
    }
  });
});
