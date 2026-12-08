// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * ETF「期权链」tab（新浪近月 T 型报价 + 希腊字母/隐含波动率）。
 *
 * @module dsh-invest-market/client/detail-tabs/options
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import { DetailTabFrame } from './frame.tsx';
import { useDetailLocale } from './locale.ts';
import { useDetailDataset } from './use-detail-dataset.ts';
import { SCENE_OPTION_CHAIN } from '../../shared/instrument-scenes.ts';
import type { DetailTabDeps } from './types.ts';
import { optionUnderlyingOf } from '../instrument-link.ts';
import type { OptionChainPayload } from '../market-data.ts';

/** 有标的后的主体。 */
function OptionsBody(props: {
  deps: DetailTabDeps;
  underlying: string;
  t: ReturnType<typeof useDetailLocale>['t'];
}): ReactNode {
  const { t, underlying } = props;
  const state = useDetailDataset<OptionChainPayload>(
    props.deps.data,
    
    { id: SCENE_OPTION_CHAIN, params: { underlying }, scene: true },
  );
  const rows = state.status === 'ready' ? state.value.rows : [];
  return (
    <DetailTabFrame
      state={state}
      t={t}
      testId="market-options"
      emptyHint={t('options.emptyHint')}
      errorHint={t('options.errorHint')}
    >
      {state.status === 'ready' && rows.length === 0 ? (
        <p className="dsh-invest-market-empty">
          <strong className="dsh-invest-market-empty-title">{t('state.empty')}</strong>
          <span className="dsh-invest-market-empty-detail">{t('options.emptyHint')}</span>
        </p>
      ) : null}
      {rows.length > 0 ? (
        <table className="dsh-invest-market-data-table">
          <thead>
            <tr>
              <th>{t('options.name')}</th>
              <th>{t('options.type')}</th>
              <th>{t('options.strike')}</th>
              <th>{t('options.last')}</th>
              <th>{t('options.pct')}</th>
              <th>{t('options.oi')}</th>
              <th>{t('options.delta')}</th>
              <th>{t('options.iv')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.code}>
                <td>{row.name}</td>
                <td>{row.type === 'call' ? t('options.call') : t('options.put')}</td>
                <td>{row.strike.toFixed(4)}</td>
                <td>{row.last?.toFixed(4) ?? '—'}</td>
                <td className={(row.changePct ?? 0) >= 0 ? 'is-up' : 'is-down'}>
                  {row.changePct === undefined ? '—' : `${row.changePct.toFixed(2)}%`}
                </td>
                <td>{row.openInterest?.toLocaleString() ?? '—'}</td>
                <td>{row.delta?.toFixed(4) ?? '—'}</td>
                <td>{row.ivPct === undefined ? '—' : `${row.ivPct.toFixed(2)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </DetailTabFrame>
  );
}

/**
 * 渲染 tab。
 * @param props - 详情 context 与数据依赖。
 * @returns React 节点。
 */
export function OptionsTab(props: { ctx: DetailContext; deps: DetailTabDeps }): ReactNode {
  const { t } = useDetailLocale(props.deps.localeSource);
  const underlying = optionUnderlyingOf(props.ctx.target);
  if (underlying === undefined) {
    return <p className="dsh-invest-market-empty">{t('options.notSupported')}</p>;
  }
  return <OptionsBody deps={props.deps} underlying={underlying} t={t} />;
}
