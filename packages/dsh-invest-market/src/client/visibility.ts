// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分类页的可见性门。
 *
 * 壳把访问过的分类页都留在树上（切回来不丢滚动与翻页状态），但同一时刻只有当前
 * 页在视野里。隐藏页继续持着 dataset 订阅会一起收帧、一起重渲染 —— 峰值几十条
 * 订阅。这个 context 由壳按「当前页 + 根节点在视口内 + 文档可见」给值，
 * `useDataset` 读它决定要不要（重新）订阅；不可见就退订，可见回来再订阅。
 *
 * 详情 tab 由注册表包一层 provider（`ctx.visible`）；模板等壳外消费方读不到
 * provider，按可见处理。
 *
 * @module dsh-invest-market/client/visibility
 */

import { createContext, useEffect, useState } from 'react';

/** 子树里的 dataset 是否该订阅。 */
export const MarketVisibilityContext = createContext(true);

/** 文档此刻是否可见（无 document 时按可见处理）。 */
function readDocumentVisible(): boolean {
  try {
    if (typeof document === 'undefined') return true;
    return document.visibilityState !== 'hidden';
  } catch {
    return true;
  }
}

/**
 * 跟随文档可见性；浏览器切到后台标签页时返回 false。
 * @returns 文档此刻是否可见。
 */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(readDocumentVisible);
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onChange = (): void => { setVisible(readDocumentVisible()); };
    document.addEventListener('visibilitychange', onChange);
    return () => { document.removeEventListener('visibilitychange', onChange); };
  }, []);
  return visible;
}

/**
 * 跟随元素是否在视口内；没有 IntersectionObserver（测试/旧浏览器）时按可见处理。
 *
 * 只覆盖整页被藏起来的情况（侧栏收起、宿主把面板 `display:none`）—— 分类页之间的
 * 切换由壳按 `activeId` 直接给值，不必等观察器。
 * @param target - 根元素 ref。
 * @returns 元素此刻是否在视口内。
 */
export function useElementVisible(target: { readonly current: Element | null }): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const node = target.current;
    if (node === null || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    let observer: IntersectionObserver;
    try {
      observer = new IntersectionObserver((entries) => {
        const latest = entries[entries.length - 1];
        if (latest !== undefined) setVisible(latest.isIntersecting);
      });
      observer.observe(node);
    } catch {
      setVisible(true);
      return undefined;
    }
    return () => { observer.disconnect(); };
  }, [target]);
  return visible;
}
