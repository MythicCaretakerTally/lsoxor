// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 设置变更的**纯**比较:只产出字段名,不产出值。
 *
 * 为什么只报字段名:设置里有代理地址、交易所连接、凭据末四位这类东西,值一旦进
 * 遥测就收不回来;而「用户改了哪一项」已经足够回答产品问题。字段名本身是低基数
 * 的(内置源 id 由插件定义,自定义源的 id 不参与拼名)。
 * @module dsh-invest/shared/settings-diff
 */

import type { InvestSettings } from './settings.ts';

/** 按 id 建索引。 */
function byId<T extends { id: string }>(list: readonly T[]): Map<string, T> {
  return new Map(list.map((one) => [one.id, one]));
}

/**
 * 比较两份设置,返回发生变化的字段路径。
 *
 * 路径是稳定的:`general.compact`、`proxy.enabled`、`builtins.<id>.enabled`、
 * `exchanges.changed`。数组里的自定义源不拼 id(用户可自己起名),只给聚合项。
 * @param before - 保存前的设置。
 * @param after - 宿主规整后的设置。
 * @returns 字段路径;没有变化时为空数组。
 */
export function changedSettingFields(before: InvestSettings, after: InvestSettings): string[] {
  const changed: string[] = [];
  const add = (field: string): void => { changed.push(field); };

  if (before.general.compact !== after.general.compact) add('general.compact');

  if (before.replay.intervalMs !== after.replay.intervalMs) add('replay.intervalMs');
  if (before.replay.autoPlay !== after.replay.autoPlay) add('replay.autoPlay');
  if (before.replay.watermark !== after.replay.watermark) add('replay.watermark');

  if (before.proxy.enabled !== after.proxy.enabled) add('proxy.enabled');
  if (before.proxy.url !== after.proxy.url) add('proxy.url');

  const builtinsBefore = byId(before.builtins);
  const builtinsAfter = byId(after.builtins);
  for (const [id, next] of builtinsAfter) {
    const prev = builtinsBefore.get(id);
    if (prev === undefined) { add(`builtins.${id}.added`); continue; }
    if (prev.enabled !== next.enabled) add(`builtins.${id}.enabled`);
    if (prev.baseUrl !== next.baseUrl) add(`builtins.${id}.baseUrl`);
    if (prev.proxy.mode !== next.proxy.mode) add(`builtins.${id}.proxy.mode`);
    if (prev.proxy.url !== next.proxy.url) add(`builtins.${id}.proxy.url`);
  }
  for (const id of builtinsBefore.keys()) {
    if (!builtinsAfter.has(id)) add(`builtins.${id}.removed`);
  }

  const customBefore = byId(before.custom);
  const customAfter = byId(after.custom);
  if (customAfter.size > customBefore.size) add('custom.added');
  if (customAfter.size < customBefore.size) add('custom.removed');
  for (const [id, next] of customAfter) {
    const prev = customBefore.get(id);
    if (prev === undefined) continue;
    if (prev.enabled !== next.enabled) add('custom.enabled');
    if (prev.label !== next.label) add('custom.label');
    if (prev.urlTemplate !== next.urlTemplate) add('custom.urlTemplate');
    if (prev.proxy.mode !== next.proxy.mode) add('custom.proxy.mode');
    if (prev.proxy.url !== next.proxy.url) add('custom.proxy.url');
  }

  /*
   * 交易所连接与派生源整体给一个聚合项:它们的字段里有凭据末四位、时间戳,
   * 逐项比较既没必要也更容易把不该上报的东西带出来。
   */
  if (JSON.stringify(before.exchanges) !== JSON.stringify(after.exchanges)) add('exchanges.changed');
  if (JSON.stringify(before.exchangeSources) !== JSON.stringify(after.exchangeSources)) add('exchangeSources.changed');

  return changed;
}
