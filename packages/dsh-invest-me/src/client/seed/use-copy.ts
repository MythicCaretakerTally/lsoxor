/**
 * 二级页共用的复制状态:成功亮 1.5 秒,失败留一句可读说明。
 *
 * 剪贴板 API 在旧浏览器/无权限时可能缺席或抛错;两种情况都归到 `failed`,由页面
 * 自己用当前语言说一句,而不是让按钮看起来没反应。
 *
 * @module dsh-invest-me/client/seed/use-copy
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/** 复制状态。 */
export interface CopyState {
  readonly key?: string;
  readonly copied: boolean;
  readonly failed: boolean;
}

/** 复制动作与状态。 */
export interface CopyHandle {
  readonly state: CopyState;
  copy(key: string, value: string): void;
}

/**
 * 造一个复制句柄。
 * @returns 状态与动作。
 */
export function useCopy(): CopyHandle {
  const [state, setState] = useState<CopyState>({ copied: false, failed: false });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    if (timer.current !== undefined) clearTimeout(timer.current);
  }, []);

  const copy = useCallback((key: string, value: string) => {
    const clipboard = (globalThis as {
      navigator?: { clipboard?: { writeText?(text: string): Promise<void> } };
    }).navigator?.clipboard;
    const write = clipboard?.writeText;
    if (typeof write !== 'function') {
      setState({ copied: false, failed: true });
      return;
    }
    void write.call(clipboard, value).then(() => {
      setState({ key, copied: true, failed: false });
      if (timer.current !== undefined) clearTimeout(timer.current);
      timer.current = setTimeout(() => { setState({ copied: false, failed: false }); }, 1500);
    }).catch(() => {
      setState({ copied: false, failed: true });
    });
  }, []);

  return { state, copy };
}
