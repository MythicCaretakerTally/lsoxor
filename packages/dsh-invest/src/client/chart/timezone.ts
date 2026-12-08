// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表的默认时区。
 *
 * 图表不再钉死在 UTC：新图在没有持久化状态时用运行环境（桌面端宿主就是用户
 * 系统）的 IANA 时区。`Intl` 不可用、拿不到名字、或者名字不被 `Intl` 接受时，
 * 才回退 `Etc/UTC` —— Vela 的 workspace 只认 IANA 名或 `exchange`，所以每个
 * 返回值都先过一遍构造验证。
 *
 * 已有 workspace 的图不受影响：Vela 的构造函数是 `boot?.timezone ?? opts.timezone`，
 * 保存下来的选择优先。
 *
 * @module dsh-invest/client/chart/timezone
 */

/** 兜底时区。 */
export const FALLBACK_TIMEZONE = 'Etc/UTC';

/** 运行环境声明的 IANA 时区；`Intl` 不可用时 undefined。 */
function systemTimezone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone.trim() !== '' ? zone.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** `Intl` 认不认这个时区名。 */
function acceptsTimezone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * 取图表的默认时区。
 * @param resolve - 时区来源；缺省读运行环境（测试与其它宿主可注入）。
 * @returns 可用的 IANA 时区；取不到时 {@link FALLBACK_TIMEZONE}。
 */
export function defaultChartTimezone(resolve: () => string | undefined = systemTimezone): string {
  const zone = resolve();
  return zone !== undefined && acceptsTimezone(zone) ? zone : FALLBACK_TIMEZONE;
}
