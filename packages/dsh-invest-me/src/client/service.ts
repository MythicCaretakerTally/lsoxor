/**
 * 子插件的**类型入口**(type-only barrel)。
 *
 * 下游这样用:
 *
 * ```ts
 * import type { MeEntryDescriptor, MeEntryTarget } from 'dsh-invest-me/client/service'
 * ```
 *
 * 值(席位名、`meEntry`)走 `dsh-invest-me/entries`;本文件**不许**出现值导出,
 * 否则运行期会把浏览器半的核心状态带进下游产物。
 *
 * @module dsh-invest-me/client/service
 */

export type * from '../entries.ts';
export type * from './types.ts';
