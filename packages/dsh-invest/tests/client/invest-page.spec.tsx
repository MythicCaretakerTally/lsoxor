// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 兜底页(没有壳时 tab 正文画的那张静态阶段表)的渲染:双语与结构。
 *
 * 它只在 `getShell()` 为 undefined 时出现(fail open),正常打开 tab 时画的是图表页;
 * 因此这里没有任何偏好 —— 曾经的产出物/常见错误/密度三个开关随阶段页一起退役。
 * @module tests/client/invest-page
 */

import { describe, expect, test } from 'vitest';
import { InvestPage } from '../../src/client/components/invest-page.tsx';
import { DICT_EN, DICT_ZH } from '../../src/client/i18n.ts';
import { resolveText, type LocaleId } from '../../src/shared/locale.ts';
import { LIFECYCLE_STAGES } from '../../src/shared/stages.ts';
import { mount } from './helpers/kit.ts';

/** 用给定语言渲染面板。 */
function renderPage(locale: LocaleId) {
  const dict = locale === 'zh' ? DICT_ZH : DICT_EN;
  return mount(
    <InvestPage
      t={(key, params) => {
        const fallback = DICT_EN as Record<string, string>;
        const raw = (dict as Record<string, string>)[key] ?? fallback[key] ?? key;
        if (params === undefined) return raw;
        return raw.replace(/\{(\w+)\}/g, (match, name: string) =>
          (Object.hasOwn(params, name) ? String(params[name]) : match));
      }}
      text={(value) => resolveText(value, locale)}
    />,
  );
}

describe('InvestPage', () => {
  test('渲染出三个阶段(中文)', () => {
    const view = renderPage('zh');
    expect(view.queryAll('.dsh-invest-stage')).toHaveLength(LIFECYCLE_STAGES.length);
    for (const stage of LIFECYCLE_STAGES) {
      expect(view.text()).toContain(stage.title.zh);
    }
    view.unmount();
  });

  test('渲染出三个阶段(英文)—— 英文文案不是截断压力测试的漏网之鱼', () => {
    const view = renderPage('en');
    for (const stage of LIFECYCLE_STAGES) {
      expect(view.text()).toContain(stage.title.en);
    }
    expect(view.text()).toContain('Artifacts');
    expect(view.text()).toContain('Common mistakes');
    view.unmount();
  });

  test('slug 与序号是语言无关的', () => {
    const view = renderPage('en');
    for (const stage of LIFECYCLE_STAGES) {
      expect(view.text()).toContain(stage.slug);
    }
    expect(view.queryAll('.dsh-invest-stage-index').map((one) => one.textContent))
      .toEqual(['1', '2', '3']);
    view.unmount();
  });

  test('页头、导语、banner 与页脚都在', () => {
    const view = renderPage('en');
    expect(view.query('.dsh-invest-title')?.textContent).toBe('Investment lifecycle');
    expect(view.query('.dsh-invest-chip')?.textContent).toContain('static data');
    expect(view.query('.dsh-invest-intro')?.textContent).toBe(DICT_EN['page.intro']);
    expect(view.query('.dsh-invest-banner')).not.toBeNull();
    expect(view.query('.dsh-invest-footer')?.textContent).toContain('dsh-invest');
    view.unmount();
  });

  test('产出物与常见错误的数量与阶段表一致', () => {
    const view = renderPage('en');
    const trade = LIFECYCLE_STAGES.find((one) => one.id === 'trade')!;
    const stages = view.queryAll('.dsh-invest-stage');
    const tradeView = stages[2]!;
    expect(tradeView.querySelectorAll('.dsh-invest-tag')).toHaveLength(trade.artifacts.length);
    expect(tradeView.querySelectorAll('.dsh-invest-pitfalls li')).toHaveLength(trade.pitfalls.length);
    view.unmount();
  });
});

describe('数据态约定:展示面 fail open,不闪空白', () => {
  test('偏好还在读取时就画出完整面板(用默认值),而不是留白或转圈', () => {
    /*
     * 与设置卡片刻意相反(那块是**编辑面**,没读到就不展示值)。
     * 这里是纯展示:intro / banner / 三个阶段 / 页脚全是静态内容,没有理由为了
     * 一个尚未到达的偏好把整页压成空白 —— 那会让面板的打开过程看起来像坏了。
     */
    const view = renderPage('en');
    expect(view.queryAll('.dsh-invest-stage')).toHaveLength(LIFECYCLE_STAGES.length);
    expect(view.text()).toContain(DICT_EN['page.intro']);
    view.unmount();
  });
});

describe('结构不依赖任何偏好', () => {
  test('每个阶段都画产出物与常见错误(没有开关可关)', () => {
    const view = renderPage('en');
    expect(view.queryAll('.dsh-invest-tags')).toHaveLength(LIFECYCLE_STAGES.length);
    expect(view.queryAll('.dsh-invest-pitfalls')).toHaveLength(LIFECYCLE_STAGES.length);
    expect(view.text()).toContain(DICT_EN['page.artifacts']);
    expect(view.text()).toContain(DICT_EN['page.pitfalls']);
    view.unmount();
  });
});
