// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 大小盘对比：四个规模指数的同刻涨跌幅 + 小盘减大盘的差。
 *
 * 规模口径由场景契约固定（沪深300 / 中证500 / 中证1000 / 国证2000）；界面只在
 * 大盘与小盘都有报价时给差值，缺一格就不下结论。
 *
 * @module dsh-invest-market/client/components/modules/size-style
 */

import type { ReactNode } from 'react';
import { formatPct, formatPrice, toneOf } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { SizeIndexId, SizeStylePayload } from '../../market-data.ts';
import { EmptyState, listOf, toneClass } from './shared.tsx';

/** 展示顺序。 */
const SIZE_ORDER: readonly SizeIndexId[] = ['large', 'mid', 'small', 'micro'];

/** 大小盘对比。 */
export function SizeStyleBoard(props: {
  readonly value: SizeStylePayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
  readonly onOpen?: (id: SizeIndexId) => void;
}): ReactNode {
  const { value, t, locale, closed } = props;
  const quotes = listOf(value.quotes);
  if (quotes.length === 0) return <EmptyState t={t} closed={closed} />;
  const byId = new Map(quotes.map((quote) => [quote.id, quote]));
  const large = byId.get('large');
  const small = byId.get('small');
  const spread = large !== undefined && small !== undefined ? small.changePct - large.changePct : undefined;
  const spreadTone = spread === undefined ? 'flat' : spread < 0 ? 'down' : spread > 0 ? 'up' : 'flat';
  return (
    <div className="dsh-invest-market-size">
      <div className="dsh-invest-market-size-grid">
        {SIZE_ORDER.map((id) => {
          const quote = byId.get(id);
          const tone = toneOf(quote?.changePct);
          const content = (
            <>
              <span className="dsh-invest-market-size-name">{t(`size.${id}`)}</span>
              <span className={`dsh-invest-market-size-pct ${toneClass(tone)}`}>
                {quote === undefined ? '—' : formatPct(quote.changePct)}
              </span>
              <span className="dsh-invest-market-size-price">
                {quote === undefined ? '' : formatPrice(quote.price, locale)}
              </span>
            </>
          );
          if (props.onOpen === undefined || quote === undefined) {
            return <span key={id} className="dsh-invest-market-size-cell">{content}</span>;
          }
          return (
            <button
              key={id}
              type="button"
              className="dsh-invest-market-size-cell is-clickable"
              aria-label={t('instrument.open', { name: t(`size.${id}`) })}
              onClick={() => { props.onOpen?.(id); }}
            >
              {content}
            </button>
          );
        })}
      </div>
      {spread === undefined ? null : (
        <div className={`dsh-invest-market-size-spread ${toneClass(spreadTone)}`}>
          <span>{t('size.spread', { value: `${spread >= 0 ? '+' : ''}${spread.toFixed(2)}` })}</span>
          <span>
            {spread < 0 ? t('size.weaker') : spread > 0 ? t('size.stronger') : t('size.equal')}
          </span>
        </div>
      )}
    </div>
  );
}
