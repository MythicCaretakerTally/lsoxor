// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 基于 CodeMirror 6 的纯受控文本编辑器。
 *
 * 只做「把一段文本交给用户改，再交回来」：不读全局语言、不发请求、不持有跨实例
 * 状态。行号、查找、撤销与 Tab 焦点行为由 CodeMirror 自带；保存快捷键只回调
 * `onSave`，真正落盘仍由调用方决定。
 *
 * 样式分两处：结构/主题在 `UI_PRIMITIVES_CSS` 的 `.dsh-invest-ui-code-editor`
 * 下；Markdown token 用显式类名（见 `markdown-language.ts`），这样主题色仍走
 * 宿主令牌，而不是 CodeMirror 生成的一串哈希类。
 *
 * @module dsh-invest-ui-primitives/code-editor
 */

import { useEffect, useLayoutEffect, useRef, type HTMLAttributes, type ReactElement } from 'react';
import { basicSetup } from 'codemirror';
import { syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderExtension } from '@codemirror/view';
import { clsx } from 'clsx';
import { markdownHighlightStyle, markdownLanguage } from './markdown-language.ts';
import { useUiPrimitivesStyles } from './use-styles.ts';

/** 编辑器入参。 */
export interface CodeEditorProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'onChange' | 'defaultValue'> {
  /** 当前正文；外部改写会同步进编辑器。 */
  readonly value: string;
  /** 用户改正文时回调；外部同步不会触发。 */
  readonly onChange: (value: string) => void;
  /** 编辑区的无障碍名字。 */
  readonly label: string;
  /** Cmd/Ctrl+S；缺省时不拦截浏览器默认行为。 */
  readonly onSave?: () => void;
  readonly readOnly?: boolean;
  readonly autoFocus?: boolean;
  readonly placeholder?: string;
  /** CodeMirror 查找面板的文案；缺省用英文。 */
  readonly phrases?: Readonly<Record<string, string>>;
}

/** 只读/可编辑状态靠 Compartment 热切换，不重建编辑器。 */
interface EditorStateCompartments {
  readonly editable: Compartment;
  readonly attributes: Compartment;
  readonly phrases: Compartment;
}

/**
 * CodeMirror 编辑器。
 * @param props - 见 {@link CodeEditorProps}。
 * @returns 编辑器容器。
 */
export function CodeEditor({
  value,
  onChange,
  label,
  onSave,
  readOnly = false,
  autoFocus = false,
  placeholder,
  phrases,
  className,
  ...rest
}: CodeEditorProps): ReactElement {
  useUiPrimitivesStyles();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const compartmentsRef = useRef<EditorStateCompartments | null>(null);
  /** 外部同步期间不触发 onChange，否则受控值会绕回去再改一次。 */
  const applyingExternal = useRef(false);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const phrasesRef = useRef(phrases);
  const initialValue = useRef(value);
  const phrasesKey = JSON.stringify(phrases ?? {});
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  phrasesRef.current = phrases;

  useLayoutEffect(() => {
    const parent = hostRef.current;
    if (parent === null) return undefined;
    const compartments: EditorStateCompartments = {
      editable: new Compartment(),
      attributes: new Compartment(),
      phrases: new Compartment(),
    };
    compartmentsRef.current = compartments;
    const state = EditorState.create({
      doc: initialValue.current,
      extensions: [
        basicSetup,
        EditorView.lineWrapping,
        EditorState.tabSize.of(2),
        markdownLanguage,
        syntaxHighlighting(markdownHighlightStyle),
        compartments.editable.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        compartments.attributes.of(EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true' })),
        compartments.phrases.of(EditorState.phrases.of(phrases ?? {})),
        Prec.highest(keymap.of([{
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            const save = onSaveRef.current;
            if (save === undefined) return false;
            save();
            return true;
          },
        }])),
        ...(placeholder === undefined ? [] : [placeholderExtension(placeholder)]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || applyingExternal.current) return;
          onChangeRef.current(update.state.doc.toString());
        }),
      ],
    });
    const instance = new EditorView({ state, parent });
    viewRef.current = instance;
    return () => {
      instance.destroy();
      viewRef.current = null;
      compartmentsRef.current = null;
    };
    // 只在挂载时创建；value/readOnly/label 由下面的同步 effect 处理。
  }, []);

  useEffect(() => {
    const instance = viewRef.current;
    if (instance === null) return;
    const current = instance.state.doc.toString();
    if (current === value) return;
    applyingExternal.current = true;
    try {
      instance.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    } finally {
      applyingExternal.current = false;
    }
  }, [value]);

  useEffect(() => {
    const instance = viewRef.current;
    const compartments = compartmentsRef.current;
    if (instance === null || compartments === null) return;
    instance.dispatch({
      effects: compartments.editable.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  useEffect(() => {
    const instance = viewRef.current;
    const compartments = compartmentsRef.current;
    if (instance === null || compartments === null) return;
    instance.dispatch({
      effects: compartments.attributes.reconfigure(
        EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true' }),
      ),
    });
  }, [label]);

  useEffect(() => {
    const instance = viewRef.current;
    const compartments = compartmentsRef.current;
    if (instance === null || compartments === null) return;
    instance.dispatch({
      effects: compartments.phrases.reconfigure(EditorState.phrases.of(phrasesRef.current ?? {})),
    });
  }, [phrasesKey]);

  useEffect(() => {
    if (autoFocus) viewRef.current?.focus();
  }, [autoFocus]);

  return <div {...rest} ref={hostRef} className={clsx('dsh-invest-ui-code-editor', className)} />;
}
