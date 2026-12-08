// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 一个模块的渲染槽：被设置隐藏时返回 null，否则用 CSS `order` 排在设置里的位置。
 *
 * 顶层容器（`.dsh-invest-market-page`）是 flex column，所以 `order` 直接决定模块
 * 先后，不需要把页面的 JSX 改写成按数组渲染；隐藏时连组件都不挂载，模块自己的
 * 订阅随之消失（配合 `useDataset` 的 `enabled` 双保险）。
 *
 * @module dsh-invest-market/client/components/module-slot
 */

import type { ReactNode } from 'react';
import type { ModulePrefsView } from '../module-prefs.ts';

/** 模块槽。 */
export function ModuleSlot(props: {
  readonly prefs: ModulePrefsView;
  readonly id: string;
  readonly children: ReactNode;
}): ReactNode {
  const { prefs, id, children } = props;
  if (!prefs.enabled(id)) return null;
  return (
    <div className="dsh-invest-market-module" style={{ order: prefs.order(id) }} data-module-slot={id}>
      {children}
    </div>
  );
}
