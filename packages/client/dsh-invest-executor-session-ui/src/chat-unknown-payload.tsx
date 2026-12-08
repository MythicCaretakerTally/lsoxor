// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 未知事件的 payload：折叠展示，长文本截断，不引 JsonBlock。 */
import type { ReactElement } from 'react';
import type { Translate } from './i18n.ts';

const PAYLOAD_LIMIT = 2_000;

function stringify(payload: unknown): string {
  try {
    const text = JSON.stringify(payload, null, 2);
    return text === undefined ? String(payload) : text;
  } catch {
    return String(payload);
  }
}

export interface ChatUnknownPayloadProps {
  readonly unknown: { readonly type: string; readonly payload: unknown };
  readonly t: Translate;
}

/**
 * @param props - 事件类型、payload 与语言面。
 * @returns 折叠块；超出上限只显示截断后的内容与总长度。
 */
export function ChatUnknownPayload({ unknown, t }: ChatUnknownPayloadProps): ReactElement {
  const text = stringify(unknown.payload);
  const truncated = text.length > PAYLOAD_LIMIT;
  return (
    <details className="dsh-invest-executor-session-chat-unknown-payload" data-chat-unknown-payload>
      <summary>{t('executor.chat.unknownEvent', { type: unknown.type })}</summary>
      <pre>{truncated ? text.slice(0, PAYLOAD_LIMIT) : text}</pre>
      {truncated ? <span className="dsh-invest-executor-session-chat-unknown-truncated">{t('executor.chat.unknownTruncated', { total: text.length })}</span> : null}
    </details>
  );
}
