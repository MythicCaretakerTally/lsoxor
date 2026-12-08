// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 表格呈现偏好:默认值、归一化、localStorage 失败时的降级,以及共享 store。
 *
 * 纯函数(read/write/normalize)刻意不依赖 jsdom 的全局 `localStorage`:用例注入
 * 自己的 Storage,才能把「读抛错」「写抛错」「没有存储」三种环境各自钉住 ——
 * 它们的失败形态不一样,而在浏览器里都表现为「设置没保存」。
 *
 * store 那组用例反过来**必须**走全局存储:它就是绑在 `localStorage` 上的单例,
 * 用替身注入会把「两个表面共享同一份快照」这件事测掉包。每条前后都清存储并
 * 丢掉快照,避免用例互相带状态。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TABLE_PREFS,
  HOTBAR_KEYS,
  TABLE_PREFS_STORAGE_KEY,
  getTablePrefsSnapshot,
  normalizeTablePrefs,
  readTablePrefs,
  resetTablePrefsStoreForTests,
  setTablePrefs,
  subscribeTablePrefs,
  writeTablePrefs,
  type TablePrefs,
} from '../../src/client/table-prefs.ts';

/** 一个内存 Storage(可指定读/写抛错)。 */
function fakeStorage(
  initial: Record<string, string> = {},
  options: { throwOnRead?: boolean; throwOnWrite?: boolean } = {},
): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    clear: () => { map.clear(); },
    getItem: (key: string) => {
      if (options.throwOnRead === true) throw new Error('denied');
      return map.get(key) ?? null;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { map.delete(key); },
    setItem: (key: string, value: string) => {
      if (options.throwOnWrite === true) throw new Error('quota');
      map.set(key, value);
    },
  } as Storage;
}

/** 一份每项都偏离默认值的偏好,用来证明往返不丢字段。 */
const CUSTOM: TablePrefs = {
  iconStyle: 'monochrome',
  fullNames: true,
  symbolPanel: false,
  resizable: false,
  colorBySign: false,
  colorStrength: true,
  redNegativeFunding: true,
  candleColors: true,
  summaryRow: true,
  hotbar: { group: false, search: true, filter: false, rowmode: true, columns: false, more: true },
  hotbarOrder: ['more', 'search', 'filter', 'rowmode', 'columns', 'group'],
  openGroupId: 'g2',
  columnWidths: { 'dsh-invest-watchlist:name': 240 },
};

