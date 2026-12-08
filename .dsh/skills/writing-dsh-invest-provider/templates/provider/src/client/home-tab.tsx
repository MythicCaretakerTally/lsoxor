// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 首页 tab 的样例：订阅一份 dataset，按「加载 / 有数据 / 空 / 失败」四态渲染。
 *
 * 首页**不传数据端口**，所以 `data` 是入口在 `apply` 里闭包进来的
 * （`ctx.inject(['invest'])` 后取 `invest.data`）。没有 `ctx.market`。
 *
 * 四条纪律（与首页卡片、行情页共用）：只订阅一次；首帧超时要说出来；旧数据不抹掉；
 * `active` 为假立刻退订。取数纪律见技能的 data-in-ui 分册。
 */
import { createElement, useEffect, useState, type ReactElement } from 'react';
import type { InvestHomeTabProps } from 'dsh-invest-home/client/service';
import type { InvestDataApi } from 'dsh-invest/client/service';

/** 首页 tab 的实际 props：入口多塞一个数据面。 */
interface AcmeTabProps extends InvestHomeTabProps {
  readonly data?: InvestDataApi;
}

interface Row {
  readonly ticker: string;
  readonly name: string;
  readonly changePct: number;
}

type State =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly rows: readonly Row[] }
  | { readonly status: 'error'; readonly message: string };

/** 第一帧的等待上限；超时只标失败，订阅继续。 */
const FIRST_FRAME_TIMEOUT_MS = 12_000;

/** 把一帧载荷收窄成行；形状不符按空处理，不把半张表当数据。 */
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

/** 首页 tab。 */
export function AcmeTab({ active, data, locale }: AcmeTabProps): ReactElement {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    // 不可见时一次都不订阅；切回来才订。
    if (!active || data === undefined) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      if (alive) setState({ status: 'error', message: '数据还没到' });
    }, FIRST_FRAME_TIMEOUT_MS);

    const off = data.subscribe(
      '__slug__:hot-list',                       // dataset id，与宿主半注册的一致
      { limit: 20 },
      (event) => {
        clearTimeout(timer);
        if (alive) setState({ status: 'ready', rows: rowsOf(event.data) });
      },
      (error) => {
        clearTimeout(timer);
        if (alive) setState({ status: 'error', message: error.message });
      },
    );

    return () => {
      alive = false;
      clearTimeout(timer);
      off();
    };
  }, [active, data]);

  if (state.status === 'loading') {
    return createElement('p', { className: 'dsh-invest-provider-__slug__-state' }, '加载中…');
  }
  if (state.status === 'error') {
    return createElement('p', { className: 'dsh-invest-provider-__slug__-state' }, state.message);
  }
  if (state.rows.length === 0) {
    return createElement('p', { className: 'dsh-invest-provider-__slug__-state' }, '今天还没有数据');
  }

  return createElement('ul', { className: 'dsh-invest-provider-__slug__list' },
    ...state.rows.map((row) => createElement('li', { key: row.ticker },
      createElement('span', null, row.name),
      createElement('span', null, `${row.changePct.toFixed(2)}%`),
    )));
}
