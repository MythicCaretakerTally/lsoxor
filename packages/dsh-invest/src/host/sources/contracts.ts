/**
 * 插件源的只读读面。
 *
 * 所有源都是 manifest；这一层只是「当前有哪些源、各自的 host venue」的只读面，
 * 由注册运行时直接投影，不再有 register/attach，也没有第二份注册形状。
 *
 * @module dsh-invest/host/sources/contracts
 */

import type { PluginSourceInfo } from '../../shared/sources.ts';
import type { Venue } from '../feed/venues.ts';

/** 只读源表。 */
export interface InvestSourcesRegistry {
  /** 当前源的元数据（wire 可直接发）。 */
  list(): readonly PluginSourceInfo[];
  /** 一个源的元数据；`/sources/:id` 用它，避免为一条源投影整表。 */
  source(id: string): PluginSourceInfo | undefined;
  /** 当前源的 host venue（取数用）。 */
  venues(): readonly Venue[];
}
