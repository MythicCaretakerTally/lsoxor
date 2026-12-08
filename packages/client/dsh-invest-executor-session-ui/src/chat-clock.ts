// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 对话行的时间标签。
 *
 * 同日只给 `HH:mm:ss`：日志是秒级，同一秒多条事件常见。跨日补月日，
 * 跨年补年份，否则一条翻过午夜的长会话会把两天的行看成同一天。
 *
 * @module dsh-invest-executor-session-ui/chat-clock
 */

import type { Translate } from './i18n.ts';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 按本地日历把事件时刻渲染成对话行的时间标签。
 * @param time - 事件时刻（epoch ms）。
 * @param t - 语言面，提供跨日/跨年模板。
 * @param now - 参考时刻，测试注入；缺省取墙钟。
 * @returns 同日 `HH:mm:ss`；同年跨日与跨年走字典模板。
 */
export function formatChatClock(time: number, t: Translate, now = Date.now()): string {
  if (!Number.isFinite(time)) return t('executor.dash');
  const at = new Date(time);
  const reference = new Date(now);
  const clock = `${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`;
  if (at.getFullYear() === reference.getFullYear()
    && at.getMonth() === reference.getMonth()
    && at.getDate() === reference.getDate()) {
    return clock;
  }
  const params = { year: at.getFullYear(), month: at.getMonth() + 1, day: at.getDate(), time: clock };
  return at.getFullYear() === reference.getFullYear()
    ? t('executor.chat.clock.thisYear', params)
    : t('executor.chat.clock.otherYear', params);
}