describe('表格呈现偏好', () => {
  it('默认值:符号按涨跌上色,工具栏默认顺序与全开', () => {
    expect(DEFAULT_TABLE_PREFS.colorBySign).toBe(true);
    expect(DEFAULT_TABLE_PREFS.hotbarOrder).toEqual(['group', 'search', 'filter', 'rowmode', 'columns', 'more']);
    expect(DEFAULT_TABLE_PREFS.iconStyle).toBe('show');
    // 设计稿(table-setting-hotbar.png)里 Summary row 是 ON。
    expect(DEFAULT_TABLE_PREFS.summaryRow).toBe(true);
    expect(DEFAULT_TABLE_PREFS.hotbar).toEqual({
      group: true, search: true, filter: true, rowmode: true, columns: true, more: true,
    });
    expect(HOTBAR_KEYS).toEqual(DEFAULT_TABLE_PREFS.hotbarOrder);
    // 「首先打开」的缺省是空串 = 全部,与「没有选过」是同一件事(不需要哨兵值)。
    expect(DEFAULT_TABLE_PREFS.openGroupId).toBe('');
    expect(DEFAULT_TABLE_PREFS.columnWidths).toEqual({});
    // 归一化返回的是副本:调用方改它不该污染导出的默认值。
    const copy = normalizeTablePrefs(null);
    expect(copy).toEqual(DEFAULT_TABLE_PREFS);
    copy.hotbar.search = false;
    copy.hotbarOrder = ['more'];
    expect(DEFAULT_TABLE_PREFS.hotbar.search).toBe(true);
    expect(DEFAULT_TABLE_PREFS.hotbarOrder).toHaveLength(6);
  });

  it('写进去再读回来,每个字段都还原', () => {
    const storage = fakeStorage();
    writeTablePrefs(CUSTOM, storage);
    expect(readTablePrefs(storage)).toEqual(CUSTOM);
    expect(storage.getItem(TABLE_PREFS_STORAGE_KEY)).toContain('monochrome');
  });

  it('未知图标风格/未知布尔值/非对象输入逐个字段退回默认', () => {
    expect(normalizeTablePrefs({ iconStyle: 'neon' }).iconStyle).toBe('show');
    expect(normalizeTablePrefs({ iconStyle: 'hide' }).iconStyle).toBe('hide');
    // 字符串 "false" 不是 false:存储里写坏的布尔值只能退回默认。
    expect(normalizeTablePrefs({ colorBySign: 'false' }).colorBySign).toBe(true);
    expect(normalizeTablePrefs({ fullNames: 1 }).fullNames).toBe(true);
    expect(normalizeTablePrefs(null)).toEqual(DEFAULT_TABLE_PREFS);
    expect(normalizeTablePrefs('nope')).toEqual(DEFAULT_TABLE_PREFS);
    expect(normalizeTablePrefs(undefined)).toEqual(DEFAULT_TABLE_PREFS);
  });

  it('工具栏显隐逐键归一:缺的键补默认,写坏的值退回默认', () => {
    expect(normalizeTablePrefs({ hotbar: { search: false, rowmode: false } }).hotbar).toEqual({
      group: true, search: false, filter: true, rowmode: false, columns: true, more: true,
    });
    expect(normalizeTablePrefs({ hotbar: { more: 'no', columns: null } }).hotbar).toEqual(
      DEFAULT_TABLE_PREFS.hotbar,
    );
    expect(normalizeTablePrefs({ hotbar: 'x' }).hotbar).toEqual(DEFAULT_TABLE_PREFS.hotbar);
  });

  it('工具栏顺序:去重、丢掉未知键、缺的键按默认顺序补在后面', () => {
    expect(normalizeTablePrefs({ hotbarOrder: ['more', 'more', 'search'] }).hotbarOrder)
      .toEqual(['more', 'search', 'group', 'filter', 'rowmode', 'columns']);
    expect(normalizeTablePrefs({ hotbarOrder: ['nope', 7] }).hotbarOrder).toEqual(HOTBAR_KEYS);
    expect(normalizeTablePrefs({ hotbarOrder: 'nope' }).hotbarOrder).toEqual(HOTBAR_KEYS);
    expect(normalizeTablePrefs({ hotbarOrder: [...HOTBAR_KEYS].reverse() }).hotbarOrder)
      .toEqual([...HOTBAR_KEYS].reverse());
    // 每个键都只能出现一次:工具栏重复渲染会画出两个 search 框。
    const order = normalizeTablePrefs({ hotbarOrder: ['search', 'search', 'search'] }).hotbarOrder;
    expect(new Set(order).size).toBe(HOTBAR_KEYS.length);
  });

  it('「首先打开」的分组 id 只接受字符串,写坏的值退回「全部」', () => {
    expect(normalizeTablePrefs({ openGroupId: 'g2' }).openGroupId).toBe('g2');
    expect(normalizeTablePrefs({ openGroupId: '' }).openGroupId).toBe('');
    // 存储里可能是别的版本/别的分支写下的值:非字符串一律当成「没选过」。
    expect(normalizeTablePrefs({ openGroupId: 7 }).openGroupId).toBe('');
    expect(normalizeTablePrefs({ openGroupId: null }).openGroupId).toBe('');
    expect(normalizeTablePrefs({ openGroupId: { id: 'g2' } }).openGroupId).toBe('');
  });

  it('坏 JSON 与空串都退回默认', () => {
    expect(readTablePrefs(fakeStorage({ [TABLE_PREFS_STORAGE_KEY]: '{' }))).toEqual(DEFAULT_TABLE_PREFS);
    expect(readTablePrefs(fakeStorage({ [TABLE_PREFS_STORAGE_KEY]: '' }))).toEqual(DEFAULT_TABLE_PREFS);
  });

  it('没有存储时失败开放:读给默认,写不抛', () => {
    expect(readTablePrefs(null)).toEqual(DEFAULT_TABLE_PREFS);
    expect(() => writeTablePrefs(CUSTOM, null)).not.toThrow();
  });

  it('存储抛错时失败开放:读给默认,写不抛', () => {
    const throwing = fakeStorage({}, { throwOnRead: true, throwOnWrite: true });
    expect(readTablePrefs(throwing)).toEqual(DEFAULT_TABLE_PREFS);
    expect(() => writeTablePrefs(CUSTOM, throwing)).not.toThrow();
  });

  it('写之前先归一:坏值不会被落盘', () => {
    const storage = fakeStorage();
    writeTablePrefs({ ...CUSTOM, iconStyle: 'neon' as TablePrefs['iconStyle'] }, storage);
    expect(readTablePrefs(storage).iconStyle).toBe('show');
  });

  it('localStorage 的读取本身抛错时也退到默认(不把隐私模式当错误)', () => {
    const getter = vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(readTablePrefs()).toEqual(DEFAULT_TABLE_PREFS);
    expect(() => writeTablePrefs(CUSTOM)).not.toThrow();
    getter.mockRestore();
  });

  it('写到注入的存储里:内容就是归一化后的完整偏好', () => {
    const storage = fakeStorage();
    writeTablePrefs(CUSTOM, storage);
    expect(JSON.parse(storage.getItem(TABLE_PREFS_STORAGE_KEY) ?? '{}'))
      .toMatchObject({ iconStyle: 'monochrome', hotbarOrder: CUSTOM.hotbarOrder });
  });
});

