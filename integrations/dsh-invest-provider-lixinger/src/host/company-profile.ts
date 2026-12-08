// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 公司资料（`lixinger:company-profile`）。
 *
 * 只有 A 股与港股：上游没有实现美股的公司资料（`CompanyNameChangeDao` not found，
 * 调用会 500），所以 `market: 'us'` 直接回 `not-covered`，不去撞那个错误。
 *
 * 两个市场的字段子集不同（A 股有省市/实控人，港股有上市日/主席/注册地/摘要），
 * payload 里全是可选字段，缺的就是这个市场没有的。
 *
 * @module dsh-invest-provider-lixinger/host/company-profile
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import { COMPANY_PROFILE_DATASET, type CompanyProfilePayload } from '../shared/dataset.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, textOf } from './parse.ts';
import { areaOf, tickerHintOf, tickerOf } from './ticker.ts';

/**
 * 造 `lixinger:company-profile`。
 * @param token - 每次读取现解一次 Token。
 * @returns dataset。
 */
export function companyProfileDataset(token: () => Promise<string>): DatasetProvider {
  return {
    id: COMPANY_PROFILE_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '公司资料', en: 'Company profile' },
    description: {
      zh: '理杏仁公司资料：注册地/上市日/主席/实控人/摘要（A 股与港股；需 Token）',
      en: 'Lixinger company profile: addresses, listing date, chairman, controller, summary (CN and HK; token required)',
    },
    params: {
      ticker: { type: 'string', description: '代码：A 股 6 位 / 港股 5 位' },
      market: { type: 'string', description: '市场：cn（默认）/ hk（us 不覆盖）' },
    },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<CompanyProfilePayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      if (area === 'us') {
        throw new LixingerError('not-covered', '理杏仁没有美股的公司资料端点。');
      }
      const ticker = tickerOf(area, ctx.params['ticker']);
      if (ticker === undefined) throw new LixingerError('bad-args', tickerHintOf(area));
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].profile,
        body: { stockCodes: [ticker] },
        token: await token(),
        what: '理杏仁公司资料',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁公司资料缺少 data 数组。');
      }
      const first = data[0];
      if (first === undefined) {
        throw new LixingerError('not-covered', `理杏仁没有 ${ticker} 的公司资料。`);
      }
      if (!isRecord(first)) {
        throw new LixingerError('upstream-error', '理杏仁公司资料返回了非对象行。');
      }
      const listingDate = dateOf(first['listingDate']);
      const fiscalYearEnd = dateOf(first['fiscalYearEnd']);
      return {
        market: area,
        ticker,
        ...(textOf(first['companyName']) === undefined ? {} : { companyName: textOf(first['companyName']) }),
        ...(textOf(first['city']) === undefined ? {} : { city: textOf(first['city']) }),
        ...(textOf(first['province']) === undefined ? {} : { province: textOf(first['province']) }),
        ...(textOf(first['actualControllerName']) === undefined
          ? {}
          : { actualControllerName: textOf(first['actualControllerName']) }),
        ...(listingDate === undefined ? {} : { listingDate }),
        ...(fiscalYearEnd === undefined ? {} : { fiscalYearEnd }),
        ...(textOf(first['chairman']) === undefined ? {} : { chairman: textOf(first['chairman']) }),
        ...(textOf(first['listingCategory']) === undefined
          ? {}
          : { listingCategory: textOf(first['listingCategory']) }),
        ...(textOf(first['registeredAddress']) === undefined
          ? {}
          : { registeredAddress: textOf(first['registeredAddress']) }),
        ...(textOf(first['officeAddress']) === undefined
          ? {}
          : { officeAddress: textOf(first['officeAddress']) }),
        ...(textOf(first['summary']) === undefined ? {} : { summary: textOf(first['summary']) }),
      };
    },
  };
}
