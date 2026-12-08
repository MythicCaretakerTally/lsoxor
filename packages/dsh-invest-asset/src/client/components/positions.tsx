// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 持仓账目。
 *
 * 账户切片优先用 provider 注册的持仓卡(`resolveExecutorUi`):现货与合约的字段、
 * 单位、动作都不一样,通用表列不出这些差异。provider 没注册卡片(以及策略切片,
 * 它跨账户合并、没有单一执行器)才回落到四列表。
 *
 * 表列保留原来的取舍:标的(含方向与数量/均价/现价副行)、市值、权重、未实现;
 * 数量与价格从列里降到副行,是为了在约 600px 的面板里保住可读性。
 *
 * @module dsh-invest-asset/client/components/positions
 */

import type { ComponentType, ReactElement } from 'react';
import type { AccountView, ExecutorView, PositionView } from 'dsh-invest-executor-api';
import type { PositionCardUiProps } from 'dsh-invest-executor-ui';
import { resolveExecutorUi } from 'dsh-invest-executor-ui/registry';
import type { AssetPortfolio } from '../types.ts';
import { instrumentLabelOf } from '../format.ts';
import {
  formatMoney,
  formatPct,
  formatPrice,
  formatQty,
  formatShare,
  formatSignedMoney,
} from '../format.ts';
import type { AssetInstrumentTarget } from '../types.ts';
import type { Translate } from '../i18n.ts';
import {
  positionRowsOf,
  visibleRowsOf,
  type AssetPositionRow,
  type PositionSide,
  type PositionSort,
} from '../model.ts';
import { toneClass } from './shared.tsx';

/** 持仓账目 props。 */
export interface PositionsTableProps {
  readonly view: AssetPortfolio;
  readonly t: Translate;
  /** 当前语言 id;provider 卡自己有一份文案表,只认 `t.locale`。 */
  readonly locale?: string;
  readonly sort: PositionSort;
  readonly side: PositionSide;
  readonly onSort: (sort: PositionSort) => void;
  readonly onSide: (side: PositionSide) => void;
  readonly onOpenInstrument?: (target: AssetInstrumentTarget) => void;
}

/** 排序/筛选的一组。 */
interface ToolbarProps {
  readonly t: Translate;
  readonly total: number;
  readonly visible: number;
  readonly sort: PositionSort;
  readonly side: PositionSide;
  readonly onSort: (sort: PositionSort) => void;
  readonly onSide: (side: PositionSide) => void;
}

/**
 * 持仓工具条:排序两档、方向三档。
 *
 * 筛选只作用于这张表 —— hero 与构成带始终是整本账,不该被一个表格镜头改写。
 * @param props - 见 {@link ToolbarProps}。
 * @returns 工具条。
 */
