// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 行内操作座位：目前只有复制；第三方动作等注册表（见 ticket 08）。 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { chatRowText } from './chat-row-text.ts';
import type { ChatRow } from './chat-row-model.ts';
import type { Translate } from './i18n.ts';

const COPY_FEEDBACK_MS = 1_200;

export interface ChatRowActionsProps {
  readonly row: ChatRow;
  readonly t: Translate;
}

/**
 * 行内复制按钮。失败静默：这是可选便利，不是业务动作。
 * @param props - 行与语言面。
 * @returns id 为复制的按钮；成功后短暂换成勾选态。
 */
export function ChatRowActions({ row, t }: ChatRowActionsProps): ReactElement {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  const label = copied ? t('executor.chat.row.copied') : t('executor.chat.row.copy');
  const onCopy = (): void => {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (clipboard === undefined) return;
    void clipboard.writeText(chatRowText(row, t)).then(() => {
      setCopied(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { setCopied(false); timer.current = null; }, COPY_FEEDBACK_MS);
    }).catch(() => { /* 剪贴板被拒：不改变任何界面状态 */ });
  };
  return (
    <button
      type="button"
      className="dsh-invest-executor-session-chat-row-action"
      data-chat-row-action
      data-copied={copied || undefined}
      aria-label={label}
      title={label}
      onClick={onCopy}
    >
      {copied ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg>
      )}
    </button>
  );
}
