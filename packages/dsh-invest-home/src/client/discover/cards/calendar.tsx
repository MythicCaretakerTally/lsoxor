/**
 * 财经日历卡与详情。
 *
 * 卡片画 6 个**即将发布**的事件（日期+时间 / 事件 / 重要度 / 地区 / 公布值/预期/前值），
 * **没有标的行** —— 点卡片其它位置由首页外框打开详情。事件标题在上游给了原文页
 * （华尔街见闻的日历条目页）时是链接，点它直接跳原文。前瞻正文（`foresight`）卡片
 * 只画第一条真有前瞻的行（截两行），详情每行都画。
 * 详情是更大的事件表：日期/时间/事件/重要度/地区/前值/预期/实际，最多 20 行（与
 * dataset 的默认 `limit` 一致，不再声称「全部」）；底部标注数据来源（华尔街见闻）。
 *
 * 载荷的解析规则只在 `eventsOf` 一处：缺日期/事件的行丢掉，`importance` 只认 1–4；
 * 缺失的可选字段不编造（详情用 `—` 占位，卡片直接不画）。
 *
 * @module dsh-invest-home/client/discover/cards/calendar
 */

import type { ReactElement } from 'react';
import type { HomeCardProps } from '../../../shared/cards.ts';
import type { HomeCardDetailProps } from '../detail-props.ts';
import {
  CardBody,
  numberOf,
  rowsOf,
  stateBlock,
  textOf,
  translator,
  type Translate,
} from './common.tsx';

/** 卡片最多画 6 行；再多留给详情。 */
const CARD_ROWS = 6;

/** 详情最多画 20 行：与宿主卡片订阅的 `{ limit: 20 }` 一致（不是 dataset 上限 100）。 */
const DETAIL_ROWS = 20;

/** 校验后的一行。 */
interface EventRow {
  readonly date: string;
  readonly time?: string;
  readonly event: string;
  readonly importance?: number;
  readonly country?: string;
  readonly previous?: string;
  readonly forecast?: string;
  readonly actual?: string;
  readonly url?: string;
  readonly foresight?: string;
}

/**
 * 把 `ready.value` 收窄成日历行。
 * @param value - dataset 载荷。
 * @returns 可用行；形状不对时 undefined。
 */
function eventsOf(value: unknown): readonly EventRow[] | undefined {
  const rows = rowsOf(value);
  if (rows === undefined) return undefined;
  const parsed: EventRow[] = [];
  for (const row of rows) {
    const date = textOf(row['date']);
    const event = textOf(row['event']);
    if (date === undefined || event === undefined) continue;
    const time = textOf(row['time']);
    const importance = numberOf(row['importance']);
    const country = textOf(row['country']);
    const previous = textOf(row['previous']);
    const forecast = textOf(row['forecast']);
    const actual = textOf(row['actual']);
    const url = typeof row['url'] === 'string' && /^https?:\/\//.test(row['url']) ? row['url'] : undefined;
    const foresight = typeof row['foresight'] === 'string' ? row['foresight'].trim() : '';
    parsed.push({
      date,
      event,
      ...(time === undefined ? {} : { time }),
      ...(importance !== undefined && Number.isInteger(importance) && importance >= 1 && importance <= 4
        ? { importance }
        : {}),
      ...(country === undefined ? {} : { country }),
      ...(previous === undefined ? {} : { previous }),
      ...(forecast === undefined ? {} : { forecast }),
      ...(actual === undefined ? {} : { actual }),
      ...(url === undefined ? {} : { url }),
      ...(foresight === '' ? {} : { foresight }),
    });
  }
  return parsed;
}

/**
 * 重要度文案：4 高、3 中、1–2 低（上游口径，数字越大越重要）。
 * @param t - 文案函数。
 * @param importance - 1–4；缺失时 undefined。
 * @returns 可读文案。
 */
function importanceLabel(t: Translate, importance: number | undefined): string | undefined {
  if (importance === undefined) return undefined;
  if (importance >= 4) return t('card.calendar.high');
  if (importance === 3) return t('card.calendar.medium');
  return t('card.calendar.low');
}

/**
 * 重要度的颜色类。
 * @param importance - 1–4。
 * @returns 命名空间里的类名。
 */
function importanceClass(importance: number): string {
  if (importance >= 4) return 'dsh-invest-home-cards-calendar-importance-high';
  if (importance === 3) return 'dsh-invest-home-cards-calendar-importance-medium';
  return 'dsh-invest-home-cards-calendar-importance-low';
}

/** `YYYY-MM-DD` → 月/日;别的形状返回 undefined(原样显示,不猜)。 */
function datePartsOf(date: string): { readonly month: string; readonly day: string } | undefined {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return undefined;
  return { month: match[1] ?? '', day: match[2] ?? '' };
}

