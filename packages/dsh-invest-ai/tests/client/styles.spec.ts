// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { AI_CSS, AI_STYLE_ID } from '../../src/client/styles.ts';

describe('样式表', () => {
  it('每个顶层选择器都以 .dsh-invest-ai- 开头', () => {
    const selectors = [...AI_CSS.matchAll(/^([^\n{]+)\{/gm)]
      .map((match) => (match[1] ?? '').trim())
      .filter((selector) => selector !== '');
    const offenders = selectors.filter((selector) => {
      if (selector.startsWith('@')) return false;
      if (selector.startsWith('.dsh-invest-ai-')) return false;
      if (selector === 'from' || selector === 'to') return false;
      if (/^\d+%$/.test(selector)) return false;
      return true;
    });
    expect(offenders).toEqual([]);
  });

  it('主题令牌都有 fallback', () => {
    expect(AI_CSS).not.toMatch(/var\(--dsw-[^,)]+\)/);
    expect(AI_CSS).toContain('var(--dsw-alias-label-primary,');
    expect(AI_CSS).toContain('var(--dsw-alias-state-warn-primary,');
  });

  it('响应式走容器查询,不用视口宽度', () => {
    expect(AI_CSS).toContain('container-type: inline-size');
    expect(AI_CSS).toContain('@container (max-width: 480px)');
    expect(AI_CSS).not.toMatch(/@media\s*\([^)]*max-width/);
  });

  it('弹窗表单自带令牌,窄档主操作整宽、注册入口是够高的次级按钮', () => {
    // 首页的账号弹窗用首页自己的 Modal 类名,表单只带 dialog-body:
    // 令牌只写在 .dsh-invest-ai-dialog 上时,输入框与按钮在首页弹窗里会整条失效。
    expect(AI_CSS).toMatch(/\.dsh-invest-ai-dialog-body\s*\{[^}]*--ai-primary:/);
    expect(AI_CSS).toMatch(/\.dsh-invest-ai-dialog-body\s*\{[^}]*container-type:\s*inline-size/);

    const narrow = AI_CSS.slice(AI_CSS.indexOf('@container (max-width: 320px)'));
    expect(narrow).toContain('.dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-submit');
    expect(narrow).toContain('min-height: 44px');
    expect(narrow).toContain('.dsh-invest-ai-dialog-body .dsh-invest-ai-oauth .dsh-invest-ai-button');
    expect(narrow).toContain('.dsh-invest-ai-dialog-body .dsh-invest-ai-dialog-register .dsh-invest-ai-link');
    expect(narrow).toContain('border: 1px solid var(--ai-line-2)');
    expect(narrow).toContain('min-height: 40px');
  });

  it('样式表 id 稳定', () => {
    expect(AI_STYLE_ID).toBe('dsh-invest-ai-styles');
  });
});
