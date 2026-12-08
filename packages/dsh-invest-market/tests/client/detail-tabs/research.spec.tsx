/**
 * 研报 tab：标题外链、机构/日期/评级、空态。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { ResearchTab } from '../../../src/client/detail-tabs/research.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { mount, settle, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function fakeData(payload: unknown) {
  const calls: Array<{ id: string; params: unknown }> = [];
  const subscribe = (id: string, params: unknown, onData: (frame: unknown) => void, _onError?: unknown, onStatus?: (status: string) => void) => {
    calls.push({ id, params });
    onStatus?.('live');
    onData({ data: payload, asOf: 1 });
    return () => {};
  };
  const api = {
    subscribe,
    scene: { subscribe, refresh: vi.fn(), peek: () => undefined },
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
  } as unknown as InvestDataApi;
  return { api, calls };
}

function tab(data: InvestDataApi) {
  return createElement(ResearchTab, {
    ctx: { target: { instrumentId: 'tencent:600519', venue: 'tencent', ticker: '600519' } } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:research', () => {
  it('渲染标题外链与元信息', async () => {
    const fake = fakeData({
      venue: 'eastmoney.sh.stock', ticker: '600519', hits: 1,
      items: [{ id: 'AP1', title: '利润略超预期', org: '中邮证券', publishedAt: '2026-11-19', rating: '买入', url: 'https://example.test/a' }],
    });
    mounted = mount(tab(fake.api));
    await settle();
    expect(fake.calls[0]?.id).toBe('instrument:stock-research');
    expect(fake.calls[0]?.params).toMatchObject({ venue: 'tencent', ticker: '600519' });
    const link = mounted.query('a.dsh-invest-market-research-title') as HTMLAnchorElement | null;
    expect(link?.textContent).toBe('利润略超预期');
    expect(link?.getAttribute('href')).toBe('https://example.test/a');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(mounted.text()).toContain('中邮证券');
    expect(mounted.text()).toContain('买入');
  });

  it('空数组显示空态', async () => {
    mounted = mount(tab(fakeData({ venue: 'eastmoney.sh.stock', ticker: '600519', hits: 0, items: [] }).api));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
