// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { SESSION_UI_CSS } from '../src/styles.ts';

function ruleOf(selector: string): string {
  const rule = SESSION_UI_CSS.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*\\}`))?.[0];
  if (rule === undefined) throw new Error(`missing rule ${selector}`);
  return rule;
}

it('keeps multi-line body, notice detail, and meta text on their own lines', () => {
  expect(ruleOf('.dsh-invest-executor-session-chat-body')).toContain('white-space: pre-wrap');
  expect(ruleOf('.dsh-invest-executor-session-chat-notice-detail')).toContain('white-space: pre-wrap');
  expect(ruleOf('.dsh-invest-executor-session-chat-meta')).toContain('white-space: pre-wrap');
});
