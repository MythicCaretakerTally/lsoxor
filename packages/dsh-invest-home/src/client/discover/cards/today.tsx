// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「今天炒什么」:要闻的导语 + 快读列表。
 *
 * 卡片与详情都归首页;数据来自 `home:today` 场景(东财要闻主源、新浪快讯第二源),
 * 首页只消费场景的载荷形状,不直接抓网络。
 *
 * 标题有原文地址时就是链接:链接天然命中卡片外框的交互元素判据,点标题只跳原文,
 * 不会同时打开详情。
 *
 * @module dsh-invest-home/client/discover/cards/today
 */

import { createElement, type ReactElement } from 'react';
import type { HomeCardProps } from '../../../shared/cards.ts';
import type { HomeCardDetailProps } from '../detail-props.ts';
import { CardErrorState, CardLoadingState } from '../card-state.tsx';
import { translator, type Translate } from './translate.ts';

/** 卡片最多画 6 条;再多留给详情。 */
const CARD_ROWS = 6;

/** 详情最多画 20 条(与 dataset 的 limit 上限一致)。 */
const DETAIL_ROWS = 20;

/** 一条要闻。 */
interface NewsItem {
  readonly id: string;
  readonly title: string;
  readonly time: string;
  readonly summary: string;
  readonly url?: string;
}

/** 只收 `{ items: NewsItem[] }`;坏行丢掉,不编造标题。 */
function itemsOf(value: unknown): readonly NewsItem[] | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const raw = (value as { items?: unknown }).items;
  if (!Array.isArray(raw)) return undefined;
  const items: NewsItem[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record['id'] === 'string' ? record['id'] : '';
    const title = typeof record['title'] === 'string' ? record['title'].trim() : '';
    if (id === '' || title === '') continue;
    const time = typeof record['time'] === 'string' ? record['time'] : '';
    const summary = typeof record['summary'] === 'string' ? record['summary'].trim() : '';
    const url = typeof record['url'] === 'string' && /^https?:\/\//.test(record['url']) ? record['url'] : undefined;
    items.push({ id, title, time, summary, ...(url === undefined ? {} : { url }) });
  }
  return items;
}

/** 时间 `YYYY-MM-DD HH:MM:SS` → `HH:MM`;不认的形状原样给。 */
function clockOf(time: string): string {
  const match = /^\d{4}-\d{2}-\d{2} (\d{2}:\d{2})/.exec(time);
  return match?.[1] ?? time;
}

/** 详情的时间列:`11-20` + `22:40` 两行;不认的形状整体放第一行。 */
function dayOf(time: string): { readonly date: string; readonly clock: string } {
  const match = /^\d{4}-(\d{2}-\d{2}) (\d{2}:\d{2})/.exec(time);
  return match === null ? { date: time, clock: '' } : { date: match[1] ?? '', clock: match[2] ?? '' };
}

