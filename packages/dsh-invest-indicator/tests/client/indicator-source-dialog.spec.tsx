// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 指标库管理：官方源只读状态、第三方来源、失败重试与 Git 字段。
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { flush, mount } from './helpers/kit.ts';
import { translatorFor } from '../../src/client/i18n.ts';
import { SourceDialog } from '../../src/client/picker/source-dialog.tsx';
import type { LibrarySource } from '../../src/client/picker/library.ts';

const t = translatorFor('zh');

const source = (over: Partial<LibrarySource>): LibrarySource => ({
  id: 'official', slug: 'dsh-invest-official-indicators', kind: 'official',
  url: 'https://raw.githubusercontent.com/LinXueyuanStdio/dsh-invest-official-indicators/main/index.json',
  title: { zh: '官方指标库', en: 'Official indicators' }, version: '1.0.0', revision: 1,
  trusted: true, fetchedAt: '', count: 143, ...over,
});

afterEach(() => { document.body.innerHTML = ''; });

describe('指标库管理', () => {
  it('官方源只显示状态，不把后端校验原文丢给用户', async () => {
    const view = mount(createElement(SourceDialog, {
      sources: [source({ lastError: '指标库地址不能指向本机或私网' })],
      loading: false, locale: 'zh', t, close: () => {},
      add: async () => {}, remove: async () => {}, refresh: async () => {},
      revisions: async () => [], rollback: async () => {},
      preview: async () => ({ currentRevision: 1, revision: 1, version: '1.0.0', inserted: 0, updated: 0, removed: 0 }),
    }));
    await flush(() => {});
    expect(document.body.textContent).toContain('同步失败');
    expect(document.body.textContent).toContain('重试');
    expect(document.body.textContent).not.toContain('不能指向本机或私网');
    expect(document.body.textContent).toContain('还没有第三方来源');
    view.unmount();
  });

  it('第三方源可移除，重试只刷新该来源', async () => {
    const refreshed: (string | undefined)[] = [];
    const view = mount(createElement(SourceDialog, {
      sources: [
        source({}),
        source({ id: 'third', slug: 'acme', kind: 'thirdparty', title: { zh: 'Acme 指标库', en: 'Acme' }, lastError: 'boom' }),
      ],
      loading: false, locale: 'zh', t, close: () => {},
      add: async () => {}, remove: async () => {},
      refresh: async (id) => { refreshed.push(id); },
      revisions: async () => [], rollback: async () => {},
      preview: async () => ({ currentRevision: 1, revision: 1, version: '1.0.0', inserted: 0, updated: 0, removed: 0 }),
    }));
    await flush(() => {});
    const retry = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-source-retry')][0];
    await flush(() => { retry?.click(); });
    expect(refreshed).toEqual(['third']);
    expect(document.querySelector('.dsh-invest-source-remove')).not.toBeNull();
    view.unmount();
  });

  it('检查更新先显示差异，确认后才刷新来源', async () => {
    const refreshed: (string | undefined)[] = [];
    const view = mount(createElement(SourceDialog, {
      sources: [source({ revision: 1 })], loading: false, locale: 'zh', t, close: () => {},
      add: async () => {}, remove: async () => {},
      refresh: async (id) => { refreshed.push(id); },
      revisions: async () => [],
      rollback: async () => {},
      preview: async () => ({ currentRevision: 1, revision: 2, version: '1.1.0', inserted: 2, updated: 1, removed: 0 }),
    }));
    await flush(() => {});
    const check = document.querySelector<HTMLButtonElement>('[aria-label="检查更新"]');
    await flush(() => { check?.click(); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(document.body.textContent).toContain('r1 → r2');
    expect(document.body.textContent).toContain('+2');
    expect(refreshed).toEqual([]);
    const apply = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-source-preview-actions button')]
      .find((button) => button.textContent === '更新');
    await flush(() => { apply?.click(); });
    expect(refreshed).toEqual(['official']);
    view.unmount();
  });

  it('历史版本可以回退到旧 revision', async () => {
    const rolled: [string, number][] = [];
    const view = mount(createElement(SourceDialog, {
      sources: [source({ revision: 2 })], loading: false, locale: 'zh', t, close: () => {},
      add: async () => {}, remove: async () => {}, refresh: async () => {},
      revisions: async () => [
        { revision: 2, version: '1.0.1', fetchedAt: '' },
        { revision: 1, version: '1.0.0', fetchedAt: '' },
      ],
      rollback: async (id, revision) => { rolled.push([id, revision]); },
      preview: async () => ({ currentRevision: 2, revision: 2, version: '1.0.1', inserted: 0, updated: 0, removed: 0 }),
    }));
    await flush(() => {});
    const history = document.querySelector<HTMLButtonElement>('[aria-label="历史版本"]');
    await flush(() => { history?.click(); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(document.body.textContent).toContain('历史版本');
    const restore = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-source-history-row button')]
      .find((button) => button.textContent === '回退');
    await flush(() => { restore?.click(); });
    expect(rolled).toEqual([['official', 1]]);
    view.unmount();
  });

  it('HTTPS 只显示一个地址输入，Git 才展开路径与引用', async () => {
    const view = mount(createElement(SourceDialog, {
      sources: [source({})], loading: false, locale: 'zh', t, close: () => {},
      add: async () => {}, remove: async () => {}, refresh: async () => {},
      revisions: async () => [], rollback: async () => {},
      preview: async () => ({ currentRevision: 1, revision: 1, version: '1.0.0', inserted: 0, updated: 0, removed: 0 }),
    }));
    await flush(() => {});
    const form = document.querySelector<HTMLFormElement>('.dsh-invest-source-form')!;
    expect(form.querySelectorAll('input')).toHaveLength(1);
    const git = [...form.querySelectorAll<HTMLButtonElement>('.dsh-invest-source-transport button')]
      .find((button) => button.textContent?.includes('Git'));
    await flush(() => { git?.click(); });
    expect(form.querySelectorAll('input')).toHaveLength(3);
    view.unmount();
  });
});
