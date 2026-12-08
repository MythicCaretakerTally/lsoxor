// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首帧主题读取:body 属性可能晚于页面底色写入。
 *
 * 桌面壳先铺深色底、再由 theme presenter 补 `data-ds-dark-theme`;如果图表恰好在
 * 两者之间创建,只认属性会得到亮色,整张 K 线成为深色页面里的白块。
 */

import { afterEach, describe, expect, it } from 'vitest';
import { readDocumentTheme } from '../../../src/client/chart/theme.ts';

function reset(): void {
  document.body.removeAttribute('data-ds-dark-theme');
  document.documentElement.removeAttribute('data-ds-dark-theme');
  document.documentElement.removeAttribute('data-theme');
  document.body.removeAttribute('data-theme');
  document.documentElement.classList.remove('dark');
  document.body.classList.remove('dark');
  document.body.style.backgroundColor = '';
}

afterEach(reset);

describe('readDocumentTheme', () => {
  it('深色 body 属性优先', () => {
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    document.body.setAttribute('data-ds-dark-theme', '');
    expect(readDocumentTheme()).toBe('dark');
  });

  it('属性还没写上时,按实际底色读深色', () => {
    document.body.style.backgroundColor = 'rgb(21, 21, 23)';
    expect(document.body.hasAttribute('data-ds-dark-theme')).toBe(false);
    expect(readDocumentTheme()).toBe('dark');
  });

  it('浅色底仍读亮色', () => {
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    expect(readDocumentTheme()).toBe('light');
  });
});
