// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页卡片的浏览器半样例：**组件本身不取数**。
 *
 * 数据由首页容器按卡片元数据里的 `dataset` 订阅好，折成 `HomeCardData` 传进来；
 * 外框（标题、点击、状态点、拖拽把手）也归容器，组件只画 body。
 * 另一半是宿主半的元数据（`src/host/home-card.ts`），两边的 id 必须逐字一致。
 *
 * 规则见 https://docs.dsh-invest.com/page-tabs 。五种 `data.status` 都要画：
 * `static` / `loading` / `ready` / `empty` / `error`。
 */
import { createElement, type ReactElement } from 'react';
import type { HomeCardDetailProps, HomeCardProps } from 'dsh-invest-home/client/service';

interface Row {
  readonly ticker: string;
  readonly name: string;
  readonly changePct: number;
}

/** 与首页 tab 共用同一份载荷形状；真实包把它放到 `src/shared/`。 */
function rowsOf(value: unknown): Row[] {
  if (typeof value !== 'object' || value === null) return [];
  const rows = (value as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((raw) => {
    if (typeof raw !== 'object' || raw === null) return [];
    const row = raw as Record<string, unknown>;
    const ticker = row['ticker'];
    const name = row['name'];
    const changePct = row['changePct'];
    if (typeof ticker !== 'string' || typeof name !== 'string' || typeof changePct !== 'number') return [];
    return [{ ticker, name, changePct }];
  });
}

/** 一张卡片的 body。 */
export function HotStocksCard({ data, openInstrument }: HomeCardProps): ReactElement {
  if (data.status === 'static') return createElement('p', null, '这张卡没有数据源');
  if (data.status === 'loading') return createElement('p', null, '加载中…');
  if (data.status === 'empty') return createElement('p', null, '今天还没有数据');
  if (data.status === 'error') {
    return createElement('div', null,
      createElement('p', null, data.message),
      createElement('button', { type: 'button', onClick: data.retry }, '重试'),
    );
  }

  const rows = rowsOf(data.value);
  if (rows.length === 0) return createElement('p', null, '今天还没有数据');

  return createElement('div', null,
    // stale / cached 要说出来：不许把旧的说成新的。
    data.stale === true ? createElement('p', null, '数据可能已过期') : null,
    createElement('ul', null, ...rows.slice(0, 5).map((row) => createElement('li', { key: row.ticker },
      createElement('button', {
        type: 'button',
        // 整卡点击由外框管；这一行直接打开标的详情。
        onClick: () => openInstrument(`__slug__:${row.ticker}`),
        title: row.name,
      }, `${row.name} ${row.changePct.toFixed(2)}%`),
    ))),
  );
}

/** 卡片详情（点标题后压进核心页面栈的那一页）。 */
export function HotStocksDetail({ card, data, locale, close, openInstrument }: HomeCardDetailProps): ReactElement {
  const rows = data.status === 'ready' ? rowsOf(data.value) : [];
  const title = (locale ?? '').toLowerCase().startsWith('en') ? card.name.en : card.name.zh;
  return createElement('section', null,
    createElement('header', null,
      createElement('h2', null, title),
      createElement('button', { type: 'button', onClick: close }, '返回'),
    ),
    rows.length === 0
      ? createElement('p', null, '今天还没有数据')
      : createElement('ul', null, ...rows.map((row) => createElement('li', { key: row.ticker },
        createElement('button', {
          type: 'button',
          onClick: () => openInstrument(`__slug__:${row.ticker}`),
        }, row.name),
      ))),
  );
}
