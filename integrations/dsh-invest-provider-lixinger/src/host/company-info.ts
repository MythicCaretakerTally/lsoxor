/**
 * 公司基础信息与「财报类型 → 上游端点」的映射。
 *
 * 上游按财报类型把估值（`/company/fundamental/<type>`）与财报
 * （`/company/fs/<type>`）拆成多支；用错一支不会报错，只会把银行股的毛利率算成
 * 非金融口径。两个面都要先查这一份 `fsTableType`，所以收在一个模块里。
 *
 * @module dsh-invest-provider-lixinger/host/company-info
 */

import type { DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, type LixingerArea } from '../shared/descriptor.ts';
import { LixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { isRecord, textOf } from './parse.ts';

/**
 * 财报类型 → 端点后缀。
 *
 * 与上游文档的取值一致；`hybrid` 只出现在指数上，公司侧没有对应的端点。
 */
const FS_SEGMENTS: Readonly<Record<string, string>> = {
  non_financial: 'non_financial',
  bank: 'bank',
  security: 'security',
  insurance: 'insurance',
  reit: 'reit',
  other_financial: 'other_financial',
};

/** 查基础信息时真正用到的那几个字段。 */
export interface CompanyInfo {
  readonly name?: string;
  readonly fsTableType: string;
}

/**
 * 财报类型 → 端点后缀。
 * @param fsTableType - 上游 `fsTableType`。
 * @returns 端点后缀；认不出来时 undefined（调用方回 `not-covered`，不猜口径）。
 */
export function fsSegmentOf(fsTableType: string): string | undefined {
  return FS_SEGMENTS[fsTableType];
}

/**
 * 查一次基础信息，拿 `fsTableType`。
 * @param ctx - dataset 读取上下文。
 * @param area - 市场（`cn` / `hk` / `us`）。
 * @param ticker - 已归一的代码。
 * @param token - 已解析的 Token。
 * @returns 名称与财报类型。
 */
export async function fetchCompanyInfo(
  ctx: DatasetReadContext,
  area: LixingerArea,
  ticker: string,
  token: string,
): Promise<CompanyInfo> {
  const data = await callLixinger(ctx, {
    path: AREA_PATHS[area].info,
    body: { stockCodes: [ticker] },
    token,
    what: '理杏仁公司信息',
  });
  if (!Array.isArray(data)) {
    throw new LixingerError('upstream-error', '理杏仁公司信息缺少 data 数组。');
  }
  const first = data[0];
  if (first === undefined) {
    throw new LixingerError('not-covered', `理杏仁没有 ${ticker} 这只股票的基础信息。`);
  }
  if (!isRecord(first)) {
    throw new LixingerError('upstream-error', '理杏仁公司信息返回了非对象行。');
  }
  const fsTableType = textOf(first['fsTableType']);
  if (fsTableType === undefined) {
    throw new LixingerError('not-covered', `理杏仁没有 ${ticker} 的财报类型，无法选口径。`);
  }
  const name = textOf(first['name']);
  return { ...(name === undefined ? {} : { name }), fsTableType };
}
