// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ETF 概况：类型 / 场内场外 / 成立日 / 最新净值（理杏仁，需要 Token）。
 *
 * 理杏仁的基金端点按 6 位代码逐只查，一次只取一只；这里固定取三只最有代表性的
 * 场内 ETF（沪深300 / 科创50 / 黄金），每条订阅都是日频数据（1h 轮询、6h 缓存），
 * 打开 tab 的 6 次请求只在首次与过期后发生。
 *
 * 没有 Token 时 6 条都会失败，整段隐藏 —— 与指数估值同样的降级策略，不在 ETF 页
 * 下面摆一排「数据源暂时不可用」。
 *
 * 版式是一张「基金事实表」：一只一行，左边是名称/代码/类型，右边是净值与净值日。
 * 原来三张各自带 dt/dd 的盒子在 640px 面板里会把「最新净值」挤成两行，而且三张
 * 卡之间没有任何列对齐。
 *
 * @module dsh-invest-market/client/components/modules/etf-profiles
 */

import type { ReactNode } from 'react';
import type { DictKey, LocaleSource, Translate } from '../../i18n.ts';
import type { FundNetValuePayload, FundProfilePayload } from '../../market-data.ts';
import type { MarketTabProps } from '../../types.ts';
import { useDataset } from '../../use-dataset.ts';
import { SCENE_FUND_NET_VALUE, SCENE_FUND_PROFILE } from '../../../shared/instrument-scenes.ts';
import { Section, listOf, useLocale } from './shared.tsx';
import { exchangeLabel, fundTypeLabel } from '../../etf-labels.ts';

/** 概况里展示的三只 ETF。 */
const PROFILE_ETFS = [
  { ticker: '510300', labelKey: 'valuation.csi300' },
  { ticker: '588000', labelKey: 'etf.profile.kc50' },
  { ticker: '518880', labelKey: 'quote.518880' },
] as const satisfies readonly { readonly ticker: string; readonly labelKey: DictKey }[];

/** 净值小数位：基金净值通常 4 位，ETF 价格 3 位。 */
function netValueText(value: number, locale: string): string {
  return value.toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN', { maximumFractionDigits: 4 });
}

/** 一只 ETF 的概况（profile + 最新净值已合并）。 */
function ProfileRow(props: {
  readonly label: string;
  readonly ticker: string;
  readonly profile: FundProfilePayload | undefined;
  readonly nav: FundNetValuePayload | undefined;
  readonly t: Translate;
  readonly locale: string;
}): ReactNode {
  const { label, ticker, profile, nav, t, locale } = props;
  const latest = listOf(nav?.rows).at(-1);
  const type = fundTypeLabel(t, profile?.fundType);
  const exchange = exchangeLabel(t, profile?.exchange);
  const kind = [type, exchange].filter((one) => one !== undefined && one !== '').join(' · ');
  return (
    <div className="dsh-invest-market-profile">
      <div className="dsh-invest-market-etf-profile-fund">
        <span className="dsh-invest-market-etf-profile-name">
          <span className="dsh-invest-market-profile-name">{label}</span>
          <span className="dsh-invest-market-profile-code">{profile?.ticker ?? ticker}</span>
        </span>
        <span className="dsh-invest-market-etf-profile-meta">
          {kind === '' ? null : <span>{kind}</span>}
          <span>{t('etf.profile.inception')} {profile?.inceptionDate ?? '—'}</span>
        </span>
      </div>
      <div className="dsh-invest-market-etf-profile-nav">
        <span className="dsh-invest-market-etf-profile-nav-label">{t('etf.profile.nav')}</span>
        <span className="dsh-invest-market-etf-profile-nav-value">
          {latest === undefined ? '—' : netValueText(latest.netValue, locale)}
        </span>
        <span className="dsh-invest-market-etf-profile-nav-date">{latest?.date ?? ''}</span>
      </div>
    </div>
  );
}

/**
 * ETF 概况区块。
 *
 * 六条订阅（三只 × 资料 + 净值）固定写在这里：hooks 数量不能随渲染变化。
 * @param props - 数据面、缓存、刷新 nonce 与语言面。
 * @returns 区块或 null。
 */
export function EtfProfiles(props: {
  readonly data: MarketTabProps['data'];
  readonly nonce: number;
  readonly localeSource: LocaleSource;
}): ReactNode {
  const { data, nonce, localeSource } = props;
  const p300 = useDataset<FundProfilePayload>(data, SCENE_FUND_PROFILE, { ticker: '510300' }, nonce, { scene: true });
  const n300 = useDataset<FundNetValuePayload>(data, SCENE_FUND_NET_VALUE, { ticker: '510300', days: 1 }, nonce, { scene: true });
  const p588 = useDataset<FundProfilePayload>(data, SCENE_FUND_PROFILE, { ticker: '588000' }, nonce, { scene: true });
  const n588 = useDataset<FundNetValuePayload>(data, SCENE_FUND_NET_VALUE, { ticker: '588000', days: 1 }, nonce, { scene: true });
  const p518 = useDataset<FundProfilePayload>(data, SCENE_FUND_PROFILE, { ticker: '518880' }, nonce, { scene: true });
  const n518 = useDataset<FundNetValuePayload>(data, SCENE_FUND_NET_VALUE, { ticker: '518880', days: 1 }, nonce, { scene: true });
  const { t, locale } = useLocale(localeSource);

  const states = [p300, n300, p588, n588, p518, n518] as const;
  /*
   * 只有真的拿到一条资料才画。加载中画三行 `—` 会在没 Token 的部署里先闪出一段
   * 「ETF 概况」再整段消失 —— 那段时间里用户看到的是一张假表。
   */
  const visible = states.some((one) => one.status === 'ready');
  if (!visible) return null;

  const read = <T,>(state: { status: string; value?: T }): T | undefined =>
    state.status === 'ready' ? state.value : undefined;

  const rows = [
    { labelKey: PROFILE_ETFS[0].labelKey, ticker: PROFILE_ETFS[0].ticker, profile: read(p300), nav: read(n300) },
    { labelKey: PROFILE_ETFS[1].labelKey, ticker: PROFILE_ETFS[1].ticker, profile: read(p588), nav: read(n588) },
    { labelKey: PROFILE_ETFS[2].labelKey, ticker: PROFILE_ETFS[2].ticker, profile: read(p518), nav: read(n518) },
  ] as const;

  return (
    <Section kind="etf-profiles" title={t('etf.profile.title')}>
      <div className="dsh-invest-market-etf-profiles">
        {rows.map((row) => (
          <ProfileRow
            key={row.ticker}
            label={t(row.labelKey)}
            ticker={row.ticker}
            profile={row.profile}
            nav={row.nav}
            t={t}
            locale={locale}
          />
        ))}
      </div>
    </Section>
  );
}
