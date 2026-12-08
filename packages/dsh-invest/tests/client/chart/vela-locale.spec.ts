// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Vela 语言面:宿主语言 id 的映射、随包语言包的注册,以及我们交给 Vela chrome
 * 的消息。
 *
 * 这一层不经过 React,也不建图 —— 但它是「Vela 界面跟随宿主语言」的唯一入口,
 * 所以两侧的 id 集合与译文都要在数据上钉住:漏一条的表现是英文缺省,而不是构建失败。
 *
 * @module tests/client/chart/vela-locale
 */

import { describe, expect, it } from 'vitest';
import { createTranslator, msg } from '@luxalgo/vela/plugin';
import enPack from '@luxalgo/vela/locales/en';
import {
  ensureVelaLocales,
  velaLocaleOf,
  velaMessagesZh,
  VELA_MESSAGES,
} from '../../../src/client/chart/vela-locale.ts';

describe('Vela 语言面', () => {
  it('宿主语言 id 映射到 Vela 的 BCP 47 标签', () => {
    expect(velaLocaleOf('zh')).toBe('zh-Hans');
    expect(velaLocaleOf('en')).toBe('en');
  });

  it('随包语言包与我们的文案都已注册', () => {
    ensureVelaLocales();
    const zh = createTranslator({ locale: 'zh-Hans' });
    for (const message of Object.values(VELA_MESSAGES)) {
      // 未注册时 `t()` 会退回英文缺省;两者相等就说明这条漏译。
      expect(zh.t(message), message.id).not.toBe(message.defaultMessage);
    }
  });

  it('Vela 自带的 zh-Hans 包已注册:内置界面文案有译文', () => {
    ensureVelaLocales();
    const zh = createTranslator({ locale: 'zh-Hans' });
    const en = createTranslator({ locale: 'en' });
    for (const id of ['chart.settings.chartSettings', 'chart.legend.settings', 'drawing.bar.delete']) {
      const english = enPack.messages[id] ?? '';
      expect(english, id).toBeTypeOf('string');
      expect(zh.t(msg(id, english)), id).not.toBe(english);
      // 英文下没有 pack 时走 defaultMessage,也就是 en 包里的原文。
      expect(en.t(msg(id, english)), id).toBe(english);
    }
  });

  it('英文下每条消息都回到自己的 defaultMessage', () => {
    ensureVelaLocales();
    const en = createTranslator({ locale: 'en' });
    for (const message of Object.values(VELA_MESSAGES)) {
      expect(en.t(message), message.id).toBe(message.defaultMessage);
    }
  });

  it('中文表与声明的消息 id 集合完全一致', () => {
    expect(new Set(Object.keys(velaMessagesZh())))
      .toEqual(new Set(Object.values(VELA_MESSAGES).map((message) => message.id)));
  });
});
