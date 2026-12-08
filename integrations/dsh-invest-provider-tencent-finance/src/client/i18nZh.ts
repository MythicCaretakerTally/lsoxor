// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选表「开盘价」列的列名（中文，key 集合的真源）。
 *
 * 卡片已收归首页，这里只剩这一列。英文那份用 `satisfies Record<DictKey, string>`
 * 钉住奇偶性：漏一条或多一条都是编译错误。
 *
 * @module dsh-invest-provider-tencent-finance/client/i18nZh
 */

export const DICT_ZH = {
  'column.open': '开盘价',
} as const;

/** 一份字典必须覆盖的 key。 */
export type DictKey = keyof typeof DICT_ZH;
