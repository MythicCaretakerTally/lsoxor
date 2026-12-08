// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { ReactElement } from 'react';
import { EditorView } from '@codemirror/view';
import { describe, expect, test, vi } from 'vitest';
import { StrategyEditor } from '../../src/client/components/strategy-editor.tsx';
import { DICT_EN, DICT_ZH, interpolate } from '../../src/client/i18n.ts';
import type { TradingApi } from '../../src/client/trading-api.ts';
import { flush, mount } from './helpers/kit.ts';

/**
 * 挂一个 portal 弹层。
 *
 * 断言面必须跟着弹层落到 `document.body` 上:`mount` 返回的 container 里只剩
 * 一个空壳,而那正是 portal 契约的另一半(遮罩不能留在容器里)。
 * @param element - 待挂载的元素。
 * @returns 以 body 为范围的挂载句柄。
 */
function mountDialog(element: ReactElement) {
  const view = mount(element);
  return {
    unmount: () => { view.unmount(); },
    text: (): string => document.body.textContent ?? '',
    query: (selector: string): Element | null => document.body.querySelector(selector),
    queryAll: (selector: string): Element[] => [...document.body.querySelectorAll(selector)],
  };
}

/**
 * 真字典翻译。
 *
 * 这个组件曾经引用 `trading.strategy.editTitle` 之类**不存在**的 key,而替身
 * `t = key => key` 让测试与界面都看不出问题。这里直接用真字典,任何漏译都会以
 * `trading.` 原文的形式出现在正文里。
 */
const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

function api(overrides: Record<string, unknown> = {}): TradingApi {
  return {
    async readStrategyDocument() { return { path: 'strategies/main/strategy.md', markdown: '# Old\n' }; },
    async writeStrategyDocument(_id: string, markdown: string) { return { path: 'strategies/main/strategy.md', markdown }; },
    ...overrides,
  } as unknown as TradingApi;
}

/** 在 document 上按一次键;弹层的 Esc 监听挂在 document 上。 */
async function press(key: string): Promise<void> {
  await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
}

/** 按在遮罩本身上(backdrop),区别于按在卡片里。 */
async function clickBackdrop(): Promise<void> {
  await flush(() => {
    const mask = document.body.querySelector('[data-testid="stub-modal-mask"]')!;
    mask.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** 从 DOM 取回 CodeMirror 的视图;编辑器是受控的,测试直接改文档。 */
function editorView(): EditorView {
  const element = document.body.querySelector('.cm-editor');
  if (element === null) throw new Error('CodeMirror is not mounted');
  const view = EditorView.findFromDOM(element as HTMLElement);
  if (view === null) throw new Error('CodeMirror view is missing');
  return view;
}

/** 当前编辑器正文。 */
function editorText(): string {
  return editorView().state.doc.toString();
}

/** 改正文。 */
async function type(markdown: string): Promise<void> {
  await flush(() => {
    const view = editorView();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: markdown } });
  });
}

