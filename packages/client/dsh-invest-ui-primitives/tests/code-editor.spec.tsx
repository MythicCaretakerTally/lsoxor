// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { CodeEditor } from '../src/code-editor.tsx';
import { flush, mount } from './helpers/render.tsx';

/** 从挂载容器里取 CodeMirror 实例。 */
function viewOf(container: HTMLElement): EditorView {
  const element = container.querySelector('.cm-editor');
  if (element === null) throw new Error('CodeMirror is not mounted');
  const view = EditorView.findFromDOM(element as HTMLElement);
  if (view === null) throw new Error('CodeMirror view is missing');
  return view;
}

describe('CodeEditor', () => {
  test('mounts CodeMirror with the document and accessible label', () => {
    const view = mount(<CodeEditor value={'# Title\n'} onChange={vi.fn()} label="Strategy content" />);
    expect(view.query('.cm-editor')).not.toBeNull();
    expect(view.query('.cm-content')?.getAttribute('aria-label')).toBe('Strategy content');
    expect(view.text()).toContain('# Title');
    view.unmount();
  });

  test('reports user document changes, not external value syncs', async () => {
    const onChange = vi.fn();
    const view = mount(<CodeEditor value={'# A\n'} onChange={onChange} label="Editor" />);
    const instance = viewOf(view.container);
    await flush(() => {
      instance.dispatch({ changes: { from: 0, to: instance.state.doc.length, insert: '# B\n' } });
    });
    expect(onChange).toHaveBeenCalledWith('# B\n');

    onChange.mockClear();
    view.rerender(<CodeEditor value={'# C\n'} onChange={onChange} label="Editor" />);
    expect(instance.state.doc.toString()).toBe('# C\n');
    expect(onChange).not.toHaveBeenCalled();
    view.unmount();
  });

  test('calls onSave for Mod-s', async () => {
    const onSave = vi.fn();
    const view = mount(<CodeEditor value={'# A\n'} onChange={vi.fn()} label="Editor" onSave={onSave} />);
    await flush(() => {
      (view.query('.cm-content') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('localizes the search panel through phrases', async () => {
    const view = mount(<CodeEditor
      value={'# A\n'}
      onChange={vi.fn()}
      label="Editor"
      phrases={{
        Find: '查找',
        Replace: '替换',
        next: '下一个',
        previous: '上一个',
        all: '全部',
        'match case': '区分大小写',
        regexp: '正则',
        'by word': '全词',
        replace: '替换',
        'replace all': '全部替换',
        close: '关闭查找',
      }}
    />);
    await flush(() => {
      (view.query('.cm-content') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    expect(view.query('.cm-panel.cm-search')).not.toBeNull();
    expect((view.query('.cm-textfield') as HTMLInputElement).placeholder).toBe('查找');
    expect(view.text()).toContain('下一个');
    view.unmount();
  });

  test('readOnly keeps the text and blocks editing', () => {
    const view = mount(<CodeEditor value={'# A\n'} onChange={vi.fn()} label="Editor" readOnly />);
    expect(view.query('.cm-content')?.getAttribute('contenteditable')).toBe('false');
    expect(view.text()).toContain('# A');
    view.unmount();
  });
});
