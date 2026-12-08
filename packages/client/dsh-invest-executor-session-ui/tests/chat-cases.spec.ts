// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { CHAT_CASES, renderCaseDocument } from './chat-cases.ts';

it('renders every ui-next chat case with its key content', () => {
  for (const testCase of CHAT_CASES) {
    const html = renderCaseDocument(testCase);
    expect(html, testCase.id).toContain('data-chat-session-intro');
    expect(html, testCase.id).toContain('data-chat-day');
    expect(html, testCase.id).toContain('data-chat-turn');
    for (const text of testCase.expectText) expect(html, `${testCase.id}: ${text}`).toContain(text);
    if (testCase.expectKind !== undefined) expect(html, testCase.id).toContain(`data-kind="${testCase.expectKind}"`);
  }
});
