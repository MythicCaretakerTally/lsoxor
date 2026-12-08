// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { attachPageHistory, type PageHistoryLike, type PageHistoryWindow } from '../../src/client/pages/back-history.ts';
import { createPages } from '../../src/client/invest/pages.ts';

/** 一条历史记录；测试只关心 state 与游标位置。 */
interface Entry {
  readonly state: unknown;
}

/**
 * 假浏览器历史：`go` 同步派发 popstate，让用例不用等任务队列。
 * @returns 历史、窗口与「用户按了返回」的模拟入口。
 */
function fakeBrowser() {
  const entries: Entry[] = [{ state: null }];
  let index = 0;
  const listeners = new Set<(event: PopStateEvent) => void>();
  const pushes: unknown[] = [];
  const pushThrows = { value: false };
  const emit = (): void => {
    const event = { state: entries[index]?.state ?? null } as PopStateEvent;
    for (const listener of [...listeners]) listener(event);
  };
  const history: PageHistoryLike = {
    get state() { return entries[index]?.state ?? null; },
    pushState(state) {
      if (pushThrows.value) throw new Error('denied');
      pushes.push(state);
      entries.splice(index + 1, entries.length, { state });
      index += 1;
    },
    go(delta) {
      index = Math.min(entries.length - 1, Math.max(0, index + delta));
      emit();
    },
  };
  const target: PageHistoryWindow = {
    addEventListener(_type, listener) { listeners.add(listener); },
    removeEventListener(_type, listener) { listeners.delete(listener); },
  };
  return {
    history,
    target,
    entries,
    index: () => index,
    userBack: () => {
      index = Math.max(0, index - 1);
      emit();
    },
    pushes,
    pushThrows,
  };
}

function openPage(pages: ReturnType<typeof createPages>, kind = 'x'): void {
  pages.register({ kind, title: () => kind, component: () => null });
  pages.open({ kind, params: {} });
}

describe('attachPageHistory', () => {
  it('每打开一页压一条带深度的历史；UI 退栈用 go 把游标带回去', () => {
    const browser = fakeBrowser();
    const pages = createPages();
    const detach = attachPageHistory({ pages, history: browser.history, target: browser.target });
    openPage(pages);
    expect(browser.entries).toHaveLength(2);
    expect(browser.history.state).toMatchObject({ dshInvestPageDepth: 1 });
    openPage(pages, 'y');
    expect(browser.entries).toHaveLength(3);
    expect(browser.history.state).toMatchObject({ dshInvestPageDepth: 2 });

    pages.back();
    expect(pages.stack()).toHaveLength(1);
    expect(browser.index()).toBe(1);
    detach();
  });

  it('浏览器后退按目标深度退栈；一次后退退一步', () => {
    const browser = fakeBrowser();
    const pages = createPages();
    const detach = attachPageHistory({ pages, history: browser.history, target: browser.target });
    openPage(pages);
    openPage(pages, 'y');
    browser.userBack();
    expect(pages.stack()).toHaveLength(1);
    browser.userBack();
    expect(pages.stack()).toHaveLength(0);
    detach();
  });

  it('浏览器一次退多级时按目标深度一起退', () => {
    const browser = fakeBrowser();
    const pages = createPages();
    const detach = attachPageHistory({ pages, history: browser.history, target: browser.target });
    openPage(pages);
    openPage(pages, 'y');
    openPage(pages, 'z');
    browser.history.go(-3);
    expect(pages.stack()).toHaveLength(0);
    detach();
  });

  it('closeAll 只把游标退回，不再触发退栈', () => {
    const browser = fakeBrowser();
    const pages = createPages();
    const detach = attachPageHistory({ pages, history: browser.history, target: browser.target });
    openPage(pages);
    openPage(pages, 'y');
    pages.closeAll();
    expect(pages.stack()).toHaveLength(0);
    expect(browser.index()).toBe(0);
    detach();
  });

  it('pushState 被拒时不抛错，页面栈仍可正常退', () => {
    const browser = fakeBrowser();
    browser.pushThrows.value = true;
    const pages = createPages();
    const warnings: string[] = [];
    const detach = attachPageHistory({
      pages,
      history: browser.history,
      target: browser.target,
      warn: (message) => { warnings.push(message); },
    });
    expect(() => { openPage(pages); }).not.toThrow();
    expect(pages.stack()).toHaveLength(1);
    expect(warnings).toHaveLength(1);
    pages.back();
    expect(pages.stack()).toHaveLength(0);
    detach();
  });

  it('卸载时把本模块压入的条目退回去，并移除监听', () => {
    const browser = fakeBrowser();
    const pages = createPages();
    const detach = attachPageHistory({ pages, history: browser.history, target: browser.target });
    openPage(pages);
    openPage(pages, 'y');
    detach();
    expect(browser.index()).toBe(0);
    const before = pages.stack().length;
    browser.userBack();
    expect(pages.stack()).toHaveLength(before);
  });

  it('挂载时页面栈已经开着：补齐到当前深度', () => {
    const browser = fakeBrowser();
    const pages = createPages();
    openPage(pages);
    openPage(pages, 'y');
    const detach = attachPageHistory({ pages, history: browser.history, target: browser.target });
    expect(browser.entries).toHaveLength(3);
    expect(browser.index()).toBe(2);
    detach();
  });
});
