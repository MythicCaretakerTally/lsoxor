// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 账户视图派生字段的读取。
 *
 * `TradingAccount` 的 `venue` 由 `/trading/state` 按执行器注册表补；没有它就说明
 * 执行器已卸载，界面退到 label，不从 `executorId` 拆段。
 *
 * @module dsh-invest/client/trading-account
 */

/**
 * 账户的 venue（小写）。
 * @param account - 账户行（可带 `venue`）。
 * @returns venue；没有时为空串。
 */
export function accountVenueOf(account: { readonly venue?: string }): string {
  return (account.venue ?? '').trim().toLowerCase();
}
