// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Pine 面板使用的轻量编辑器定义。
 *
 * @module dsh-invest/client/chart/pine-panel/editor
 */

import { basicSetup } from 'codemirror';
import { StreamLanguage } from '@codemirror/language';
import { EditorView } from '@codemirror/view';

/** Pine 的轻量高亮。 */
export const pineLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.match(/\/\/.*/)) return 'comment';
    if (stream.match(/"(?:[^"\\]|\\.)*"/)) return 'string';
    if (stream.match(/\b(?:indicator|strategy|plot|plotshape|plotchar|plotcandle|hline|fill|if|else|for|while|switch|var|varip|input|export|import|type|method|library)\b/)) return 'keyword';
    if (stream.match(/\b(?:open|high|low|close|volume|time|na|ta|math|str|request|barstate|syminfo|color|line|label|box|table|array|matrix|map)\b/)) return 'variableName.special';
    if (stream.match(/\b(?:true|false)\b/)) return 'bool';
    if (stream.match(/\b\d+(?:\.\d+)?\b/)) return 'number';
    if (stream.match(/[+\-*/%<>=!?:]+/)) return 'operator';
    stream.next();
    return null;
  },
});

/** 编辑器主题;颜色走宿主令牌。 */
export const pineTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'var(--dsw-alias-label-primary, inherit)', fontSize: '12px', height: '100%' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', lineHeight: '1.6' },
  '.cm-content': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--dsw-alias-label-tertiary, #8a8f98)', border: 'none' },
  '&.cm-focused': { outline: 'none' },
  '.cm-keyword': { color: 'var(--dsw-alias-brand-primary, #2962ff)', fontWeight: '600' },
  '.cm-string': { color: 'var(--dsw-alias-state-success-primary, #089981)' },
  '.cm-number': { color: 'var(--dsw-alias-state-warn-primary, #b26a00)' },
  '.cm-bool': { color: 'var(--dsw-alias-state-warn-primary, #b26a00)' },
  '.cm-comment': { color: 'var(--dsw-alias-label-tertiary, #8a8f98)', fontStyle: 'italic' },
  '.cm-variableName': { color: 'var(--dsw-alias-label-primary, inherit)' },
  '.cm-special': { color: '#8b5cf6' },
  '.cm-variableName.cm-special': { color: '#8b5cf6' },
  '.cm-operator': { color: 'var(--dsw-alias-label-secondary, #6b7280)' },
  '.cm-activeLine': { backgroundColor: 'rgba(127, 127, 127, 0.08)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(41, 98, 255, 0.25)' },
});

/** 新建脚本的默认源码。 */
export const DEFAULT_PINE = [
  '//@version=6',
  '// 双均线策略示例：快线上穿慢线开多，下穿平仓。',
  '// 修改参数后点右上角 Run，脚本和参数会一起应用并生成回测。',
  'strategy("双均线示例", overlay=true, initial_capital=100000)',
  '',
  'fastLength = input.int(10, "快线周期", minval=1, group="均线")',
  'slowLength = input.int(30, "慢线周期", minval=1, group="均线")',
  'fast = ta.sma(close, fastLength)',
  'slow = ta.sma(close, slowLength)',
  '',
  'if ta.crossover(fast, slow)',
  '    strategy.entry("L", strategy.long)',
  'if ta.crossunder(fast, slow)',
  '    strategy.close("L")',
].join('\n');

/**
 * 造一个代码编辑器。
 * @param parent - 挂载点。
 * @param source - 初始源码。
 * @param onChange - 文档变化。
 * @returns CodeMirror 视图。
 */
export function createPineEditor(
  parent: HTMLElement,
  source: string,
  onChange: () => void,
): EditorView {
  const view = new EditorView({
    doc: source,
    parent,
    extensions: [
      basicSetup,
      pineLanguage,
      pineTheme,
      EditorView.lineWrapping,
      EditorView.updateListener.of((update) => {
        if (update.docChanged || update.selectionSet) onChange();
      }),
    ],
  });
  return view;
}
