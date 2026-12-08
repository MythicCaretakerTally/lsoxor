// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 测试里的 `dsh-invest/client` 替身。
 *
 * 生产代码只借核心的页头、`loadSources` 与 `openSymbolPicker`；测试不加载核心
 * 浏览器产物（那是宿主 loader 的 CJS factory），所以把这三条换成源码页头 + 空实现。
 *
 * @module dsh-invest-schedule/tests/client/core-client-stub
 */

export { PageHeader } from '../../../dsh-invest/src/client/pages/page-header.tsx';

import type { SymbolSearchPick } from '../../../dsh-invest/src/client/symbol-picker.ts';

/** 测试里不打开真实弹窗；需要选标的的用例自己注入。 */
export async function openSymbolPicker(): Promise<SymbolSearchPick | undefined> {
  return undefined;
}

/** 测试里没有 `/sources`；给空表，表单仍可手填市场 id。 */
export async function loadSources(): Promise<{
  readonly sources: readonly { readonly id: string; readonly label: { readonly zh: string; readonly en: string } }[];
  readonly fromCache: boolean;
}> {
  return { sources: [], fromCache: false };
}