/** 去掉摘要开头与标题重复的【…】段;整段就是标题时返回空串。 */
function summaryOf(title: string, summary: string): string {
  const trimmed = summary.trim();
  if (trimmed === '') return '';
  const normalize = (text: string): string =>
    text.replace(/[\s，。、；：！？,.;:!?「」『』【】()（）"'“”‘’]/g, '');
  const bracket = /^【([^】]+)】/.exec(trimmed);
  if (bracket !== null) {
    const head = normalize(bracket[1] ?? '');
    const normalizedTitle = normalize(title);
    if (head !== '' && (normalizedTitle.startsWith(head.slice(0, 16)) || head.startsWith(normalizedTitle.slice(0, 16)))) {
      return trimmed.slice(bracket[0].length).trim();
    }
  }
  return normalize(trimmed) === normalize(title) ? '' : trimmed;
}

/** 一条要闻;导语显示摘要,其余只留标题。 */
function NewsRow(props: {
  readonly item: NewsItem;
  readonly index: number;
  readonly lead: boolean;
}): ReactElement {
  return (
    <li className="dsh-invest-home-today-row" data-today-index={props.index} data-lead={props.lead ? 'true' : 'false'}>
      <time className="dsh-invest-home-today-time" dateTime={props.item.time}>{clockOf(props.item.time)}</time>
      <div className="dsh-invest-home-today-main">
        <h3 className="dsh-invest-home-today-title">
          {props.item.url === undefined
            ? props.item.title
            : (
              <a href={props.item.url} target="_blank" rel="noreferrer noopener">
                {props.item.title}
              </a>
            )}
        </h3>
        {props.lead && props.item.summary !== '' ? (
          <p className="dsh-invest-home-today-summary">{props.item.summary}</p>
        ) : null}
      </div>
    </li>
  );
}

/** 空态:一句话,不画空列表。 */
function emptyBlock(t: Translate): ReactElement {
  return <p className="dsh-invest-home-today-state" role="status">{t('card.empty')}</p>;
}

/** 卡片 body。根节点始终在,「组件已挂载」的标记不随数据状态消失。 */
export function TodayCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  let body: ReactElement;
  if (props.data.status === 'loading') {
    body = createElement(CardLoadingState, { locale: props.locale });
  } else if (props.data.status === 'error') {
    body = createElement(CardErrorState, { data: props.data, locale: props.locale });
  } else {
    const items = props.data.status === 'ready' ? itemsOf(props.data.value) : undefined;
    if (items === undefined || items.length === 0) {
      body = emptyBlock(t);
    } else {
      const visible = items.slice(0, CARD_ROWS);
      const latest = visible[0];
      body = (
        <>
          <div className="dsh-invest-home-today-summary-bar">
            <span className="dsh-invest-home-today-count">{t('today.count', { count: visible.length })}</span>
            {latest === undefined ? null : (
              <span className="dsh-invest-home-today-latest">{t('today.latest', { time: clockOf(latest.time) })}</span>
            )}
          </div>
          <ol className="dsh-invest-home-today-list" data-today-list>
            {visible.map((item, index) => (
              <NewsRow key={item.id} item={item} index={index} lead={index === 0} />
            ))}
          </ol>
        </>
      );
    }
  }
  return <div className="dsh-invest-home-today" data-home-card="today">{body}</div>;
}

/** 详情 body:完整要闻 + 原文链接。根节点始终在,状态切换不换外壳。 */
export function TodayDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  let body: ReactElement;
  if (props.data.status === 'loading') {
    body = createElement(CardLoadingState, { locale: props.locale });
  } else if (props.data.status === 'error') {
    body = createElement(CardErrorState, { data: props.data, locale: props.locale });
  } else {
    const items = props.data.status === 'ready' ? itemsOf(props.data.value) : undefined;
    if (items === undefined || items.length === 0) {
      body = emptyBlock(t);
    } else {
      body = (
        <>
          <p className="dsh-invest-home-today-caption">{t('detail.today')}</p>
          <div className="dsh-invest-home-today-detail-list">
            {items.slice(0, DETAIL_ROWS).map((item, index) => {
              const when = dayOf(item.time);
              const summary = summaryOf(item.title, item.summary);
              return (
                <article className="dsh-invest-home-today-detail-row" key={item.id} data-today-index={index}>
                  <span className="dsh-invest-home-today-detail-time" title={item.time}>
                    <span className="dsh-invest-home-today-detail-date">{when.date}</span>
                    {when.clock === '' ? null : (
                      <span className="dsh-invest-home-today-detail-clock">{when.clock}</span>
                    )}
                  </span>
                  <div className="dsh-invest-home-today-detail-main">
                    <h3 className="dsh-invest-home-today-title">
                      {item.url === undefined
                        ? item.title
                        : (
                          <a href={item.url} target="_blank" rel="noreferrer noopener">
                            {item.title}
                          </a>
                        )}
                    </h3>
                    {summary === '' ? null : <p className="dsh-invest-home-today-summary">{summary}</p>}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      );
    }
  }
  return <div className="dsh-invest-home-today-detail" data-home-card-detail="today">{body}</div>;
}
