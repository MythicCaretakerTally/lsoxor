// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 简况渲染器:段落折叠只影响自己的正文,展开后表格才进 DOM。
 */

import { act, createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { DetailSectionBody } from '../../src/client/detail-section-body.tsx';
import type { ProfileDocument } from '../../src/shared/detail.ts';
import { mount } from './helpers/kit.ts';

const doc: ProfileDocument = {
  title: '测试',
  subtitle: '603986 · 半导体',
  sections: [
    { id: 'overview', title: '公司概况', kind: 'facts', facts: [{ label: '行业', value: '半导体' }] },
    {
      id: 'financials',
      title: '主要财务指标',
      kind: 'table',
      columns: ['报告期', '营业收入', '营收同比'],
      rows: [['2025三季报', '1.5亿', '12.3%']],
    },
    { id: 'review', title: '经营评述', kind: 'text', text: '评述正文。' },
  ],
};

/**
 * 挂一份简况。
 * @param profile - 简况文档。
 * @returns 挂载句柄。
 */
function render(profile: ProfileDocument) {
  return mount(createElement(DetailSectionBody, {
    tab: 'profile',
    state: { status: 'ready', data: profile },
    locale: 'zh',
    onRetry: () => {},
    onMore: () => {},
  }));
}

/**
 * 点一段的折叠头。
 * @param view - 挂载句柄。
 * @param sectionId - 段的 id。
 */
function toggle(view: ReturnType<typeof render>, sectionId: string): void {
  const button = view.query(`[data-testid="stock-detail-section-${sectionId}"] button`);
  expect(button).not.toBeNull();
  act(() => { button?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

describe('DetailSectionBody 简况', () => {
  it('默认展开前三段,收起后表格与正文从 DOM 里消失', () => {
    const view = render(doc);
    const section = (): Element | null => view.query('[data-testid="stock-detail-section-financials"]');

    expect(section()?.getAttribute('data-open')).toBe('1');
    expect(section()?.querySelector('table')).not.toBeNull();
    expect(view.text()).toContain('2025三季报');

    toggle(view, 'financials');

    expect(section()?.getAttribute('data-open')).toBe('0');
    expect(section()?.querySelector('table')).toBeNull();
    // 折叠态仍给一行摘要,否则 15 段在展开前只能看标题。
    expect(section()?.querySelector('.dsh-invest-detail-section-digest')?.textContent).toContain('2025三季报');
    view.unmount();
  });

  it('数字列右对齐:营收与同比是数字,报告期不是', () => {
    const view = render(doc);
    const cells = [...view.queryAll('[data-testid="stock-detail-section-financials"] tbody td')];
    expect(cells.map((cell) => cell.classList.contains('is-numeric'))).toEqual([false, true, true]);
    view.unmount();
  });
});