function Toolbar(props: ToolbarProps): ReactElement {
  const { t, total, visible, sort, side, onSort, onSide } = props;
  const filtered = side !== 'all';
  const sides: readonly PositionSide[] = ['all', 'long', 'short'];
  const sideLabel: Record<PositionSide, string> = {
    all: t('asset.positions.sideAll'),
    long: t('asset.side.long'),
    short: t('asset.side.short'),
  };
  return (
    <div className="dsh-invest-asset-positions-head">
      <span className="dsh-invest-asset-positions-title">
        {t('asset.positions.title')}
        <span className="dsh-invest-asset-positions-count">
          {filtered ? t('asset.positions.countFiltered', { n: visible, total }) : total}
        </span>
      </span>
      <div className="dsh-invest-asset-positions-tools">
        <span className="dsh-invest-asset-positions-label">{t('asset.positions.sort')}</span>
        <div className="dsh-invest-asset-segment" role="group" aria-label={t('asset.positions.sortBy')}>
          <button
            type="button"
            className="dsh-invest-asset-segment-btn"
            aria-pressed={sort === 'exposure'}
            onClick={() => { onSort('exposure'); }}
          >
            {t('asset.positions.sortExposure')}
          </button>
          <button
            type="button"
            className="dsh-invest-asset-segment-btn"
            aria-pressed={sort === 'pnl'}
            onClick={() => { onSort('pnl'); }}
          >
            {t('asset.positions.sortPnl')}
          </button>
        </div>
        <div className="dsh-invest-asset-segment" role="group" aria-label={t('asset.positions.sideBy')}>
          {sides.map((one) => (
            <button
              key={one}
              type="button"
              className="dsh-invest-asset-segment-btn"
              aria-pressed={side === one}
              onClick={() => { onSide(one); }}
            >
              {sideLabel[one]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 方向标签。 */
function sideOf(row: AssetPositionRow, t: Translate): string {
  if (row.side === 'long') return t('asset.side.long');
  if (row.side === 'short') return t('asset.side.short');
  return t('asset.side.flat');
}

/** 权重条宽度:按权益计价时权重会超过 1,条子只画到 100%。 */
function barWidth(weight: number): string {
  const pct = Math.min(Math.abs(weight) * 100, 100);
  return `${Math.max(0, pct)}%`;
}

/** 权重的百分数:小于 10% 时留一位小数,否则四舍五入到整数。 */
function weightText(weight: number): string {
  return formatShare(weight, Math.abs(weight) < 0.1 ? 1 : 0);
}

/** provider 卡能用的账本上下文。 */
interface CardContext {
  readonly Component: ComponentType<PositionCardUiProps>;
  readonly executor: ExecutorView;
  readonly account: AccountView;
  readonly t: NonNullable<PositionCardUiProps['t']>;
}

/**
 * provider 卡只读 `t.locale` 与自己的文案表;资产页的 `t` 没有 locale,
 * 这里把当前语言补上,避免中文界面里的卡片落回 provider 的缺省语言。
 * @param t - 资产页翻译函数。
 * @param locale - 当前语言 id。
 * @returns 带 locale 的翻译函数。
 */
function cardTranslate(t: Translate, locale: string | undefined): CardContext['t'] {
  const active: 'zh' | 'en' = locale === 'zh' ? 'zh' : 'en';
  return Object.assign(
    (key: string, params?: Record<string, string | number>) => t(key, params),
    { locale: active },
  );
}

/**
 * 账户切片 → provider 卡上下文;策略切片或该 provider 没注册卡片时 undefined。
 * @param view - 组合切片。
 * @param t - 资产页翻译函数。
 * @param locale - 当前语言 id。
 * @returns 上下文或 undefined。
 */
function cardContextOf(
  view: AssetPortfolio,
  t: Translate,
  locale: string | undefined,
): CardContext | undefined {
  const identity = view.executor;
  if (identity === undefined || view.scope.kind !== 'account') return undefined;
  const Component = resolveExecutorUi(identity.pluginId, identity.kind).PositionCard;
  if (Component === undefined) return undefined;
  const accountId = view.scope.accountId;
  return {
    Component,
    t: cardTranslate(t, locale),
    executor: {
      executorId: identity.executorId,
      pluginId: identity.pluginId,
      kind: identity.kind,
      mode: identity.mode,
      accountId,
      venue: identity.venue,
      health: 'ok',
      ...(identity.marketType === undefined ? {} : { marketType: identity.marketType }),
    },
    account: {
      accountId,
      executorId: identity.executorId,
      label: view.label,
      mode: identity.mode,
      venue: identity.venue,
      equity: view.equity === undefined ? null : String(view.equity),
      currency: identity.currency ?? null,
    },
  };
}

/**
 * 持仓行 → provider 卡的只读投影。数字用原始字符串,格式化交给 provider。
 * @param row - 持仓行。
 * @param context - 卡片上下文。
 * @returns 持仓视图。
 */
function positionViewOf(row: AssetPositionRow, context: CardContext): PositionView {
  return {
    executorId: context.executor.executorId,
    accountId: context.account.accountId,
    instrument: {
      venue: row.instrument.venue,
      ticker: row.instrument.ticker,
      ...(row.instrument.market === undefined ? {} : { market: row.instrument.market }),
    },
    mode: context.executor.mode,
    qty: String(row.qty),
    avg: String(row.avgPrice),
    mark: String(row.markPrice),
    unrealizedPnl: String(row.unrealizedPnl),
    notional: String(row.notional),
  };
}

/** 四列持仓表(通用回退)。 */
function PositionTable(props: {
  readonly rows: readonly AssetPositionRow[];
  readonly t: Translate;
  readonly onOpenInstrument?: (target: AssetInstrumentTarget) => void;
}): ReactElement {
  const { rows, t, onOpenInstrument } = props;
  return (
    <div className="dsh-invest-asset-table-wrap">
      <table className="dsh-invest-asset-table">
        <thead>
          <tr>
            <th>{t('asset.col.instrument')}</th>
            <th className="dsh-invest-asset-num">{t('asset.col.notional')}</th>
            <th className="dsh-invest-asset-num">{t('asset.col.weight')}</th>
            <th className="dsh-invest-asset-num">{t('asset.col.unrealized')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="dsh-invest-asset-position" key={instrumentLabelOf(row.instrument)}>
              <td className="dsh-invest-asset-cell-symbol">
                <span className="dsh-invest-asset-symbol-line">
                  {onOpenInstrument === undefined ? (
                    <span className="dsh-invest-asset-symbol">{row.instrument.ticker}</span>
                  ) : (
                    <button
                      type="button"
                      className="dsh-invest-asset-symbol dsh-invest-asset-symbol-button"
                      title={t('asset.col.instrument')}
                      onClick={() => { if (row.target !== undefined) onOpenInstrument(row.target); }}
                    >
                      {row.instrument.ticker}
                    </button>
                  )}
                  <span className={`dsh-invest-asset-side is-${row.side}`}>{sideOf(row, t)}</span>
                </span>
                <span className="dsh-invest-asset-position-meta">
                  {t('asset.positions.qtyAvg', { qty: formatQty(row.qty), avg: formatPrice(row.avgPrice) })}
                  <span className="dsh-invest-asset-position-mark">
                    {t('asset.positions.mark', { price: formatPrice(row.markPrice) })}
                  </span>
                </span>
              </td>
              <td className="dsh-invest-asset-num" data-label={t('asset.col.notional')}>
                {formatMoney(row.notional)}
              </td>
              <td className="dsh-invest-asset-num dsh-invest-asset-cell-weight" data-label={t('asset.col.weight')}>
                <span className="dsh-invest-asset-weight-bar" aria-hidden="true">
                  <span
                    className={`dsh-invest-asset-weight-fill is-${row.side}`}
                    style={{ width: barWidth(row.weight) }}
                  />
                </span>
                <span className="dsh-invest-asset-weight-value">{weightText(row.weight)}</span>
              </td>
              <td
                className={`dsh-invest-asset-num ${toneClass(row.unrealizedPnl)}`}
                data-label={t('asset.col.unrealized')}
              >
                {formatSignedMoney(row.unrealizedPnl)}
                {row.pnlPct === undefined ? null : (
                  <span className="dsh-invest-asset-position-pct">{formatPct(row.pnlPct)}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 持仓账目。
 * @param props - 见 {@link PositionsTableProps}。
 * @returns 工具条 + provider 卡列表或通用表。
 */
export function PositionsTable(props: PositionsTableProps): ReactElement {
  const { view, t, locale, sort, side, onSort, onSide, onOpenInstrument } = props;
  const all = positionRowsOf(view);
  const total = all.length;
  const rows = visibleRowsOf(all, sort, side);
  const context = cardContextOf(view, t, locale);
  let body: ReactElement;
  if (rows.length === 0) {
    body = (
      <p className="dsh-invest-asset-positions-empty" role="status">
        {total === 0 ? t('asset.positions.empty') : t('asset.positions.filteredEmpty')}
      </p>
    );
  } else if (context === undefined) {
    body = (
      <PositionTable
        rows={rows}
        t={t}
        {...(onOpenInstrument === undefined ? {} : { onOpenInstrument })}
      />
    );
  } else {
    const PositionCard = context.Component;
    body = (
      <div className="dsh-invest-asset-position-cards">
        {rows.map((row) => (
          <PositionCard
            key={instrumentLabelOf(row.instrument)}
            t={context.t}
            executor={context.executor}
            account={context.account}
            position={positionViewOf(row, context)}
            readOnly
          />
        ))}
      </div>
    );
  }
  return (
    <>
      {total === 0 ? null : (
        <Toolbar
          t={t}
          total={total}
          visible={rows.length}
          sort={sort}
          side={side}
          onSort={onSort}
          onSide={onSide}
        />
      )}
      {body}
    </>
  );
}
