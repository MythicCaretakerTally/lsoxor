// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 跨资产条：VIX / 美元指数 / 美债 10Y / WTI / 布伦特 / COMEX 黄金。
 *
 * 六格六条场景：每格的源与节奏不同（VIX 与 10Y 是日频，其余是实时报价），
 * 一格失败不影响其他格。美债 10Y 的 `price` 是收益率，按 `%` 显示。
 *
 * @module dsh-invest-market/client/components/modules/cross-asset
 */

import type { ReactNode } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { formatPct, formatPrice, formatSigned, toneOf } from '../../format.ts';
import type { LocaleSource, Translate } from '../../i18n.ts';
import type { CrossAssetId, CrossAssetQuote } from '../../market-data.ts';
import { crossAssetSceneId } from '../../../shared/cross-asset-scenes.ts';
import { useDataset } from '../../use-dataset.ts';
import { toneClass, useLocale } from './shared.tsx';

/** 六格：场景参数各不相同（新浪那份靠 `asset` 分格）。 */
const CELLS: readonly {
  readonly id: CrossAssetId;
  readonly params: Readonly<Record<string, unknown>>;
}[] = [
  { id: 'vix', params: {} },
  { id: 'dxy', params: { asset: 'dxy' } },
  { id: 'us10y', params: {} },
  { id: 'wti', params: { asset: 'wti' } },
  { id: 'brent', params: { asset: 'brent' } },
  { id: 'gold', params: { asset: 'gold' } },
];

/** 一格。 */
function CrossAssetCell(props: {
  readonly data: InvestDataApi;
  readonly nonce: number;
  readonly t: Translate;
  readonly locale: string;
  readonly id: CrossAssetId;
  readonly params: Readonly<Record<string, unknown>>;
}): ReactNode {
  const { data, nonce, t, locale, id, params } = props;
  const state = useDataset<CrossAssetQuote>(data, crossAssetSceneId(id), params, nonce, { scene: true });
  const quote = state.status === 'ready' ? state.value : undefined;
  const tone = toneOf(quote?.changePct);
  const label = t(`crossAsset.${id}`);
  const price = quote === undefined
    ? '—'
    : id === 'us10y'
      ? `${quote.price.toFixed(2)}%`
      : formatPrice(quote.price, locale);
  const body = (
    <>
      <span className="dsh-invest-market-cross-asset-name">{label}</span>
      <span className={`dsh-invest-market-cross-asset-price ${toneClass(tone)}`}>{price}</span>
      <span className="dsh-invest-market-cross-asset-meta">
        {quote === undefined ? (
          <span>
            {state.status === 'loading'
              ? t('state.loading')
              : state.status === 'error'
                ? t('state.retry')
                : t('crossAsset.unavailable')}
          </span>
        ) : (
          <>
            <span className={toneClass(tone)}>{formatSigned(quote.change, locale)}{id === 'us10y' ? 'pp' : ''}</span>
            {id === 'us10y' ? null : <span className={toneClass(tone)}>{formatPct(quote.changePct)}</span>}
          </>
        )}
      </span>
    </>
  );
  if (state.status === 'error' && state.code !== 'not-covered') {
    return (
      <button
        type="button"
        className="dsh-invest-market-cross-asset-cell is-error"
        aria-label={`${label}：${t('state.retry')}`}
        title={state.message}
        onClick={state.retry}
      >
        {body}
      </button>
    );
  }
  return (
    <div className="dsh-invest-market-cross-asset-cell" data-asset={id} title={quote?.marketTime}>
      {body}
    </div>
  );
}

/** 跨资产条。 */
export function CrossAssetStrip(props: {
  readonly data: InvestDataApi;
  readonly nonce: number;
  readonly localeSource: LocaleSource;
}): ReactNode {
  const { data, nonce, localeSource } = props;
  const { t, locale } = useLocale(localeSource);
  return (
    <div className="dsh-invest-market-cross-asset" role="group" aria-label={t('section.crossAsset')}>
      {CELLS.map((cell) => (
        <CrossAssetCell
          key={cell.id}
          data={data}
          nonce={nonce}
          t={t}
          locale={locale}
          id={cell.id}
          params={cell.params}
        />
      ))}
    </div>
  );
}
