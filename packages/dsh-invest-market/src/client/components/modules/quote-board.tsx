/**
 * 海外报价板：港股 / 美股 / 期货 / 黄金四个分类共用的一条分组报价板。
 *
 * 与「全球指数」同一种格：名字 / 价格 / 涨跌药丸。四页只是**资产表不同**（指数、
 * 蓝筹、国内商品、外盘、贵金属现货……），所以这里只收一份资产清单与分组，
 * 不按分类各写一套。载荷里没有名字（新浪的行情端点是 GBK，名字解码必然乱码），
 * 标签由页面按 id 给。
 *
 * @module dsh-invest-market/client/components/modules/quote-board
 */

import type { KeyboardEvent, ReactNode } from 'react';
import { formatPct, formatPrice, formatSigned, toneOf } from '../../format.ts';
import type { DictKey, Translate } from '../../i18n.ts';
import type { OverseasPayload, OverseasQuote } from '../../market-data.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { EmptyState, listOf } from './shared.tsx';

/** 一组资产与它的标题。 */
export interface QuoteBoardGroup {
  readonly id: string;
  /** 组标题；单组且外层 Section 已经有标题时省略，避免同一行字出现两次。 */
  readonly titleKey?: DictKey;
  readonly ids: readonly string[];
}

/** 一格报价。 */
function QuoteCell(props: {
  readonly id: string;
  readonly quote: OverseasQuote | undefined;
  readonly t: Translate;
  readonly locale: string;
  readonly onOpen?: () => void;
  readonly openLabel?: string;
}): ReactNode {
  const { id, quote, t, locale, onOpen } = props;
  const label = t(`quote.${id}` as DictKey);
  const tone = toneOf(quote?.changePct);
  const missing = quote === undefined;
  const detail = quote === undefined
    ? undefined
    : t('quote.ohlc', {
      open: quote.open === null ? '—' : formatPrice(quote.open, locale),
      high: quote.high === null ? '—' : formatPrice(quote.high, locale),
      low: quote.low === null ? '—' : formatPrice(quote.low, locale),
      prevClose: quote.previousClose === null ? '—' : formatPrice(quote.previousClose, locale),
    });
  const content = (
    <>
      <span className="dsh-invest-market-quote-name">{label}</span>
      <span className={`dsh-invest-market-quote-price${missing ? ' is-flat' : tone === 'up' ? ' is-up' : tone === 'down' ? ' is-down' : ''}`}>
        {missing ? '—' : formatPrice(quote.price, locale)}
      </span>
      <span className="dsh-invest-market-quote-meta">
        {missing ? (
          <span className="dsh-invest-market-quote-pct">{t('state.unavailable')}</span>
        ) : (
          <>
            <span className={`dsh-invest-market-quote-change${tone === 'up' ? ' is-up' : tone === 'down' ? ' is-down' : ''}`}>
              {formatSigned(quote.change, locale)}
            </span>
            <span className={`dsh-invest-market-quote-pct ${tone === 'up' ? ' is-up' : tone === 'down' ? ' is-down' : ''}`}>
              {formatPct(quote.changePct)}
            </span>
          </>
        )}
      </span>
    </>
  );
  if (onOpen === undefined) {
    return <div className="dsh-invest-market-quote-item" data-quote-id={id} title={detail}>{content}</div>;
  }
  return (
    <button
      type="button"
      className="dsh-invest-market-quote-item is-clickable"
      data-quote-id={id}
      aria-label={props.openLabel}
      title={detail}
      onClick={onOpen}
      onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpen();
      }}
    >
      {content}
    </button>
  );
}

/**
 * 分组的排法。
 *
 * `grid` 是默认：每组一行，组与组上下叠。`regions` 给「全球指数」这种
 * **每组只装一格三样**的板：中窄屏仍是每组一行三格（三格刚好把整行铺满），
 * 宽屏把三组并成三栏、每栏内三格改成横排一行（名字左、价格与涨跌右），
 * 让 9 个指数在宽栏里挤成一块表，而不是三行居中数字摊在半空。
 */
export type QuoteBoardLayout = 'grid' | 'regions';

/** 分组报价板。 */
export function QuoteBoard(props: {
  readonly value: OverseasPayload;
  readonly groups: readonly QuoteBoardGroup[];
  readonly t: Translate;
  readonly locale: string;
  readonly layout?: QuoteBoardLayout;
  readonly onOpen?: (id: string, quote: OverseasQuote) => void;
}): ReactNode {
  const { value, groups, t, locale } = props;
  const quotes = listOf(value.quotes);
  const byId = new Map(quotes.map((quote) => [quote.id, quote]));
  if (quotes.length === 0) return <EmptyState t={t} closed={false} />;
  return (
    <div className="dsh-invest-market-quote-board" data-layout={props.layout ?? 'grid'}>
      {groups.map((group) => (
        <section key={group.id} className="dsh-invest-market-quote-region" data-group={group.id}>
          {group.titleKey === undefined ? null : (
            <h4 className="dsh-invest-market-quote-region-title">{t(group.titleKey)}</h4>
          )}
          <div className="dsh-invest-market-quote-grid">
            {group.ids.map((id) => {
              const quote = byId.get(id);
              return (
                <QuoteCell
                  key={id}
                  id={id}
                  quote={quote}
                  t={t}
                  locale={locale}
                  {...(quote === undefined || props.onOpen === undefined
                    ? {}
                    : {
                      openLabel: t('instrument.open', { name: t(`quote.${id}` as DictKey) }),
                      onOpen: () => { props.onOpen?.(id, quote); },
                    })}
                />
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
