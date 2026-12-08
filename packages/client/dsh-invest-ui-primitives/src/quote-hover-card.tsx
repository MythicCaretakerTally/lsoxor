// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情 hover 的通用壳：头部、事实行与一块只读走势图。
 * 自选与持仓共用这一套排版，避免两张详情卡各自漂移。
 * @module dsh-invest-ui-primitives/quote-hover-card
 */

import type { ReactElement, ReactNode } from 'react';
import { useQuoteHoverStyles } from './quote-hover-styles.ts';

export interface QuoteHoverCardFact {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

export interface QuoteHoverCardProps {
  readonly display: { readonly name: string; readonly code: string };
  readonly venue: string;
  readonly price: string;
  readonly pct: string;
  readonly direction?: 'up' | 'down' | 'flat';
  readonly colorScheme?: 'cn' | 'intl';
  readonly facts: readonly QuoteHoverCardFact[];
  readonly testId?: string;
  readonly priceTestId?: string;
  readonly children: ReactNode;
  readonly secondChart?: ReactNode;
}

export function QuoteHoverCard(props: QuoteHoverCardProps): ReactElement {
  useQuoteHoverStyles();
  const direction = props.direction ?? 'flat';
  return (
    <div
      className={`dsh-invest-ui-quote-hover${props.colorScheme === 'intl' ? ' is-intl' : ''}`}
      data-testid={props.testId ?? 'quote-hover-card'}
    >
      <div className="dsh-invest-ui-quote-hover-head">
        <div className="dsh-invest-ui-quote-hover-title">
          <strong className="dsh-invest-ui-quote-hover-name" title={props.display.name}>{props.display.name}</strong>
          <span className="dsh-invest-ui-quote-hover-meta">
            <span className="dsh-invest-ui-quote-hover-code">{props.display.code}</span>
            <span className="dsh-invest-ui-quote-hover-venue">{props.venue.toUpperCase()}</span>
          </span>
        </div>
        <div className="dsh-invest-ui-quote-hover-price" data-dir={direction}>
          <strong data-testid={props.priceTestId ?? 'quote-hover-price'}>{props.price}</strong>
          <span>{props.pct}</span>
        </div>
      </div>
      <div className="dsh-invest-ui-quote-hover-facts">
        {props.facts.map((fact) => (
          <span key={fact.key} className="dsh-invest-ui-quote-hover-fact" data-fact={fact.key}>
            <span className="dsh-invest-ui-quote-hover-fact-label">{fact.label}</span>
            <span className="dsh-invest-ui-quote-hover-fact-value">{fact.value}</span>
          </span>
        ))}
      </div>
      <div className="dsh-invest-ui-quote-hover-chart">{props.children}</div>
      {props.secondChart === undefined ? null : (
        <div className="dsh-invest-ui-quote-hover-chart">{props.secondChart}</div>
      )}
    </div>
  );
}
