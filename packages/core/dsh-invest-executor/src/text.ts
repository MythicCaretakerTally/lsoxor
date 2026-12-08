// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 日志的 `text` 字段上限；与 session-format 的 payload guard 保持一致。 */
export const EVENT_TEXT_MAX = 200;

const CONTROL = /[\u0000-\u001f\u007f]+/g;

function collapse(value: string): string {
  return value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * 事件里的短文本（rationale/error/requestId）必须过格式层的 `text` 校验：
 * 无控制字符、非空、≤200 字符。原始错误与理由来自外部，先折叠再截断，绝不原样落盘。
 */
export function eventText(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? collapse(value) : '';
  if (text === '') return fallback;
  return text.length <= EVENT_TEXT_MAX ? text : text.slice(0, EVENT_TEXT_MAX).trimEnd();
}

/** 可选文本：折叠后为空就当作没给，避免写出非法的空字符串字段。 */
export function optionalEventText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = collapse(value);
  if (text === '') return undefined;
  return text.length <= EVENT_TEXT_MAX ? text : text.slice(0, EVENT_TEXT_MAX).trimEnd();
}
