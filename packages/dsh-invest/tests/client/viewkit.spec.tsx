// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 视图工具包:语言面缺席、晚到、以及切换语言时的重渲染。
 *
 * 这些是**只有真渲染器才测得到**的行为 —— `scripts/verify.mjs` 的替身环境刻意
 * 不装 React,因为钩子在真实渲染之外调用就是错的。
 * @module tests/client/viewkit
 */

import { describe, expect, test } from 'vitest';
import type { ReactElement } from 'react';
import { DICT_EN } from '../../src/client/i18n.ts';
import { createLocaleSource, type LocaleSource } from '../../src/client/locale-source.ts';
import { boundTranslate, translateWith, useInvestKit } from '../../src/client/viewkit.ts';
import { TestLocale } from './helpers/harness.ts';
import { flush, mount } from './helpers/kit.ts';

const NAMESPACE = 'dsh-invest';

/** 只把工具包的结果画成文本,便于按值断言。 */
function Probe({ source }: { source: LocaleSource }): ReactElement {
  const kit = useInvestKit(source, NAMESPACE);
  return (
    <span data-locale={kit.locale} data-testid="probe">
      {`${kit.t('page.artifacts')}|${kit.text({ zh: '发现', en: 'Discovery' })}`}
    </span>
  );
}

/** 造一个已注册两种语言的替身语言面。 */
function makeLocale(): TestLocale {
  const locale = new TestLocale();
  locale.register(NAMESPACE, { zh: { 'page.artifacts': '产出' }, en: { 'page.artifacts': DICT_EN['page.artifacts'] } });
  return locale;
}

describe('translateWith(非组件路径)', () => {
  test('语言面缺席时走本地回退字典(默认语言),而不是显示原始 key', () => {
    const source = createLocaleSource();
    const title = translateWith(source, NAMESPACE, 'tab.invest');
    expect(title).toBe(DICT_EN['tab.invest']);
    expect(title).not.toBe('tab.invest');
  });

  test('语言面到位后走它的字典', () => {
    const source = createLocaleSource();
    const locale = makeLocale();
    source.set(locale);
    expect(translateWith(source, NAMESPACE, 'page.artifacts')).toBe(DICT_EN['page.artifacts']);
    locale.setActive('zh');
    expect(translateWith(source, NAMESPACE, 'page.artifacts')).toBe('产出');
  });

  test('保留插值', () => {
    const source = createLocaleSource();
    expect(translateWith(source, NAMESPACE, 'page.chip', { v: '1.0.0' })).toBe('v1.0.0 · static data');
  });

  test('语言面撤走后回到本地回退(不残留死引用)', () => {
    const source = createLocaleSource();
    const locale = makeLocale();
    source.set(locale);
    locale.setActive('zh');
    expect(translateWith(source, NAMESPACE, 'page.artifacts')).toBe('产出');
    source.set(undefined);
    expect(translateWith(source, NAMESPACE, 'page.artifacts')).toBe(DICT_EN['page.artifacts']);
  });
});

describe('boundTranslate(未命中的 key 不会漏到界面上)', () => {
  test('语言面缺席时用本地字典', () => {
    expect(boundTranslate(undefined, NAMESPACE)('tab.invest')).toBe(DICT_EN['tab.invest']);
  });

  test('命名空间被别的字典抢注且不含我们的 key 时,退到本地字典而不是显示原始 key', () => {
    const locale = new TestLocale();
    locale.register(NAMESPACE, { en: { 'someone.else': 'x' } });
    const t = boundTranslate(locale, NAMESPACE);
    expect(t('tab.invest')).toBe(DICT_EN['tab.invest']);
    expect(t('tab.invest')).not.toBe('tab.invest');
  });

  test('本插件的字典注册后按活动语言取值', () => {
    const source = createLocaleSource();
    const locale = makeLocale();
    source.set(locale);
    locale.setActive('zh');
    expect(boundTranslate(locale, NAMESPACE)('page.artifacts')).toBe('产出');
  });

  test('保留插值(两条路径都要)', () => {
    const locale = makeLocale();
    expect(boundTranslate(undefined, NAMESPACE)('page.chip', { v: '2.0.0' })).toBe('v2.0.0 · static data');
    expect(boundTranslate(locale, NAMESPACE)('page.chip', { v: '2.0.0' })).toBe('v2.0.0 · static data');
  });

  test('本地字典也没有的 key 才原样返回(那是真的漏了一条翻译)', () => {
    expect(boundTranslate(undefined, NAMESPACE)('nope.missing')).toBe('nope.missing');
  });
});

describe('useInvestKit', () => {
  test('语言面缺席时用默认语言与本地回退字典,界面照常渲染', () => {
    const source = createLocaleSource();
    const view = mount(<Probe source={source} />);
    const probe = view.query('[data-testid="probe"]');
    expect(probe?.getAttribute('data-locale')).toBe('en');
    // 双语领域文案也照常解析(它自带两种语言,不依赖任何服务)。
    expect(probe?.textContent).toBe(`${DICT_EN['page.artifacts']}|Discovery`);
    view.unmount();
  });

  test('语言面晚到时已经渲染的界面会重渲染', async () => {
    const source = createLocaleSource();
    const view = mount(<Probe source={source} />);
    const locale = makeLocale();
    await flush(() => { source.set(locale); });
    const probe = view.query('[data-testid="probe"]');
    expect(probe?.getAttribute('data-locale')).toBe('en');
    view.unmount();
  });

  test('切换语言会重渲染(deferred 服务晚到也不影响这条)', async () => {
    const source = createLocaleSource();
    const locale = makeLocale();
    source.set(locale);
    const view = mount(<Probe source={source} />);
    expect(view.query('[data-testid="probe"]')?.textContent).toBe('Artifacts|Discovery');

    await flush(() => { locale.setActive('zh'); });
    expect(view.query('[data-testid="probe"]')?.getAttribute('data-locale')).toBe('zh');
    expect(view.query('[data-testid="probe"]')?.textContent).toBe('产出|发现');

    await flush(() => { locale.setActive('en'); });
    expect(view.query('[data-testid="probe"]')?.textContent).toBe('Artifacts|Discovery');
    view.unmount();
  });

  test('未知语言 id 回退到默认语言(不把界面弄成 key)', async () => {
    const source = createLocaleSource();
    const locale = makeLocale();
    source.set(locale);
    const view = mount(<Probe source={source} />);
    // 替身允许设置任意 id(真实实现会抛错),这里验证客户端一侧的收窄。
    await flush(() => { locale.setActive('fr'); });
    expect(view.query('[data-testid="probe"]')?.getAttribute('data-locale')).toBe('en');
    view.unmount();
  });

  test('语言面在渲染中途撤走不抛错', async () => {
    const source = createLocaleSource();
    const locale = makeLocale();
    source.set(locale);
    const view = mount(<Probe source={source} />);
    await flush(() => { source.set(undefined); });
    expect(view.query('[data-testid="probe"]')?.getAttribute('data-locale')).toBe('en');
    view.unmount();
  });
});
