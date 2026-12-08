// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * strategy.md 用的轻量 Markdown 词法。
 *
 * 不引 `@codemirror/lang-markdown`：这个对话框只需要标题/强调/行内代码/链接/
 * 列表/围栏这些看得见的层级，按行扫一遍就够；多一个解析器会把每个消费方的
 * 产物都撑大。围栏状态跨行保存在 `state.fenced`。
 *
 * @module dsh-invest-ui-primitives/markdown-language
 */

import { HighlightStyle, StreamLanguage } from '@codemirror/language';
import { tags } from '@lezer/highlight';

/** 跨行状态：当前是否在代码围栏里，以及围栏标记。 */
interface MarkdownState {
  fenced: string | undefined;
}

/** 行内 Markdown 的 token 规则；顺序就是优先级。 */
const INLINE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^<!--[\s\S]*?-->/, 'comment'],
  [/^`[^`]+`/, 'monospace'],
  [/^\*\*(?=\S)([\s\S]*?\S)\*\*/, 'strong'],
  [/^__(?=\S)([\s\S]*?\S)__/, 'strong'],
  [/^\*(?=\S)([\s\S]*?\S)\*/, 'emphasis'],
  [/^_(?=\S)([\s\S]*?\S)_/, 'emphasis'],
  [/^~~(?=\S)([\s\S]*?\S)~~/, 'strikethrough'],
  [/^!?\[[^\]]*\]\([^)]*\)/, 'link'],
  [/^https?:\/\/\S+/, 'link'],
  [/^\\[\\`*_{}\[\]()#+\-.!]/, 'escape'],
];

/** Markdown 语言。 */
export const markdownLanguage = StreamLanguage.define<MarkdownState>({
  name: 'markdown',
  startState: () => ({ fenced: undefined }),
  token(stream, state) {
    if (stream.sol()) {
      if (state.fenced !== undefined) {
        if (stream.match(state.fenced)) {
          state.fenced = undefined;
          stream.skipToEnd();
          return 'processingInstruction';
        }
        stream.skipToEnd();
        return 'monospace';
      }
      const fence = /^(```+|~~~+)/.exec(stream.string.slice(stream.pos));
      if (fence !== null) {
        state.fenced = fence[1];
        stream.skipToEnd();
        return 'processingInstruction';
      }
      const heading = /^ {0,3}(#{1,6})(?:\s|$)/.exec(stream.string.slice(stream.pos));
      if (heading !== null) {
        stream.skipToEnd();
        return `heading${heading[1]!.length}`;
      }
      if (stream.match(/^ {0,3}>\s?/)) return 'quote';
      if (stream.match(/^ {0,3}(?:[-*+]|\d+[.)])\s+/)) return 'list';
      if (stream.match(/^ {0,3}(?:---+|\*\*\*+|___+)\s*$/)) {
        stream.skipToEnd();
        return 'contentSeparator';
      }
      if (stream.match(/^ {4}/)) {
        stream.skipToEnd();
        return 'monospace';
      }
    }
    for (const [pattern, token] of INLINE_RULES) {
      if (stream.match(pattern)) return token;
    }
    stream.next();
    return null;
  },
});

/**
 * 把 Markdown token 映射到显式类名；颜色留给 `UI_PRIMITIVES_CSS`。
 *
 * 字号刻意不动：编辑器行高固定，标题放大容易把行距顶开。
 */
export const markdownHighlightStyle = HighlightStyle.define([
  { tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6], class: 'dsh-invest-ui-code-heading' },
  { tag: tags.strong, class: 'dsh-invest-ui-code-strong' },
  { tag: tags.emphasis, class: 'dsh-invest-ui-code-emphasis' },
  { tag: tags.link, class: 'dsh-invest-ui-code-link' },
  { tag: tags.monospace, class: 'dsh-invest-ui-code-code' },
  { tag: tags.quote, class: 'dsh-invest-ui-code-quote' },
  { tag: tags.list, class: 'dsh-invest-ui-code-list' },
  { tag: tags.strikethrough, class: 'dsh-invest-ui-code-strike' },
  { tag: tags.comment, class: 'dsh-invest-ui-code-comment' },
  { tag: [tags.processingInstruction, tags.escape, tags.contentSeparator], class: 'dsh-invest-ui-code-muted' },
]);
