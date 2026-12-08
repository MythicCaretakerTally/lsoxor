// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 一级导航偏好的浏览器落盘（`localStorage`）。
 *
 * 与路径、dataset 快照这些查看偏好同一层：顺序/显隐是「我这次怎么看」，丢了不致命；
 * 它不属于某个工作区，也不该跟着账号/备份走（见 `docs/architecture/13-layout-state.md`）。
 *
 * 键是**全局一份**，不按 scopeKey 分片：导航条是投资 tab 的外壳，不属于某个
 * 工作区。键里带 `v1` 是为了以后换 payload 形状时能干净地换一个键，而不是猜
 * 旧 JSON 的版本。
 *
 * `localStorage` 的三处访问（getItem / setItem / 读取是否存在）都包在 try/catch
 * 里：隐私模式下连读都可能抛 `SecurityError`。读不到时按默认顺序显示；写不进去
 * 时把原因交给编辑器显示，不假装保存成功。
 *
 * @module dsh-invest/client/nav-storage
 */

import {
  normalizeNavPreferenceInput,
  normalizeNavPreferencesDocument,
  type NavPreferenceInput,
  type NavPreferenceRow,
} from '../shared/nav.ts';

/** 全局导航偏好的 localStorage 键（带命名空间与键级版本）。 */
export const NAV_STORAGE_KEY = 'dsh-invest:nav:v1';

/** 一次读取的结果。`available: false` 表示这个浏览器不让我们读/写存储。 */
export interface NavStorageRead {
  readonly pages: readonly NavPreferenceRow[];
  readonly available: boolean;
}

/** 一次写入的结果。 */
export type NavStorageWrite =
  | { readonly ok: true; readonly pages: readonly NavPreferenceRow[] }
  | { readonly ok: false; readonly message: string };

/**
 * 读全局导航偏好。
 *
 * 值坏掉（手改/旧版本）时按空表处理 —— 合并规则会让所有页面按注册顺序显示，
 * 下一次保存会覆盖它。访问本身被拒时 `available: false`，界面据此禁用保存。
 * @returns 页面偏好与存储是否可用。
 */
export function readNavPreferences(): NavStorageRead {
  let storage: Storage;
  try {
    storage = globalThis.localStorage;
  } catch {
    return { pages: [], available: false };
  }
  if (storage === undefined) return { pages: [], available: false };
  try {
    const raw = storage.getItem(NAV_STORAGE_KEY);
    if (raw === null || raw === '') return { pages: [], available: true };
    return { pages: normalizeNavPreferencesDocument(JSON.parse(raw)).pages, available: true };
  } catch {
    // getItem 抛（SecurityError）或 JSON.parse 失败：前者不可用，后者按空表。
    try {
      storage.setItem(`${NAV_STORAGE_KEY}:probe`, '1');
      storage.removeItem(`${NAV_STORAGE_KEY}:probe`);
      return { pages: [], available: true };
    } catch {
      return { pages: [], available: false };
    }
  }
}

/**
 * 写全局导航偏好（数组顺序即顺序）。
 *
 * 写失败必须让调用方知道：偏好没落盘时把弹窗关掉，用户下次打开会发现顺序
 * 还原了，而中间没有任何解释。
 * @param pages - 编辑器提交的页面顺序与显隐。
 * @param now - 写入时刻（测试用）。
 * @returns 落盘后的行，或一句可显示的原因。
 */
export function writeNavPreferences(
  pages: readonly NavPreferenceInput[],
  now: () => number = () => Date.now(),
): NavStorageWrite {
  const checked = normalizeNavPreferenceInput({ pages });
  if (!checked.ok) return { ok: false, message: checked.message };
  const updatedAt = now();
  const rows: NavPreferenceRow[] = checked.pages.map((page, index) => ({
    id: page.id,
    position: index,
    visible: page.visible,
    updatedAt,
  }));
  let storage: Storage;
  try {
    storage = globalThis.localStorage;
  } catch (error) {
    return { ok: false, message: `浏览器不允许访问本地存储：${error instanceof Error ? error.message : String(error)}` };
  }
  if (storage === undefined) return { ok: false, message: '浏览器没有提供 localStorage。' };
  try {
    storage.setItem(NAV_STORAGE_KEY, JSON.stringify({
      schemaVersion: 1,
      pages: rows,
      updatedAt,
    }));
    return { ok: true, pages: rows };
  } catch (error) {
    return { ok: false, message: `浏览器不能保存导航偏好：${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * 清掉导航偏好（诊断/测试用；产品里没有「恢复默认」入口）。
 * @returns 是否真的删了。
 */
export function clearNavPreferences(): boolean {
  try {
    globalThis.localStorage?.removeItem(NAV_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
