// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 盈亏的涨跌色。
 *
 * 宿主把用户选的「红涨绿跌 / 绿涨红跌」写成根元素上的 `--dsh-invest-up/down`，
 * 卡片只产出读它们的 CSS 值。变量缺席（独立挂载）时退回核心默认的红涨绿跌。
 *
 * @module dsh-invest-executor-ui/price-tone
 */

export const PRICE_UP_COLOR = 'var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d))';
export const PRICE_DOWN_COLOR = 'var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81))';

/**
 * 按盈亏方向取涨跌色。
 * @param value - 未实现盈亏；不可读或为 0 时不出色。
 * @returns 涨/跌色，或 `undefined`（保持中性）。
 */
export function pnlColorOf(value: number): string | undefined {
  if (!Number.isFinite(value) || value === 0) return undefined;
  return value < 0 ? PRICE_DOWN_COLOR : PRICE_UP_COLOR;
}