/** 卡片里的一行事件（行本身不是按钮：整卡点击归首页外框；标题可能是原文链接）。 */
function CalendarLine(props: {
  readonly row: EventRow;
  readonly index: number;
  readonly locale?: string;
  /** 要不要画前瞻正文；卡片只给一条行画，详情全画。 */
  readonly showForesight?: boolean;
}): ReactElement {
  const t = translator(props.locale);
  const { row } = props;
  const importance = importanceLabel(t, row.importance);
  const parts = datePartsOf(row.date);
  return (
    <div
      className="dsh-invest-home-cards-calendar-row"
      data-calendar-index={props.index}
      data-calendar-date={row.date}
    >
      <span className="dsh-invest-home-cards-calendar-when">
        {parts === undefined ? (
          <span className="dsh-invest-home-cards-calendar-date">{row.date}</span>
        ) : (
          <span className="dsh-invest-home-cards-calendar-tile" aria-label={row.date}>
            <span className="dsh-invest-home-cards-visually-hidden">{row.date}</span>
            <span className="dsh-invest-home-cards-calendar-tile-month">{parts.month}</span>
            <span className="dsh-invest-home-cards-calendar-tile-day">{parts.day}</span>
          </span>
        )}
        {row.time === undefined ? null : <span className="dsh-invest-home-cards-calendar-time">{row.time}</span>}
      </span>
      <span className="dsh-invest-home-cards-calendar-main">
        <span className="dsh-invest-home-cards-calendar-event" title={row.event}>
          {row.url === undefined
            ? row.event
            : (
              <a href={row.url} target="_blank" rel="noreferrer noopener">
                {row.event}
              </a>
            )}
        </span>
        <span className="dsh-invest-home-cards-calendar-meta">
          {row.country === undefined ? null : (
            <span className="dsh-invest-home-cards-calendar-country">{row.country}</span>
          )}
          {row.importance === undefined || importance === undefined ? null : (
            <span
              className={`dsh-invest-home-cards-calendar-importance ${importanceClass(row.importance)}`}
              data-importance={row.importance}
            >
              {importance}
            </span>
          )}
          {row.actual === undefined ? null : (
            <span className="dsh-invest-home-cards-calendar-value">{t('card.calendar.actual')} {row.actual}</span>
          )}
          {row.forecast === undefined ? null : (
            <span className="dsh-invest-home-cards-calendar-value">{t('card.calendar.forecast')} {row.forecast}</span>
          )}
          {row.previous === undefined ? null : (
            <span className="dsh-invest-home-cards-calendar-value">{t('card.calendar.previous')} {row.previous}</span>
          )}
        </span>
        {props.showForesight === true && row.foresight !== undefined ? (
          <p className="dsh-invest-home-cards-calendar-foresight">{row.foresight}</p>
        ) : null}
      </span>
    </div>
  );
}

/** 数据来源标注：日历不是东财的数据，卡片与详情都要写清。 */
function SourceNote(props: { readonly locale?: string }): ReactElement {
  const t = translator(props.locale);
  return (
    <p className="dsh-invest-home-cards-calendar-source" data-calendar-source="wallstreetcn">
      {t('card.calendar.source')}
    </p>
  );
}

/** 卡片 body。 */
export function CalendarCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-card" data-home-card="calendar">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const rows = eventsOf(value);
          if (rows === undefined || rows.length === 0) return stateBlock(t, 'card.empty');
          const visible = rows.slice(0, CARD_ROWS);
          // 卡片只画一条前瞻:给第一条真有前瞻的行(首行常常没有)。
          const foresightAt = visible.findIndex((row) => row.foresight !== undefined);
          return (
            <>
              <div className="dsh-invest-home-cards-calendar-list">
                {visible.map((row, index) => (
                  <CalendarLine
                    key={`${row.date}-${row.time ?? ''}-${row.event}-${index}`}
                    row={row}
                    index={index}
                    locale={props.locale}
                    showForesight={index === foresightAt}
                  />
                ))}
              </div>
              <SourceNote locale={props.locale} />
            </>
          );
        }}
      />
    </div>
  );
}

/** 详情 body；`DetailStack` 已经画了返回按钮与标题。 */
export function CalendarDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-detail" data-home-card-detail="calendar">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const rows = eventsOf(value);
          if (rows === undefined || rows.length === 0) return stateBlock(t, 'card.empty');
          return (
            <>
              <p className="dsh-invest-home-cards-caption">{t('card.detail.calendar')}</p>
              {/*
               * 详情与卡片用同一行:日期块 + 事件 + 地区/重要度/值。八列桌面表格
               * 在 619px 里会把「日期」和「时间」挤成一串、表头互相压住;日历的
               * 阅读单位本来就是「某天某时发生什么」,不是逐列比较。
               */}
              <div className="dsh-invest-home-cards-calendar-list is-detail">
                {rows.slice(0, DETAIL_ROWS).map((row, index) => (
                  <CalendarLine
                    key={`${row.date}-${row.time ?? ''}-${row.event}-${index}`}
                    row={row}
                    index={index}
                    locale={props.locale}
                    showForesight
                  />
                ))}
              </div>
              <SourceNote locale={props.locale} />
            </>
          );
        }}
      />
    </div>
  );
}
