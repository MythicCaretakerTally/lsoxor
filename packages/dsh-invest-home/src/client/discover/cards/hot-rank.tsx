// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 人气榜卡片:名次是主轴。
 *
 * 名次徽标固定在左侧,名称/代码占一列,涨跌幅右对齐;「为什么在榜上」的归因退到
 * 第二行。整页(点卡片或底部「查看更多」)多画名次变化与标签 —— 十行以内看的是
 * 「现在谁最热」,不是「它比昨天升了几位」。
 *
 * @module dsh-invest-home/client/discover/cards/hot-rank
 */

import { createElement, type ReactElement } from 'react';
import type { HomeCardProps } from '../../../shared/cards.ts';
import { CardErrorState, CardLoadingState } from '../card-state.tsx';
import { parseHot, pctOf, type HotRow } from '../hot-rows.ts';
import { translator } from './translate.ts';

/** 一行榜单。 */
function RankRow(props: { readonly row: HotRow; readonly onOpen?: () => void }): ReactElement {
  const { row, onOpen } = props;
  const pct = pctOf(row.changePct);
  const content = [
    createElement('span', {
      key: 'rank',
      className: 'dsh-invest-home-hotrank-rank',
      'data-tier': row.rank <= 3 ? 'top' : undefined,
      'data-first': row.rank === 1 ? 'true' : undefined,
    }, row.rank),
    createElement('span', { key: 'identity', className: 'dsh-invest-home-hotrank-identity' },
      createElement('span', { className: 'dsh-invest-home-hotrank-name-line' },
        createElement('span', { className: 'dsh-invest-home-hotrank-name' }, row.name),
        createElement('span', { className: 'dsh-invest-home-hotrank-ticker' }, row.ticker)),
      row.reason === undefined
        ? null
        : createElement('span', { className: 'dsh-invest-home-hotrank-reason', title: row.reason }, row.reason)),
    createElement('span', { key: 'pct', className: `dsh-invest-home-hotrank-pct is-${pct.tone}` }, pct.text),
  ];
  /*
   * 行本身是可点元素而不是给整卡挂事件:卡片外框靠冒泡识别按钮,点行不会同时
   * 打开卡片详情;没有映射的行退回 div,不假装能点。
   */
  const body = onOpen === undefined
    ? createElement('div', { className: 'dsh-invest-home-hotrank-row' }, ...content)
    : createElement('button', {
      type: 'button',
      className: 'dsh-invest-home-hotrank-row is-link',
      'aria-label': row.name,
      onClick: onOpen,
    }, ...content);
  return createElement('li', null, body);
}

/**
 * 人气榜卡片。
 * @param props - 容器给的卡片环境与数据。
 * @returns 榜单;解析不出行时给空态。
 */
export function HotRankCard(props: HomeCardProps): ReactElement {
  const dict = translator(props.locale);
  if (props.data.status === 'loading') return createElement(CardLoadingState, { locale: props.locale });
  if (props.data.status === 'error') return createElement(CardErrorState, { data: props.data, locale: props.locale });
  const rows = props.data.status === 'ready' ? parseHot(props.data.value) : [];
  if (rows.length === 0) {
    return createElement('p', { className: 'dsh-invest-home-hotrank-state' }, dict('card.empty'));
  }
  const openInstrument = props.openInstrument;
  return createElement('div', null,
    createElement('ol', { className: 'dsh-invest-home-hotrank' },
      rows.map((row) => {
        const target = row.target;
        return createElement(RankRow, {
          key: `${row.rank}-${row.ticker}`,
          row,
          ...(target === undefined || typeof openInstrument !== 'function'
            ? {}
            : { onOpen: () => { openInstrument(target, undefined, row.name); } }),
        });
      })));
}
