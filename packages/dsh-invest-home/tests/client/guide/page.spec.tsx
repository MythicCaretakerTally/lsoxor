// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「引导」页:三步、示例提示词、复制、用创造模式新建任务，以及能力缺席时的退路。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { GuidePage } from '../../../src/client/guide/page.tsx';
import {
  GUIDE_BASE_PROMPT,
  GUIDE_EXAMPLES,
  GUIDE_STEPS,
} from '../../../src/client/guide/content.ts';
import { DICT_EN } from '../../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
});

/** 挂载引导页。 */
function render(props: Parameters<typeof GuidePage>[0] = {}): Mounted {
  mounted = mount(createElement(GuidePage, props));
  return mounted;
}

/** 第一条示例。 */
const FIRST = GUIDE_EXAMPLES[0]!;

describe('内容', () => {
  it('中文:标题、三步与五条示例都在', () => {
    const view = render();
    expect(view.text()).toContain('用创造模式加一页');
    expect(view.text()).toContain('新建任务，选「创造模式」');
    expect(view.queryAll('.dsh-invest-home-guide-step')).toHaveLength(GUIDE_STEPS.length);
    expect(view.queryAll('.dsh-invest-home-guide-example')).toHaveLength(GUIDE_EXAMPLES.length);
    for (const example of GUIDE_EXAMPLES) {
      expect(view.text()).toContain(example.prompt.zh);
    }
    expect(view.text()).toContain('可能消耗较多 token');
  });

  it('英文:换语言后正文一起换', () => {
    const view = render({ locale: 'en' });
    expect(view.text()).toContain('Add a page with Creator mode');
    expect(view.text()).toContain(DICT_EN['guide.copy']);
    expect(view.text()).toContain(FIRST.prompt.en);
    expect(view.text()).not.toContain(FIRST.prompt.zh);
  });

  it('策略迭代示例写清了回测指标、停止条件与样本外检查', () => {
    const view = render();
    const card = view.queryAll('.dsh-invest-home-guide-example').at(-1);
    expect(card?.textContent).toContain('策略迭代循环');
    expect(card?.textContent).toContain('最大回撤');
    expect(card?.textContent).toContain('夏普');
    expect(card?.textContent).toContain('样本外');
    expect(card?.textContent).toContain('停止条件');
  });

  it('每张示例的位置标签与无障碍名称都对得上', () => {
    const view = render();
    const first = view.queryAll('.dsh-invest-home-guide-example')[0]!;
    expect(first.textContent).toContain(`位置 · ${FIRST.where.zh}`);
    const copy = first.querySelector('button[aria-label^="复制提示词"]');
    expect(copy?.getAttribute('aria-label')).toBe(`${DICT_ZH['guide.copy']}：${FIRST.title.zh}`);
  });
});

describe('复制提示词', () => {
  it('复制成功给出「已复制」,并把整段提示词交给剪贴板', async () => {
    const copy = vi.fn(async () => true);
    const report = vi.fn();
    const view = render({ copy, report });
    const button = view.queryAll('.dsh-invest-home-guide-example')[0]!
      .querySelector('button[aria-label^="复制提示词"]');
    expect(button).not.toBeNull();
    await flush(() => { (button as HTMLElement).click(); });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy).toHaveBeenCalledWith(FIRST.prompt.zh);
    expect(view.text()).toContain(DICT_ZH['guide.copied']);
    expect(report).toHaveBeenCalledWith('ui.home.guide.copy', { example: FIRST.id });
  });

  it('复制失败时说清要手动选择,不假装成功', async () => {
    const view = render({ copy: async () => false });
    const button = view.queryAll('.dsh-invest-home-guide-example')[0]!
      .querySelector('button[aria-label^="复制提示词"]');
    await flush(() => { (button as HTMLElement).click(); });
    const alert = view.query('[role="alert"]');
    expect(alert?.textContent).toBe(DICT_ZH['guide.copyFailed']);
    expect(view.text()).not.toContain(DICT_ZH['guide.copied']);
  });

  it('提示过一会儿自己消失,不会永远停在「已复制」', async () => {
    vi.useFakeTimers();
    const view = render({ copy: async () => true });
    const button = view.queryAll('.dsh-invest-home-guide-example')[0]!
      .querySelector('button[aria-label^="复制提示词"]');
    await flush(() => { (button as HTMLElement).click(); });
    expect(view.text()).toContain(DICT_ZH['guide.copied']);
    await flush(() => { vi.advanceTimersByTime(3000); });
    expect(view.text()).not.toContain(DICT_ZH['guide.copied']);
  });
});

describe('在创造模式里打开', () => {
  it('主按钮把开场提示词交给创造模式', async () => {
    const startCreator = vi.fn(() => true);
    const report = vi.fn();
    const view = render({ startCreator, report });
    const cta = view.query('[data-testid="guide-page"] button[aria-label="在创造模式里新建任务"]');
    expect(cta).not.toBeNull();
    await flush(() => { (cta as HTMLElement).click(); });
    expect(startCreator).toHaveBeenCalledWith(GUIDE_BASE_PROMPT.zh);
    expect(report).toHaveBeenCalledWith('ui.home.guide.start', { source: 'cta' });
    expect(view.query('[role="alert"]')).toBeNull();
  });

  it('示例按钮送的是这一条示例的提示词', async () => {
    const startCreator = vi.fn(() => true);
    const view = render({ startCreator });
    const button = view.queryAll('.dsh-invest-home-guide-example')[0]!
      .querySelector('button[aria-label^="在创造模式里打开"]');
    await flush(() => { (button as HTMLElement).click(); });
    expect(startCreator).toHaveBeenCalledWith(FIRST.prompt.zh);
  });

  it('部署没有这个能力时给出复制的退路', async () => {
    const view = render();
    const cta = view.query('button[aria-label="在创造模式里新建任务"]');
    await flush(() => { (cta as HTMLElement).click(); });
    const alert = view.query('[role="alert"]');
    expect(alert?.textContent).toBe(DICT_ZH['guide.unavailable']);
  });

  it('宿主入口抛错也不把页面带走', async () => {
    const view = render({
      startCreator: () => { throw new Error('boom'); },
    });
    const cta = view.query('button[aria-label="在创造模式里新建任务"]');
    await flush(() => { (cta as HTMLElement).click(); });
    expect(view.query('[role="alert"]')?.textContent).toBe(DICT_ZH['guide.unavailable']);
    expect(view.query('.dsh-invest-home-guide')).not.toBeNull();
  });
});
