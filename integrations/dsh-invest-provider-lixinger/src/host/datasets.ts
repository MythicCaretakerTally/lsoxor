// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 理杏仁的 dataset 面：指数估值/成分/K 线/信息/跟踪基金、个股估值/财务/资料/分红/
 * 股本变动/质押/公告、基金资料/净值/分红。
 *
 * 它们都**不是 venue**：没有 symbol / timeframe 轴，只是「某一刻的一张表」，
 * 正好是 `DatasetProvider` 的形状（`(id, params) → JSON`）。
 *
 * 四条跨面约定：
 * 1. **空是空，不是故障**：没有数据时返回 `{ index, rows: [] }` 或只回显身份，
 *    让界面画「暂无」而不是错误态；
 * 2. **429 是限速**：折成 `rate-limited`，别让页面按 5s 地板一直重试；
 * 3. **Token 每次现解**：用户在设置里换完 Token，下一次读取就生效，不用重启；
 * 4. **认识哪家企业就是哪家**：用错上游的财报口径（银行 vs 非金融）不会报错，
 *    只会静默算错 —— 所以选口径的判据写在各自的 provider 里。
 *
 * @module dsh-invest-provider-lixinger/host/datasets
 */

import type { DatasetProvider } from 'dsh-invest';
import { resolveToken, type CredentialSeamLike } from './auth.ts';
import { companyAnnouncementDataset } from './company-announcement.ts';
import { companyDividendDataset } from './company-dividend.ts';
import { companyEquityChangeDataset } from './company-equity-change.ts';
import { companyFinancialsDataset } from './company-financials.ts';
import { companyFundamentalDataset } from './company-fundamental.ts';
import { companyPledgeDataset } from './company-pledge.ts';
import { companyProfileDataset } from './company-profile.ts';
import { missingTokenError } from './errors.ts';
import { indexCandlestickDataset } from './index-candlestick.ts';
import { indexConstituentsDataset } from './index-constituents.ts';
import { indexProfileDataset } from './index-profile.ts';
import { indexFundamentalDataset } from './index-fundamental.ts';
import { fundDividendDataset } from './fund-dividend.ts';
import { fundNetValueDataset } from './fund-net-value.ts';
import { fundProfileDataset } from './fund-profile.ts';
import { trackingFundDataset } from './tracking-fund.ts';

/** 造 dataset 的可注入面（测试用；生产用缺省值）。 */
export interface DatasetOptions {
  /** 晚绑定读取的凭据缝。 */
  readonly credentials?: () => CredentialSeamLike | undefined;
  /** 启动环境；缺省 `process.env`。 */
  readonly environment?: () => Record<string, string | undefined>;
  /** 毫秒时间戳；缺省 `Date.now`（用例注入固定时钟）。 */
  readonly now?: () => number;
}

/**
 * 本包全部 dataset（注册边界；`plugin` 在各自的工厂里已写好）。
 * @param options - 凭据缝、启动环境与时钟。
 * @returns dataset 列表。
 */
export function lixingerDatasetProviders(options: DatasetOptions = {}): DatasetProvider[] {
  const now = options.now ?? (() => Date.now());
  /*
   * Token 只在真正读的时候解：换 Token 不需要重挂插件，也不会在「没配 Token」
   * 的部署里让整个注册失败 —— 缺 Token 是**读取失败**（可重试的说明），不是注册失败。
   */
  const token = async (): Promise<string> => {
    const value = await resolveToken({
      credentials: options.credentials,
      environment: options.environment,
    });
    if (value === undefined) throw missingTokenError();
    return value;
  };
  return [
    trackingFundDataset(token),
    indexFundamentalDataset(token, now),
    indexConstituentsDataset(token),
    indexProfileDataset(token),
    companyFundamentalDataset(token, now),
    companyFinancialsDataset(token, now),
    companyProfileDataset(token),
    companyDividendDataset(token, now),
    companyEquityChangeDataset(token, now),
    companyPledgeDataset(token, now),
    companyAnnouncementDataset(token, now),
    indexCandlestickDataset(token, now),
    fundProfileDataset(token),
    fundNetValueDataset(token, now),
    fundDividendDataset(token, now),
  ];
}
