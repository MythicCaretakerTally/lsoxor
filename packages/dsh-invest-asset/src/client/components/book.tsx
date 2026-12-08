// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 组合账目。
 *
 * 只有一个组合时账目直接铺开 —— 不要求用户先点一下才能看到自己的持仓;多个组合时
 * 每个组合一行,行头带关键数字,点开才是完整数字行与持仓。这样行头与展开体不再把
 * 同一组数字说两遍。
 *
 * 多组合是一本账页:列头给数字命名,行共用一套列宽,展开的组合连同它的持仓落在
 * 同一张抬起的纸上。计算时间只在各组合不一致时出现 —— 每次都相同的那一行字是噪音。
 *
 * @module dsh-invest-asset/client/components/book
 */

import { memo, type ReactElement } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AssetPortfolio } from '../types.ts';
import {
  formatClock,
  formatMoney,
  formatSignedMoney,
  pnlTone,
} from '../format.ts';
import type { AssetInstrumentTarget } from '../types.ts';
import type { Translate } from '../i18n.ts';
import type { PositionSide, PositionSort } from '../model.ts';
import { PositionsTable } from './positions.tsx';
import { StatRow, toneClass, type StatCell } from './shared.tsx';

/** 组合账目 props。 */
export interface AssetBookProps {
  readonly views: readonly AssetPortfolio[];
  /** 当前展开的组合 id(多组合时);单组合忽略。 */
  readonly expandedId?: string;
  readonly onExpand: (id: string) => void;
  readonly t: Translate;
  readonly locale?: string;
  readonly sort: PositionSort;
  readonly side: PositionSide;
  readonly onSort: (sort: PositionSort) => void;
  readonly onSide: (side: PositionSide) => void;
  readonly onOpenInstrument?: (target: AssetInstrumentTarget) => void;
  /** aria id 的稳定前缀(多组合时每个展开体一个)。 */
  readonly baseId: string;
}

/**
 * 组合体里补足行头没画的那几个数:行头是权益/毛敞口 + 未实现,这里给其余的。
 * @param view - 组合。
 * @param t - 翻译。
 * @returns 数字格。
 */
function bodyCells(view: AssetPortfolio, t: Translate): readonly StatCell[] {
  const cells: StatCell[] = [];
  if (view.scope.kind === 'account') {
    cells.push({ key: 'cash', label: t('asset.stat.cash'), value: formatMoney(view.cash) });
    cells.push({ key: 'gross', label: t('asset.stat.gross'), value: formatMoney(view.exposure.gross) });
  }
  cells.push({ key: 'net', label: t('asset.stat.net'), value: formatSignedMoney(view.exposure.net) });
  cells.push({
    key: 'realized',
    label: t('asset.stat.realized'),
    value: formatSignedMoney(view.realizedPnl),
    tone: pnlTone(view.realizedPnl),
  });
  return cells;
}

/** 组合行头的主数字:账户看权益,策略看毛敞口。 */
function primaryOf(view: AssetPortfolio): number | undefined {
  return view.scope.kind === 'account' ? view.equity : view.exposure.gross;
}

/** 主数字的名字:同一本账页里每个组合都只是账户或只是策略,列头只写一次。 */
function primaryLabel(view: AssetPortfolio, t: Translate): string {
  return view.scope.kind === 'account' ? t('asset.book.col.equity') : t('asset.stat.gross');
}

/**
 * 组合账目。
 * @param props - 见 {@link AssetBookProps}。
 * @returns 账目。
 */
function AssetBookView(props: AssetBookProps): ReactElement {
  const { views, expandedId, onExpand, t, locale, sort, side, onSort, onSide, onOpenInstrument, baseId } = props;
  const positionsProps = {
    t,
    ...(locale === undefined ? {} : { locale }),
    sort,
    side,
    onSort,
    onSide,
    ...(onOpenInstrument === undefined ? {} : { onOpenInstrument }),
  };
  const asOf = (view: AssetPortfolio): string =>
    t('asset.book.asOf', { time: formatClock(view.asOf, locale) });

  if (views.length === 1) {
    const view = views[0] as AssetPortfolio;
    return (
      <section className="dsh-invest-asset-book" aria-label={t('asset.book.label')}>
        <div className="dsh-invest-asset-book-head">
          <span className="dsh-invest-asset-book-label">{view.label}</span>
          <span className="dsh-invest-asset-book-meta">{asOf(view)}</span>
        </div>
        <PositionsTable view={view} {...positionsProps} />
      </section>
    );
  }

  /*
   * 同一次账本读会让各组合的计算时间落在同一刻,逐行重复同一句"计算于"只是在
   * 每一行塞字。真的有落后的账户时,差异才值得看。
   */
  // 空组合没有自己的估值时刻，不参与比较；否则现价一秒一跳会把每一行都变成
  // 「计算于 …」。
  const showAsOf = new Set(views.filter((view) => view.positions.length > 0).map((view) => view.asOf)).size > 1;
  const primaryHead = primaryLabel(views[0] as AssetPortfolio, t);

  return (
    <section className="dsh-invest-asset-book" aria-label={t('asset.book.label')}>
      <div className="dsh-invest-asset-book-colhead" aria-hidden="true">
        <span>{t('asset.book.label')}</span>
        <span className="dsh-invest-asset-book-colhead-fig">{primaryHead}</span>
        <span className="dsh-invest-asset-book-colhead-fig">{t('asset.col.unrealized')}</span>
      </div>
      <ul className="dsh-invest-asset-book-list" role="list">
        {views.map((view, index) => {
          const open = view.id === expandedId;
          const bodyId = `${baseId}-body-${index}`;
          const labelId = `${baseId}-label-${index}`;
          return (
            <li className={`dsh-invest-asset-book-item${open ? ' is-open' : ''}`} key={view.id}>
              <button
                type="button"
                className="dsh-invest-asset-book-row"
                aria-expanded={open}
                {...(open ? { 'aria-controls': bodyId } : {})}
                onClick={() => { onExpand(view.id); }}
              >
                <span className="dsh-invest-asset-book-row-main">
                  <span className="dsh-invest-asset-book-label" id={labelId} title={view.label}>{view.label}</span>
                  {showAsOf ? <span className="dsh-invest-asset-book-meta">{asOf(view)}</span> : null}
                </span>
                <span className="dsh-invest-asset-book-figure">
                  <span className="dsh-invest-asset-sr">{primaryLabel(view, t)}{' '}</span>
                  {formatMoney(primaryOf(view))}
                </span>
                <span className={`dsh-invest-asset-book-pnl ${toneClass(view.unrealizedPnl)}`}>
                  <span className="dsh-invest-asset-sr">{t('asset.col.unrealized')}{' '}</span>
                  {formatSignedMoney(view.unrealizedPnl)}
                </span>
                <ChevronDown size={14} className="dsh-invest-asset-book-chevron" aria-hidden="true" />
              </button>
              {open ? (
                <div
                  className="dsh-invest-asset-book-body"
                  id={bodyId}
                  role="region"
                  aria-labelledby={labelId}
                >
                  <StatRow cells={bodyCells(view, t)} inline />
                  <PositionsTable view={view} {...positionsProps} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** memo 包装：父级只因状态行/计时器重渲染时跳过整本账。 */
export const AssetBook = memo(AssetBookView);
