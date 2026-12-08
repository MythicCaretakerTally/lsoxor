/**
 * 个股「资金与股东」tab：龙虎榜 / 两融 / 股东户数 / 分红 / 大宗。
 *
 * 五段各自带状态；一段失败不把整页打成错误页。
 *
 * @module dsh-invest-market/client/detail-tabs/ownership
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import type { DetailTabDeps } from './types.ts';
import type { Translate } from '../i18n.ts';
import { aShareParamsOf } from '../instrument-link.ts';
import type {
  OwnershipSection,
  ShareholderCountRow,
  ShareholderCountPayload,
  StockOwnershipPayload,
} from '../market-data.ts';
import { SCENE_SHAREHOLDER_COUNT, SCENE_STOCK_OWNERSHIP } from '../../shared/instrument-scenes.ts';

/** 金额 → 亿/万。 */
function money(value: number | undefined): string {
  if (value === undefined) return '—';
  const abs = Math.abs(value);
  if (abs >= 100_000_000) return `${(value / 100_000_000).toFixed(2)}亿`;
  if (abs >= 10_000) return `${(value / 10_000).toFixed(0)}万`;
  return String(value);
}

/** 一段的外壳。 */
function Section(props: {
  title: string;
  section: OwnershipSection<unknown> | undefined;
  t: Translate;
  children: ReactNode;
}): ReactNode {
  const { title, section, t, children } = props;
  return (
    <section className="dsh-invest-market-ownership-section">
      <h4 className="dsh-invest-market-ownership-title">{title}</h4>
      {section?.status === 'error' ? (
        <p className="dsh-invest-market-empty" title={section.message}>
          <span className="dsh-invest-market-empty-detail">{t('ownership.sectionError')}</span>
        </p>
      ) : section?.status === 'empty' ? (
        <p className="dsh-invest-market-empty">
          <span className="dsh-invest-market-empty-detail">{t('state.empty')}</span>
        </p>
      ) : (
        children
      )}
    </section>
  );
}

/** 有 ref 后的主体。 */
function OwnershipBody(props: {
  deps: DetailTabDeps;
  stock: { venue: string; ticker: string };
  t: Translate;
}): ReactNode {
  const { t } = props;
  const state = useDetailDataset<StockOwnershipPayload>(
    props.deps.data,
    
    { id: SCENE_STOCK_OWNERSHIP, params: { market: 'cn', venue: props.stock.venue, ticker: props.stock.ticker }, scene: true },
  );
  const holders = useDetailDataset<ShareholderCountPayload>(
    props.deps.data,
    
    { id: SCENE_SHAREHOLDER_COUNT, params: { market: 'cn', venue: props.stock.venue, ticker: props.stock.ticker }, scene: true },
  );
  const sections = state.status === 'ready' ? state.value.sections : undefined;
  const holderSection: OwnershipSection<ShareholderCountRow> | undefined = holders.status === 'ready'
    ? { status: holders.value.rows.length === 0 ? 'empty' : 'ready', rows: holders.value.rows }
    : holders.status === 'empty'
      ? { status: 'empty', rows: [] }
      : holders.status === 'error'
        ? { status: 'error', rows: [], message: holders.message }
        : holders.status === 'unconfigured'
          ? { status: 'error', rows: [], message: t('state.unconfigured') }
          : undefined;
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-ownership"
      emptyHint={t('ownership.emptyHint')}
      errorHint={t('ownership.errorHint')}
    >
      {sections === undefined ? null : (
        <div className="dsh-invest-market-ownership">
          <Section title={t('ownership.dragon')} section={sections.dragonTiger as OwnershipSection<unknown>} t={t}>
            <table className="dsh-invest-market-data-table">
              <thead><tr><th>{t('ownership.date')}</th><th>{t('ownership.reason')}</th><th>{t('ownership.net')}</th></tr></thead>
              <tbody>
                {sections.dragonTiger.rows.map((row) => (
                  <tr key={`${row.date}:${row.reason}`}>
                    <td>{row.date}</td><td>{row.reason || '—'}</td>
                    <td className={row.netBuy >= 0 ? 'is-up' : 'is-down'}>{money(row.netBuy)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          <Section title={t('ownership.margin')} section={sections.margin as OwnershipSection<unknown>} t={t}>
            <table className="dsh-invest-market-data-table">
              <thead><tr><th>{t('ownership.date')}</th><th>{t('ownership.financing')}</th><th>{t('ownership.securities')}</th><th>{t('ownership.total')}</th></tr></thead>
              <tbody>
                {sections.margin.rows.map((row) => (
                  <tr key={row.date}>
                    <td>{row.date}</td><td>{money(row.financingBalance)}</td>
                    <td>{money(row.securitiesBalance)}</td><td>{money(row.totalBalance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          <Section title={t('ownership.holders')} section={holderSection as OwnershipSection<unknown> | undefined} t={t}>
            <table className="dsh-invest-market-data-table">
              <thead><tr><th>{t('ownership.date')}</th><th>{t('ownership.holderNum')}</th><th>{t('ownership.change')}</th></tr></thead>
              <tbody>
                {(holderSection?.rows ?? []).map((row) => (
                  <tr key={row.date}>
                    <td>{row.date}</td><td>{row.holderNum.toLocaleString()}</td>
                    <td className={(row.changeRatio ?? 0) <= 0 ? 'is-down' : 'is-up'}>
                      {row.changeRatio === undefined ? '—' : `${row.changeRatio.toFixed(2)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          <Section title={t('ownership.dividends')} section={sections.dividends as OwnershipSection<unknown>} t={t}>
            <table className="dsh-invest-market-data-table">
              <thead><tr><th>{t('ownership.date')}</th><th>{t('ownership.bonus')}</th><th>{t('ownership.plan')}</th></tr></thead>
              <tbody>
                {sections.dividends.rows.map((row) => (
                  <tr key={`${row.date}:${row.plan ?? ''}`}>
                    <td>{row.date}</td><td>{row.bonusRmb === undefined ? '—' : `${row.bonusRmb}元`}</td>
                    <td>{row.plan ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          <Section title={t('ownership.block')} section={sections.blockTrades as OwnershipSection<unknown>} t={t}>
            <table className="dsh-invest-market-data-table">
              <thead><tr><th>{t('ownership.date')}</th><th>{t('ownership.price')}</th><th>{t('ownership.premium')}</th><th>{t('ownership.amount')}</th></tr></thead>
              <tbody>
                {sections.blockTrades.rows.map((row) => (
                  <tr key={`${row.date}:${row.price ?? ''}`}>
                    <td>{row.date}</td><td>{row.price ?? '—'}</td>
                    <td className={(row.premiumPct ?? 0) >= 0 ? 'is-up' : 'is-down'}>
                      {row.premiumPct === undefined ? '—' : `${row.premiumPct.toFixed(2)}%`}
                    </td>
                    <td>{money(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </div>
      )}
    </DetailTabFrame>
  );
}

/**
 * 渲染 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
export function OwnershipTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t } = useDetailLocale(props.deps.localeSource);
  const stock = aShareParamsOf(props.ctx.target);
  if (stock === undefined) {
    return <p className="dsh-invest-market-empty">{t('ownership.notStock')}</p>;
  }
  return <OwnershipBody deps={props.deps} stock={stock} t={t} />;
}
