// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 审批文案的语言。
 *
 * 审批卡片由 Host 侧发起,而语言是**客户端**服务(`ctx.locale` 在浏览器半)。
 * 客户端在每次请求上带 `x-dsh-invest-locale`,交易路由把它记在这里;审批桥在
 * 生成文案时读最后一次值。没有请求到达时按英文(`DEFAULT_LOCALE`)处理 ——
 * 宁可只出一种语言,也不把中英双语拼给用户。
 *
 * 模块级而不是按工作区:审批面板是单页面对单用户,最后一次语言就是人眼前那一页
 * 的语言;按工作区拆只会让「没有请求的那个工作区」永远回退到英文。
 *
 * @module dsh-invest/host/trading/approval-locale
 */

import { DEFAULT_LOCALE, isLocaleId, type LocaleId } from '../../shared/locale.ts';

/** 最近一次客户端声明的语言。 */
let current: LocaleId | undefined;

/**
 * 记下一次客户端语言。只接受内置语言 id;未知值忽略,不把已有值清掉。
 * @param value - `x-dsh-invest-locale` 的原始值(可能带地区子标签)。
 */
export function setApprovalLocale(value: unknown): void {
  if (typeof value !== 'string') return;
  const primary = /^[a-z]+/.exec(value.trim().toLowerCase())?.[0];
  if (isLocaleId(primary)) current = primary;
}

/**
 * 当前审批文案语言。
 * @returns 客户端声明过的语言;还没有声明时用默认语言(英文)。
 */
export function approvalLocale(): LocaleId {
  return current ?? DEFAULT_LOCALE;
}

/** 清空语言状态(测试用:模块级状态不能跨用例泄漏)。 */
export function resetApprovalLocaleForTests(): void {
  current = undefined;
}
