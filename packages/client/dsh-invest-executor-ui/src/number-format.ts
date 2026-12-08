// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 订单卡上的数字格式化。
 *
 * 投影里的数量/价格/手续费是十进制字符串，直接画会把浮点尾巴带进界面
 * （价格出现过 44483.225000000006）。这里只做**展示**：最多 8 位小数、
 * 千分位分组；不改变任何提交值。
 *
 * `Intl.NumberFormat` 的构造比 `format()` 贵一个量级，而一张卡一次渲染会格式化
 * 数量、价格、成交量和名义金额。按「locale + 小数位」缓存实例，列表滚动/筛选
 * 时不再为每一行重造格式化器。
 *
 * @module dsh-invest-executor-ui/number-format
 */

import type { FillView, OrderView } from 'dsh-invest-executor-api';

const FORMATS = new Map<string, Intl.NumberFormat>();

function formatterOf(locale: string, maximumFractionDigits: number, minimumFractionDigits: number): Intl.NumberFormat {
  const key = `${locale}|${String(minimumFractionDigits)}|${String(maximumFractionDigits)}`;
  const cached = FORMATS.get(key);
  if (cached !== undefined) return cached;
  const created = new Intl.NumberFormat(locale, { minimumFractionDigits, maximumFractionDigits });
  FORMATS.set(key, created);
  return created;
}

/**
 * 把十进制字符串折成可读数字；非数字原样返回。
 * @param value - 投影里的数量/价格/手续费。
 * @param locale - `Intl.NumberFormat` 的 BCP 47 标签。
 * @param maximumFractionDigits - 最多保留的小数位（缺省 8）。
 * @param minimumFractionDigits - 最少保留的小数位（缺省 0；金额用 2）。
 * @returns 千分位字符串；空值返回空串。
 */
export function formatNumberText(
  value: string | number | undefined,
  locale: string,
  maximumFractionDigits = 8,
  minimumFractionDigits = 0,
): string {
  if (value === undefined || value === '') return '';
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return String(value);
  return formatterOf(locale, maximumFractionDigits, minimumFractionDigits).format(parsed);
}

/** 反向合约的订单和成交缺少每张面值，不能把张数乘以价格作为结算币金额。 */
export function tradeAmountText(
  row: OrderView | FillView,
  marketType: string | undefined,
  currency: string | null | undefined,
  locale: string,
  minimumFractionDigits = 2,
): string | undefined {
  if ((row.instrument?.market ?? marketType)?.startsWith('inverse-')) return undefined;
  const qty = Number(row.qty);
  const price = Number(row.price);
  const amount = qty * price;
  if (!Number.isFinite(amount) || qty <= 0 || price <= 0) return undefined;
  const value = formatNumberText(amount, locale, amount < 0.01 ? 8 : 2, minimumFractionDigits);
  return currency ? `${value} ${currency}` : value;
}
