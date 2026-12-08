// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 原生指标的输入 schema 投影。
 *
 * Vela 把目录的 `inputsSchema()` 留在描述符上；这里把它压成选择器能用的纯数据，
 * 不把 Vela 类型带到 package。
 *
 * @module dsh-invest/client/chart/native-detail
 */

import { getNativeIndicator } from '@luxalgo/vela/plugin';
import type { NativeInputMeta } from '../../shared/chart-contributions/types.ts';

/** 取一个原生指标的输入参数；描述符还没注册时返回空表。 */
export function nativeInputsOf(type: string): readonly NativeInputMeta[] {
  const descriptor = getNativeIndicator(type);
  if (descriptor === undefined) return [];
  return descriptor.inputsSchema().map((input) => ({
    key: input.key,
    title: input.title,
    type: input.type,
    defaultValue: input.defval,
    ...(input.min === undefined ? {} : { min: input.min }),
    ...(input.max === undefined ? {} : { max: input.max }),
    ...(input.step === undefined ? {} : { step: input.step }),
    ...(input.options === undefined ? {} : { options: input.options }),
    ...(input.tooltip === undefined ? {} : { tooltip: input.tooltip }),
    ...(input.group === undefined ? {} : { group: input.group }),
  }));
}
