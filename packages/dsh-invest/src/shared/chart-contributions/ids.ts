// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 贡献 id 的规则与派生。
 *
 * 规则只有一条但必须由核心执行：**插件 id 必须带命名空间**。Vela 的注册表是
 * last-wins，两个插件撞 id 时会静默互相覆盖；核心用这条规则把撞车变成一次
 * 可诊断的拒绝。
 *
 * DOM 里用的 id 不能带冒号（Vela 会拿它拼 class 与元素 id），所以统一派生：
 * `ccxt:venue` → `ccxt--venue`，图标再加 `dsh-invest-` 前缀。
 *
 * @module dsh-invest/shared/chart-contributions/ids
 */

/** 合法的贡献 id：小写、一个冒号、两段都以字母开头。 */
const ID_PATTERN = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;

/**
 * 校验并拆开一个贡献 id。
 * @param id - 候选 id（插件传什么都有可能）。
 * @returns 两段名称；不合法时 `undefined`。
 */
export function normalizeContributionId(
  id: unknown,
): { namespace: string; local: string } | undefined {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return undefined;
  const at = id.indexOf(':');
  return { namespace: id.slice(0, at), local: id.slice(at + 1) };
}

/**
 * 注册 id → DOM 里用的 id。
 *
 * 核心自带的 id 已经是 DOM 形态（`dsh-invest-watchlist`），原样返回。
 * @param id - 注册 id。
 * @returns 不含冒号的 id。
 */
export function domIdOf(id: string): string {
  return id.includes(':') ? id.replace(':', '--') : id;
}

/**
 * 注册 id → 图标 id。
 * @param id - 注册 id。
 * @returns `dsh-invest-<domId>`。
 */
export function iconIdOf(id: string): string {
  return `dsh-invest-${domIdOf(id)}`;
}
