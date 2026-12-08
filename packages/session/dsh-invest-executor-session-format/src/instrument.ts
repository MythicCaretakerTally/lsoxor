/**
 * 事件里的结构化标的：`venue + ticker`，可选规范市场键。
 *
 * 日志只写结构，不写 `venue:market:ticker` 展示串 —— 读侧要的是三个字段，
 * 从串里再拆一次既多一种语法，也会把「展示怎么写」变成协议。
 *
 * @module dsh-invest-executor-session-format/instrument
 */

import { SessionFormatError } from './errors.ts';

const CONTROL = /[\u0000-\u001f\u007f]/;

function invalid(group: string, detail: string): never {
  throw new SessionFormatError('invalid-event', `${group} ${detail}`);
}

function field(value: unknown, group: string, label: string): void {
  if (typeof value !== 'string' || value === '' || value.length > 200 || CONTROL.test(value)) {
    invalid(group, `${label} must be a non-empty string of at most 200 characters`);
  }
}

/**
 * 校验一条标的载荷，字段就是全部合法键。
 * @param value - 待校验值。
 * @param group - 事件组（order / fill / risk …）。
 * @param label - 出错时的字段路径。
 * @throws 形状不符时抛 `SessionFormatError('invalid-event')`。
 */
export function assertInstrumentField(value: unknown, group: string, label: string): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(group, `${label} must be a plain object`);
  }
  const row = value as Record<string, unknown>;
  const prototype = Object.getPrototypeOf(row);
  if (prototype !== Object.prototype && prototype !== null) invalid(group, `${label} must be a plain object`);
  for (const key of Object.keys(row)) {
    if (key !== 'venue' && key !== 'ticker' && key !== 'market') {
      invalid(group, `${label}.${key} has unknown key`);
    }
  }
  field(row['venue'], group, `${label}.venue`);
  field(row['ticker'], group, `${label}.ticker`);
  if (row['market'] !== undefined) field(row['market'], group, `${label}.market`);
}