describe('StrategyEditor', () => {
  test('portals the editor dialog to document.body', async () => {
    // 与回测弹窗同一个理由:交易页根的 container-type 会替它选包含块。
    const view = mount(<StrategyEditor t={t} api={api()} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    view.unmount();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  test('renders the document identity, status, and actions from the real dictionary', async () => {
    const view = mountDialog(<StrategyEditor t={t} api={api()} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    const text = view.text();
    expect(text).toContain(DICT_EN['trading.strategy.editTitle']);
    expect(text).toContain(DICT_EN['trading.strategy.cancel']);
    expect(text).toContain(DICT_EN['trading.strategy.save']);
    expect(text).toContain(DICT_EN['trading.strategy.saved']);
    // 缺 key 时 fallback 会把 key 本身画出来 —— 那正是这次要堵的漏洞。
    expect(text).not.toMatch(/trading\.[a-z]/);
    expect(view.query('.cm-content')?.getAttribute('aria-label')).toBe(DICT_EN['trading.strategy.editorLabel']);
    expect(view.query('header button')?.getAttribute('aria-label')).toBe(DICT_EN['trading.strategy.closeEditor']);
    // 路径必须在编辑器里可见:它回答「我正在改哪个文件」。
    expect(view.query('[data-testid="strategy-editor-path"]')?.textContent).toBe('strategies/main/strategy.md');
    expect(view.query('[data-testid="strategy-editor-input"]')).not.toBeNull();
    expect(view.query('.cm-editor')).not.toBeNull();
    expect(view.query('[data-testid="strategy-editor-status"]')?.getAttribute('data-dirty')).toBe('false');
    view.unmount();
  });

  test('marks the document dirty and enables save after an edit', async () => {
    const view = mountDialog(<StrategyEditor t={t} api={api()} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    expect((view.query('[data-testid="strategy-editor-save"]') as HTMLButtonElement).disabled).toBe(true);

    await type('# New\n');
    expect(view.text()).toContain(DICT_EN['trading.strategy.unsaved']);
    expect(view.query('[data-testid="strategy-editor-status"]')?.getAttribute('data-dirty')).toBe('true');
    expect((view.query('[data-testid="strategy-editor-save"]') as HTMLButtonElement).disabled).toBe(false);
    expect(editorText()).toBe('# New\n');
    view.unmount();
  });

  test('closes on Escape', async () => {
    const close = vi.fn();
    const view = mountDialog(<StrategyEditor t={t} api={api()} strategyId="p1" onClose={close} />);
    await flush(() => {});
    await press('Escape');
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('closes on a backdrop press but not on a press inside the card', async () => {
    const close = vi.fn();
    const view = mountDialog(<StrategyEditor t={t} api={api()} strategyId="p1" onClose={close} />);
    await flush(() => {});
    await flush(() => {
      const card = document.body.querySelector('.dsh-invest-editor-card')!;
      card.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(close).not.toHaveBeenCalled();
    await clickBackdrop();
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('localizes the CodeMirror find panel', async () => {
    const zh = (key: string, params?: Record<string, string | number>): string =>
      interpolate((DICT_ZH as Record<string, string>)[key] ?? key, params);
    const view = mountDialog(<StrategyEditor t={zh} api={api()} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    await flush(() => {
      (document.body.querySelector('.cm-content') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    expect((document.body.querySelector('.cm-textfield') as HTMLInputElement).placeholder).toBe(DICT_ZH['trading.strategy.find']);
    view.unmount();
  });

  test('asks before discarding unsaved changes', async () => {
    const close = vi.fn();
    const view = mountDialog(<StrategyEditor t={t} api={api()} strategyId="p1" onClose={close} />);
    await flush(() => {});
    await type('# New\n');

    await press('Escape');
    expect(close).not.toHaveBeenCalled();
    expect(view.text()).toContain(DICT_EN['trading.strategy.discardAsk']);
    expect(view.text()).toContain(DICT_EN['trading.strategy.discard']);

    // 再按一次 Esc 表示「继续编辑」,不丢正文。
    await press('Escape');
    expect(close).not.toHaveBeenCalled();
    expect(view.text()).not.toContain(DICT_EN['trading.strategy.discardAsk']);
    expect(editorText()).toBe('# New\n');

    // 第一次 Esc 问,点「放弃修改」才真的关。
    await press('Escape');
    await flush(() => { (view.query('[data-testid="strategy-editor-discard"]') as HTMLButtonElement).click(); });
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('keeps the editor open when the discard prompt is declined', async () => {
    const close = vi.fn();
    const view = mountDialog(<StrategyEditor t={t} api={api()} strategyId="p1" onClose={close} />);
    await flush(() => {});
    await type('# New\n');
    await press('Escape');
    await flush(() => { (view.query('[data-testid="strategy-editor-keep"]') as HTMLButtonElement).click(); });
    expect(close).not.toHaveBeenCalled();
    expect(view.text()).not.toContain(DICT_EN['trading.strategy.discardAsk']);
    expect(editorText()).toBe('# New\n');
    view.unmount();
  });

  test('refuses to close while a save is in flight', async () => {
    let release: (saved: { path: string; markdown: string }) => void = () => {};
    const pending = new Promise<{ path: string; markdown: string }>((resolve) => { release = resolve; });
    const close = vi.fn();
    const view = mountDialog(<StrategyEditor t={t} api={api({ writeStrategyDocument: () => pending })} strategyId="p1" onClose={close} />);
    await flush(() => {});
    await type('# New\n');
    await flush(() => { (view.query('[data-testid="strategy-editor-save"]') as HTMLButtonElement).click(); });
    // 请求已经发出:关掉既看不到失败原因,成功回调也会落到已卸载的组件上。
    await press('Escape');
    await clickBackdrop();
    // 关闭按钮与取消也必须禁用:否则「不许关」只在两个出口上成立。
    expect((view.query('header button') as HTMLButtonElement).disabled).toBe(true);
    expect((view.query('[data-testid="strategy-editor-cancel"]') as HTMLButtonElement).disabled).toBe(true);
    expect(close).not.toHaveBeenCalled();
    await flush(() => { release({ path: 'p', markdown: '# New\n' }); });
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('loads, edits, saves, and reports the saved markdown', async () => {
    const save = vi.fn(async (_id: string, markdown: string) => ({ path: 'strategies/main/strategy.md', markdown }));
    const saved = vi.fn();
    const close = vi.fn();
    const view = mountDialog(<StrategyEditor t={t} api={api({ writeStrategyDocument: save })} strategyId="p1" onClose={close} onSaved={saved} />);
    await flush(() => {});
    expect(editorText()).toBe('# Old\n');
    await type('# New\n');
    await flush(() => { (view.query('[data-testid="strategy-editor-save"]') as HTMLButtonElement).click(); });
    expect(save).toHaveBeenCalledWith('p1', '# New\n');
    expect(saved).toHaveBeenCalledWith('# New\n');
    expect(close).toHaveBeenCalled();
    view.unmount();
  });

  test('saves with Ctrl+S / Cmd+S', async () => {
    const save = vi.fn(async (_id: string, markdown: string) => ({ path: 'p', markdown }));
    const close = vi.fn();
    const view = mountDialog(<StrategyEditor t={t} api={api({ writeStrategyDocument: save })} strategyId="p1" onClose={close} />);
    await flush(() => {});
    await type('# New\n');
    await flush(() => {
      (view.query('.cm-content') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    });
    expect(save).toHaveBeenCalledWith('p1', '# New\n');
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('surfaces load/save errors and disables without a writer', async () => {
    const broken = mountDialog(<StrategyEditor t={t} api={api({ async readStrategyDocument() { throw 'read down'; } })} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    expect(broken.text()).toContain('read down');
    expect(broken.query('[data-testid="strategy-editor-load-error"]')).not.toBeNull();
    // 读失败时不能给一个可写的空正文:那会让用户以为文件本来就是空的。
    expect(broken.query('.cm-editor')).toBeNull();
    broken.unmount();

    const writeError = mountDialog(<StrategyEditor t={t} api={api({ async writeStrategyDocument() { throw new Error('save down'); } })} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    await type('# New\n');
    await flush(() => { (writeError.query('[data-testid="strategy-editor-save"]') as HTMLButtonElement).click(); });
    expect(writeError.text()).toContain('save down');
    expect(writeError.query('[data-testid="strategy-editor-save-error"]')).not.toBeNull();
    // 保存失败要留住正文,否则用户的重试没有对象。
    expect(editorText()).toBe('# New\n');
    writeError.unmount();

    const readless = mountDialog(<StrategyEditor t={t} api={{} as TradingApi} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    expect(editorText()).toBe('');
    readless.unmount();

    const stringSave = mountDialog(<StrategyEditor t={t} api={api({ async writeStrategyDocument() { throw 'save string'; } })} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    await type('# New\n');
    await flush(() => { (stringSave.query('[data-testid="strategy-editor-save"]') as HTMLButtonElement).click(); });
    expect(stringSave.text()).toContain('save string');
    stringSave.unmount();

    const noWriter = mountDialog(<StrategyEditor t={t} api={{ async readStrategyDocument() { return { path: 'p', markdown: '# Hi\n' }; } } as unknown as TradingApi} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    expect((noWriter.query('[data-testid="strategy-editor-save"]') as HTMLButtonElement).disabled).toBe(true);
    noWriter.unmount();
  });

  test('retries a failed read instead of leaving the dialog stuck', async () => {
    let attempts = 0;
    const view = mountDialog(<StrategyEditor t={t} api={api({
      async readStrategyDocument() {
        attempts += 1;
        if (attempts === 1) throw new Error('read down');
        return { path: 'strategies/main/strategy.md', markdown: '# Back\n' };
      },
    })} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    expect(view.text()).toContain('read down');
    await flush(() => { (view.query('[data-testid="strategy-editor-retry"]') as HTMLButtonElement).click(); });
    expect(editorText()).toBe('# Back\n');
    expect(view.query('[data-testid="strategy-editor-load-error"]')).toBeNull();
    view.unmount();
  });

  test('translates known host error codes instead of leaking the raw message', async () => {
    const view = mountDialog(<StrategyEditor t={t} api={api({
      async readStrategyDocument() {
        const error = new Error('stale') as Error & { code?: string };
        error.code = 'stale-revision';
        throw error;
      },
    })} strategyId="p1" onClose={vi.fn()} />);
    await flush(() => {});
    // messageOf 优先读稳定 code:同一类失败在编辑器和别处必须是同一句文案。
    expect(view.text()).toContain(DICT_EN['trading.error.staleRevision']);
    expect(view.text()).not.toContain('stale-revision');
    view.unmount();
  });
});
