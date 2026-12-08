/**
 * 资讯列表：同一条载荷的两种读法。
 *
 * `lead`（要闻）第一条给整行导语 + 摘要，其余收成单行标题；`wire`（快讯）是带
 * 时间轴的流水。两者不共用一套行样式 —— 版式本身在回答「这是文章还是播报」。
 *
 * @module dsh-invest-market/client/components/modules/news
 */

import type { ReactNode } from 'react';
import { formatMarketTime } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { NewsPayload } from '../../market-data.ts';
import { EmptyState, listOf } from './shared.tsx';

/** 一张资讯卡的内容。 */
export function NewsList(props: {
  value: NewsPayload;
  t: Translate;
  closed: boolean;
  variant: 'lead' | 'wire';
}): ReactNode {
  const { value, t, closed, variant } = props;
  const items = listOf(value.items);
  if (items.length === 0) return <EmptyState t={t} closed={closed} />;
  return (
    <ul className={`dsh-invest-market-news is-${variant}`}>
      {items.map((item, index) => {
        const lead = variant === 'lead' && index === 0;
        return (
          <li
            key={item.id}
            className={`dsh-invest-market-news-item${lead ? ' is-lead' : ''}`}
          >
            <span className="dsh-invest-market-news-time">{formatMarketTime(item.time)}</span>
            {item.url === undefined ? (
              <span className="dsh-invest-market-news-title">{item.title}</span>
            ) : (
              <a
                className="dsh-invest-market-news-title"
                href={item.url}
                target="_blank"
                rel="noreferrer noopener"
              >
                {item.title}
              </a>
            )}
            {item.summary !== '' && lead ? (
              <p className="dsh-invest-market-news-summary">{item.summary}</p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
