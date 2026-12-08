/**
 * 语言工具的行为。
 * @module tests/shared/locale
 */

import { describe, expect, test } from 'vitest';
import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  isLocaleId,
  localeFrom,
  resolveText,
} from '../../src/shared/locale.ts';

describe('SUPPORTED_LOCALES', () => {
  test('内置语言集合与默认语言都在其中', () => {
    expect(SUPPORTED_LOCALES).toEqual(['zh', 'en']);
    expect(SUPPORTED_LOCALES).toContain(DEFAULT_LOCALE);
  });
});

describe('isLocaleId', () => {
  test('只认内置语言', () => {
    expect(isLocaleId('zh')).toBe(true);
    expect(isLocaleId('en')).toBe(true);
    for (const value of ['zh-CN', 'ZH', 'fr', '', undefined, null, 7, {}, ['zh']]) {
      expect(isLocaleId(value)).toBe(false);
    }
  });
});

describe('localeFrom', () => {
  test('按主语言子标签匹配 BCP 47 标签', () => {
    expect(localeFrom('zh')).toBe('zh');
    expect(localeFrom('zh-CN')).toBe('zh');
    expect(localeFrom('zh-Hans-CN')).toBe('zh');
    expect(localeFrom('en-US')).toBe('en');
    expect(localeFrom('en-GB')).toBe('en');
  });

  test('容错大小写、空白与下划线写法', () => {
    expect(localeFrom('  ZH  ')).toBe('zh');
    expect(localeFrom('zh_hans')).toBe('zh');
    expect(localeFrom('EN_us')).toBe('en');
  });

  test('无法判定时回退到默认语言,而不是中文', () => {
    // 这条是刻意的:解析失败就用中文,会让英文用户在一个畸形请求上突然收到中文。
    for (const value of ['fr', 'ja-JP', '', '   ', undefined, null, 42, {}, ['zh']]) {
      expect(localeFrom(value)).toBe(DEFAULT_LOCALE);
    }
  });

  test('默认语言是英文(机器可读的默认值不该随作者母语变化)', () => {
    expect(DEFAULT_LOCALE).toBe('en');
  });
});

describe('resolveText', () => {
  test('按目标语言取值', () => {
    expect(resolveText({ zh: '发现', en: 'Discovery' }, 'zh')).toBe('发现');
    expect(resolveText({ zh: '发现', en: 'Discovery' }, 'en')).toBe('Discovery');
  });

  test('目标语言的值为空串时退回默认语言(避免界面出现空白)', () => {
    expect(resolveText({ zh: '', en: 'Discovery' }, 'zh')).toBe('Discovery');
  });

  test('默认语言的值为空串时原样返回(不做无谓的回环)', () => {
    expect(resolveText({ zh: '发现', en: '' }, 'en')).toBe('');
  });
});
