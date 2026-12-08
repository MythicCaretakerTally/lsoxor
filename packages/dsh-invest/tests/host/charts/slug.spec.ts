// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * slug 规则：它是目录名、也是 URL 里的一段，所以必须先归一化再围栏。
 *
 * 两类失败都要挡：一类是「生成出来的名字自己就不合法」，另一类是「合法的名字
 * 指向 charts/ 之外」。前者靠 slugify，后者靠 chartDir 的父目录比对。
 * @module tests/host/charts/slug
 */

import { describe, expect, test } from 'vitest';
import {
  RESERVED_SLUGS,
  SLUG_PATTERN,
  chartDir,
  isValidSlug,
  slugify,
  uniqueSlug,
} from '../../../src/host/charts/slug.ts';

describe('slugify', () => {
  test('symbol + timeframe 变成 kebab', () => {
    expect(slugify('HYPERLIQUID:BTC 60')).toBe('hyperliquid-btc-60');
  });

  test('没有可用字符时返回空串（调用方自己兜底）', () => {
    expect(slugify('中文')).toBe('');
    expect(slugify('  ---  ')).toBe('');
  });

  test('长名字截到 64 且不以 - 结尾', () => {
    expect(slugify('a'.repeat(80))).toHaveLength(64);
    expect(slugify(`${'a'.repeat(63)} b`)).toBe('a'.repeat(63));
  });
});

describe('isValidSlug', () => {
  test.each(['btc-1h', 'chart', 'a'.repeat(64)])('%s 合法', (value) => {
    expect(isValidSlug(value)).toBe(true);
  });

  test.each(['Active', 'a/b', '..', '', 'a'.repeat(65), '-btc', 'btc-'])('%s 不合法', (value) => {
    expect(isValidSlug(value)).toBe(false);
  });

  test('保留名不合法（会和 /charts/active、index.json 抢位置）', () => {
    expect(isValidSlug('active')).toBe(false);
    expect(isValidSlug('index')).toBe(false);
    // /charts/explore 是云端布局的入口，不能被一张叫 explore 的图抢走。
    expect(isValidSlug('explore')).toBe(false);
    expect(RESERVED_SLUGS).toContain('active');
    expect(RESERVED_SLUGS).toContain('index');
  });

  test('模式本身与 isValidSlug 一致：以字母或数字开头', () => {
    expect(SLUG_PATTERN.test('a1')).toBe(true);
    expect(SLUG_PATTERN.test('1a')).toBe(true);
  });
});

describe('uniqueSlug', () => {
  test('重名追加序号', () => {
    expect(uniqueSlug('btc', [])).toBe('btc');
    expect(uniqueSlug('btc', ['btc'])).toBe('btc-2');
    expect(uniqueSlug('btc', ['btc', 'btc-2'])).toBe('btc-3');
  });

  test('空 base 落到 chart', () => {
    expect(uniqueSlug('', [])).toBe('chart');
    expect(uniqueSlug('', ['chart'])).toBe('chart-2');
  });

  test('保留名不会被当成 slug 用掉（Active/Explore/Index 是常见图名）', () => {
    expect(uniqueSlug('active', [])).toBe('active-2');
    expect(uniqueSlug('explore', [])).toBe('explore-2');
    expect(uniqueSlug('index', ['index-2'])).toBe('index-3');
  });

  test('后缀也受 64 字符上限约束（先截 base 再拼）', () => {
    const base = 'a'.repeat(64);
    expect(uniqueSlug(base, [base])).toHaveLength(64);
  });
});

describe('chartDir', () => {
  test('合法 slug 拼在 charts 根下', () => {
    expect(chartDir('/w/.dsh/invest/charts', 'btc')).toBe('/w/.dsh/invest/charts/btc');
  });

  test('非法 slug 一律 undefined（围栏第一道）', () => {
    expect(chartDir('/w/.dsh/invest/charts', '../x')).toBeUndefined();
    expect(chartDir('/w/.dsh/invest/charts', 'a/b')).toBeUndefined();
  });
});
