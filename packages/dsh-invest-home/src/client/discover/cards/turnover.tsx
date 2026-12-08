// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「成交趋势」卡与详情：近 N 个交易日两市成交额。
 *
 * 卡片画一段紧凑的柱状走势 + 最新成交额/日期 + 相对前一交易日的变化；详情是同一份
 * 数据的放大图与逐日列表。整卡点击交给首页外框（本组件不为整卡挂 onClick）。
 *
 * 载荷来自 `tencent:turnover`（`{ points: [{ date, amount }] }`），解析规则只在
 * `pointsOf` 一处：缺日期或金额不是有限非负数的点丢掉，而不是用 0 顶替 —— 那会把
 * 「没有这一格」画成「成交额是 0」。金额单位是元，展示时按语言缩写成亿/万或 B/M/K。
 *
 * @module dsh-invest-home/client/discover/cards/turnover
 */

import type { ReactElement } from 'react';
import type { HomeCardProps } from '../../../shared/cards.ts';
import type { HomeCardDetailProps } from '../detail-props.ts';
import {
  CardBody,
  formatAmount,
  formatPct,
  stateBlock,
  toneClass,
  translator,
  type Translate,
} from './common.tsx';

/** 成交趋势的一个点：日期 + 成交额（元）。 */
export interface TurnoverPoint {
  readonly date: string;
  readonly amount: number;
}

/** 相对前一交易日的变化（百分数）；缺前一日或前值为 0 时为 null。 */
function changeOf(current: TurnoverPoint, previous: TurnoverPoint | undefined): number | null {
  if (previous === undefined || previous.amount <= 0) return null;
  return (current.amount - previous.amount) / previous.amount * 100;
}

/**
 * 把 `ready.value` 收窄成逐日点；形状不对时 undefined（按空态画，不编造数据）。
 * @param value - dataset 载荷。
 * @returns 可用点；形状不对时 undefined。
 */
export function pointsOf(value: unknown): readonly TurnoverPoint[] | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const points = (value as { points?: unknown }).points;
  if (!Array.isArray(points)) return undefined;
  const parsed: TurnoverPoint[] = [];
  for (const point of points) {
    if (typeof point !== 'object' || point === null || Array.isArray(point)) continue;
    const record = point as Record<string, unknown>;
    const date = record['date'];
    const amount = record['amount'];
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) continue;
    parsed.push({ date, amount });
  }
  return parsed;
}

/**
 * 日频数据的口径提示。
 *
 * 卡片与详情都拿「最后两根日线」算变化：收盘后是全天 vs 全天，盘中最后一根只是
 * 当日累计到此刻，所以百分比会偏低。宁可把它写出来，也不要让用户以为这是同比。
 */
function caveatBlock(t: Translate): ReactElement {
  return <p className="dsh-invest-home-tencent-caveat">{t('card.turnover.caveat')}</p>;
}

/**
 * 成交额的柱状走势。
 *
 * 用 `viewBox` 固定坐标、由 CSS 决定实际宽高：不测布局、不依赖 ResizeObserver，
 * 卡片在 masonry 里被拉宽/压窄时柱子跟着缩放。最后一根（最新交易日）用高亮色。
 * @param props - 点、语言与尺寸档。
 * @returns SVG。
 */
