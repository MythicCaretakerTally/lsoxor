// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 行级复制的纯文本：只取用户语义，不取内部 id/seq。 */
import { formatChatClock } from './chat-clock.ts';
import type { ChatRow } from './chat-row-model.ts';
import type { Translate } from './i18n.ts';

/**
 * 把一行摊成可读纯文本：标题、一行元信息（事件 · 状态 · 时间）、正文、字段逐行。
 * @param row - 对话行。
 * @param t - 语言面（时间模板）。
 * @returns 多行纯文本，固定顺序、空项整行省略。
 */
export function chatRowText(row: ChatRow, t: Translate): string {
  const lines: string[] = [row.title];
  const meta = [row.event, row.status?.label, formatChatClock(row.time, t)]
    .filter((part): part is string => part !== undefined && part !== '')
    .join(' · ');
  if (meta !== '') lines.push(meta);
  if (row.body !== undefined && row.body !== '') lines.push(row.body);
  for (const field of row.fields ?? []) lines.push(`${field.label}: ${field.value}`);
  return lines.join('\n');
}