describe('呈现偏好 store(同页两个表面共享)', () => {
  /*
   * store 读的是 `globalThis.localStorage`，所以这里必须让它指向一个**可被 spy**
   * 的 Storage。jsdom 的 Storage 实例在 Node 22/24 下不可扩展 —— `vi.spyOn` 会
   * 静默装不上（写盘成功、计数仍是 0），只在 Node 25 上碰巧能过。注入一个普通对象
   * 既隔离了用例，也不依赖宿主环境的实现细节。
   */
  let storage: Storage;
  beforeEach(() => {
    storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    resetTablePrefsStoreForTests();
  });

  afterEach(() => {
    resetTablePrefsStoreForTests();
    vi.unstubAllGlobals();
  });

  it('快照在两次通知之间是同一个引用(useSyncExternalStore 的前提)', () => {
    expect(getTablePrefsSnapshot()).toBe(getTablePrefsSnapshot());
    expect(getTablePrefsSnapshot()).toEqual(DEFAULT_TABLE_PREFS);
  });

  it('setTablePrefs 与最新值合并、归一化,并且一次写盘', () => {
    const setItem = vi.spyOn(localStorage, 'setItem');
    try {
      setTablePrefs({ fullNames: false });
      // 第二次只改工具栏顺序:fullNames 是**上一次写入之后**的值,不是默认值。
      const next = setTablePrefs({ hotbarOrder: ['more'] });
      expect(next.fullNames).toBe(false);
      expect(next.hotbarOrder).toEqual(['more', 'group', 'search', 'filter', 'rowmode', 'columns']);
      expect(setItem).toHaveBeenCalledTimes(2);
      // 落盘的是归一化后的完整偏好,不是 patch。
      const raw = JSON.parse(localStorage.getItem(TABLE_PREFS_STORAGE_KEY) ?? '{}');
      expect(raw.fullNames).toBe(false);
      expect(raw.hotbarOrder).toEqual(['more', 'group', 'search', 'filter', 'rowmode', 'columns']);
      expect(readTablePrefs()).toEqual(next);
    } finally {
      setItem.mockRestore();
    }
  });

  it('值没变就不写盘、不通知;变了才通知所有订阅者', () => {
    const seen: string[] = [];
    const off = subscribeTablePrefs(() => { seen.push(getTablePrefsSnapshot().iconStyle); });
    setTablePrefs({ iconStyle: 'show' });
    expect(seen).toEqual([]);
    setTablePrefs({ iconStyle: 'monochrome' });
    expect(seen).toEqual(['monochrome']);
    off();
    setTablePrefs({ iconStyle: 'hide' });
    expect(seen).toEqual(['monochrome']);
  });

  it('reset 后重新从存储读:丢掉的是内存快照,不是用户写下的值', () => {
    writeTablePrefs({ ...DEFAULT_TABLE_PREFS, fullNames: true });
    // store 还没读过:第一次读就会拿到存储里的值。
    expect(getTablePrefsSnapshot().fullNames).toBe(true);
    // 模拟另一个上下文写盘:reset 之后取到的是存储里的新值,不是旧快照。
    writeTablePrefs({ ...DEFAULT_TABLE_PREFS, fullNames: false, iconStyle: 'monochrome' });
    expect(getTablePrefsSnapshot().fullNames).toBe(true);
    resetTablePrefsStoreForTests();
    expect(getTablePrefsSnapshot().fullNames).toBe(false);
    expect(getTablePrefsSnapshot().iconStyle).toBe('monochrome');
  });

  it('列宽只收合理区间内的整数', () => {
    const prefs = normalizeTablePrefs({
      columnWidths: { a: 120, b: -1, c: 'x', d: 99999, e: 20.4 },
    });
    expect(prefs.columnWidths).toEqual({ a: 120, e: 20 });
    // 旧版本没有这个字段。
    expect(normalizeTablePrefs({}).columnWidths).toEqual({});
  });
});