function TurnoverChart(props: {
  readonly points: readonly TurnoverPoint[];
  readonly locale?: string;
  readonly large: boolean;
}): ReactElement {
  const t = translator(props.locale);
  const height = props.large ? 100 : 34;
  const width = 100;
  const max = props.points.reduce((top, point) => Math.max(top, point.amount), 0);
  /*
   * 首根贴左、末根贴右:图表与上面的数值/下面的说明共享同一条边线,而不是每根柱子
   * 各留半个格子的空。根数为 1 时没有间距,单根就是整宽。
   */
  const barWidth = Math.max(0.35, (width / Math.max(1, props.points.length)) * 0.72);
  const step = props.points.length > 1 ? (width - barWidth) / (props.points.length - 1) : 0;
  const average = props.points.reduce((sum, point) => sum + point.amount, 0) / props.points.length;
  const averageY = max > 0
    ? height - Math.max(0.8, (average / max) * (height - 2))
    : height;
  return (
    <svg
      className={`dsh-invest-home-tencent-chart${props.large ? ' dsh-invest-home-tencent-chart-detail' : ''}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={t('card.turnover.chartAria', { count: props.points.length })}
      data-turnover-chart={props.large ? 'detail' : 'card'}
    >
      {props.points.map((point, index) => {
        const ratio = max > 0 ? point.amount / max : 0;
        const barHeight = max > 0 ? Math.max(0.8, ratio * (height - 2)) : 0.8;
        const latest = index === props.points.length - 1;
        return (
          <rect
            key={point.date}
            className={`dsh-invest-home-tencent-bar${latest ? ' dsh-invest-home-tencent-bar-latest' : ''}`}
            x={index * step}
            y={height - barHeight}
            width={barWidth}
            height={barHeight}
            rx={Math.min(0.6, barWidth / 2)}
            opacity={0.3 + 0.7 * ((index + 1) / props.points.length)}
            data-turnover-bar={index}
          />
        );
      })}
      {/* 均值线是这段走势的参照:柱子的绝对高度不说明「比平时忙还是闲」。 */}
      <line
        className="dsh-invest-home-tencent-chart-average"
        data-turnover-average
        x1={0}
        x2={width}
        y1={averageY}
        y2={averageY}
      />
    </svg>
  );
}

/** 最新值 + 日期 + 相对前一交易日变化。 */
function LatestBlock(props: {
  readonly latest: TurnoverPoint;
  readonly previous: TurnoverPoint | undefined;
  readonly locale?: string;
  readonly detail: boolean;
}): ReactElement {
  const t = translator(props.locale);
  const change = changeOf(props.latest, props.previous);
  return (
    <div className={props.detail ? 'dsh-invest-home-tencent-latest is-detail' : 'dsh-invest-home-tencent-latest'}>
      <span className="dsh-invest-home-tencent-latest-label">{t('card.turnover.latest')}</span>
      <span className="dsh-invest-home-tencent-amount">{formatAmount(props.latest.amount, props.locale)}</span>
      <span className="dsh-invest-home-tencent-date">{props.latest.date}</span>
      {change === null ? null : (
        <span className={`dsh-invest-home-tencent-change ${toneClass(change)}`} title={t('card.turnover.change')}>
          {formatPct(change)}
        </span>
      )}
    </div>
  );
}

/** 卡片的摘要行:交易日数 + 口径 + 较前日变化。 */
function TurnoverSummary(props: {
  readonly count: number;
  readonly change: number | null;
  readonly locale?: string;
}): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-tencent-turnover-summary">
      <span className="dsh-invest-home-tencent-turnover-count">{t('card.turnover.days', { count: props.count })}</span>
      <span className="dsh-invest-home-tencent-turnover-hint" title={t('card.turnover.scope')}>
        {t('card.turnover.scope')}
      </span>
      {props.change === null ? null : (
        <span className="dsh-invest-home-tencent-turnover-delta" data-turnover-delta title={t('card.turnover.change')}>
          {t('card.turnover.dayChange')} {formatPct(props.change)}
        </span>
      )}
    </div>
  );
}

/** 卡片 body。 */
export function TurnoverCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-tencent-card" data-home-card="turnover">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const points = pointsOf(value);
          if (points === undefined || points.length === 0) return stateBlock(t, 'card.empty');
          const latest = points[points.length - 1]!;
          const previous = points.length > 1 ? points[points.length - 2] : undefined;
          return (
            <>
              <TurnoverSummary
                count={points.length}
                change={changeOf(latest, previous)}
                locale={props.locale}
              />
              <div className="dsh-invest-home-tencent-turnover-hero">
                <span className="dsh-invest-home-tencent-latest-label">{t('card.turnover.latest')}</span>
                <span className="dsh-invest-home-tencent-amount">{formatAmount(latest.amount, props.locale)}</span>
                <span className="dsh-invest-home-tencent-date">{latest.date}</span>
              </div>
              <TurnoverChart points={points} locale={props.locale} large={false} />
            </>
          );
        }}
      />
    </div>
  );
}

/** 详情 body；`DetailStack` 已经画了返回按钮与标题。 */
export function TurnoverDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-tencent-detail" data-home-card-detail="turnover">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const points = pointsOf(value);
          if (points === undefined || points.length === 0) return stateBlock(t, 'card.empty');
          const latest = points[points.length - 1]!;
          const previous = points.length > 1 ? points[points.length - 2] : undefined;
          // 列表新在前：用户先看最近的，再往回读；走势图仍是左旧右新。
          const rows = points.map((point, index) => ({
            point,
            previous: index === 0 ? undefined : points[index - 1],
          })).reverse();
          return (
            <>
              <p className="dsh-invest-home-tencent-caption">{t('card.detail.turnover', { count: points.length })}</p>
              <LatestBlock latest={latest} previous={previous} locale={props.locale} detail />
              <TurnoverChart points={points} locale={props.locale} large />
              {caveatBlock(t)}
              <div className="dsh-invest-home-tencent-table">
                <div className="dsh-invest-home-tencent-row dsh-invest-home-tencent-row-head">
                  <span>{t('card.turnover.date')}</span>
                  <span className="dsh-invest-home-tencent-num">{t('card.turnover.amount')}</span>
                  <span className="dsh-invest-home-tencent-num">{t('card.turnover.dayChange')}</span>
                </div>
                {rows.map(({ point, previous: prior }, index) => {
                  const change = changeOf(point, prior);
                  return (
                    <div className="dsh-invest-home-tencent-row" key={point.date} data-turnover-index={index}>
                      <span>{point.date}</span>
                      <span className="dsh-invest-home-tencent-num">{formatAmount(point.amount, props.locale)}</span>
                      <span className={`dsh-invest-home-tencent-num ${change === null ? '' : toneClass(change)}`}>
                        {change === null ? '—' : formatPct(change)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          );
        }}
      />
    </div>
  );
}
