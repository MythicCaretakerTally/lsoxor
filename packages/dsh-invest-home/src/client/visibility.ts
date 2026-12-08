// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 首页整页的可见性：元素在视口内 **且** 文档可见。
 *
 * 卡片自己有按卡槽的观察器；布局、7×24 信息流、热榜三条按整页订阅，收起侧栏/
 * 切走页签后不能继续收帧。首页把这一份值折进每个 tab 的 `active`，订阅方不必
 * 各自再装一个观察器。
 *
 * @module dsh-invest-home/client/visibility
 */

import { useEffect, useState } from 'react';

/** 文档此刻是否可见（无 document 时按可见处理）。 */
function readDocumentVisible(): boolean {
  try {
    if (typeof document === 'undefined') return true;
    return document.visibilityState !== 'hidden';
  } catch {
    return true;
  }
}

/** 跟随文档可见性；浏览器切到后台标签页时返回 false。 */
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
