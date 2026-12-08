// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 公募基金/ETF 的基础信息（`lixinger:fund-profile`）。
 *
 * 回答 ETF 详情页说不清的两件事：这是哪一类基金、哪天成立、还在不在场。
 * 场内基金（`exchange: sh` / `sz`）按 6 位代码查；查不到说明它不是公募基金，
 * 回 `not-covered` 而不是空对象 —— 让调用方知道「这个源不管这类标的」。
 *
 * @module dsh-invest-provider-lixinger/host/fund-profile
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { FUND_PATH, PLUGIN_NAME } from '../shared/descriptor.ts';
import { FUND_PROFILE_DATASET, type FundProfilePayload } from '../shared/dataset.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, textOf } from './parse.ts';

/** 基金代码：6 位数字。 */
const FUND_CODE = /^\d{6}$/;

/**
 * 造 `lixinger:fund-profile`。
 * @param token - 每次读取现解一次 Token。
 * @returns dataset。
 */
export function fundProfileDataset(token: () => Promise<string>): DatasetProvider {
  return {
    id: FUND_PROFILE_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '基金资料', en: 'Fund profile' },
    description: {
      zh: '理杏仁公募基金资料：类型/场内场外/成立日/退市日（需 Token）',
      en: 'Lixinger fund profile: type, on/off-exchange, inception and delisting dates (token required)',
    },
    params: { ticker: { type: 'string', description: '6 位基金/ETF 代码，如 510300' } },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<FundProfilePayload> {
      const raw = ctx.params['ticker'];
      const ticker = typeof raw === 'string' ? raw.trim() : '';
      if (!FUND_CODE.test(ticker)) {
        throw new LixingerError('bad-args', 'ticker 必须是 6 位基金代码（如 510300）。');
      }
      const data = await callLixinger(ctx, {
        path: FUND_PATH,
        body: { stockCodes: [ticker] },
        token: await token(),
        what: '理杏仁基金资料',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁基金资料缺少 data 数组。');
      }
      const first = data[0];
      if (first === undefined) {
        throw new LixingerError('not-covered', `理杏仁没有 ${ticker} 这只公募基金。`);
      }
      if (!isRecord(first)) {
        throw new LixingerError('upstream-error', '理杏仁基金资料返回了非对象行。');
      }
      const inceptionDate = dateOf(first['inceptionDate']);
      const delistedDate = dateOf(first['delistedDate']);
      return {
        ticker,
        ...(textOf(first['name']) === undefined ? {} : { name: textOf(first['name']) }),
        ...(textOf(first['shortName']) === undefined ? {} : { shortName: textOf(first['shortName']) }),
        ...(textOf(first['fundSecondLevel']) === undefined
          ? {}
          : { fundType: textOf(first['fundSecondLevel']) }),
        ...(textOf(first['exchange']) === undefined ? {} : { exchange: textOf(first['exchange']) }),
        ...(inceptionDate === undefined ? {} : { inceptionDate }),
        ...(delistedDate === undefined ? {} : { delistedDate }),
      };
    },
  };
}
