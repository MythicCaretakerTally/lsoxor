// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 导航条上「图表」按钮的悬停浮层：把**打开着的**图列出来，点一行就切过去。
 *
 * 列表与图表页顶部标签条共用 {@link openedCharts}：磁盘上的图不等于 tab，
 * 悬停列表的个数必须与标签条一致。数据是**打开浮层时**才去取的（异步）；
 * 取不到就给出可重试的说明，不落进永恒的转圈。
 *
 * 选中一行时先把 active 写进图库索引（这样图表页没挂载时选择也不会丢），再广播
 * slug（{@link requestChartActivation}）；真正切换由图表页按自己的「先 flush 再切」
 * 顺序执行。从标签条切与从导航切因此共用同一条 UI 路径。
 *
 * @module dsh-invest/client/components/chart-quick-switch
 */

import { Check, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { openedCharts, type ChartsList } from '../../shared/charts.ts';
import { describeError } from '../../shared/errors.ts';
import type { Translate } from '../i18n.ts';
import { getShell } from '../shell.ts';
import { requestChartActivation } from '../invest/chart-activation.ts';
import { avatarInitialOf, avatarToneOf, markGlyphSize, markOfChart, tickerOfChart } from './chart-avatar.ts';

/** 浮层内容入参（由导航条在每次展开时传入）。 */
export interface ChartQuickSwitchProps {
  readonly t: Translate;
  /** 图表页此刻是不是当前页。 */
  readonly active: boolean;
  /** 关闭浮层。 */
  readonly close: () => void;
  /** 切到图表页（不负责切到某张图）。 */
  readonly navigate: () => void;
}

/** 浮层的数据态。 */
type QuickState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly list: ChartsList }
  | { readonly status: 'error'; readonly message?: string };

/** 切换失败的说明行；没有失败就什么都不画。 */
function noticeText(notice: string | null): ReactElement | null {
  return notice === null
    ? null
    : <div className="dsh-invest-nav-popover-state" data-error="true" role="status">{notice}</div>;
}

/**
 * 图表快捷切换列表。
 * @param props - 见 {@link ChartQuickSwitchProps}。
 * @returns 浮层内容（外框与定位由导航条负责）。
 */
export function ChartQuickSwitch({ t, active, close, navigate }: ChartQuickSwitchProps): ReactElement {
  const [state, setState] = useState<QuickState>({ status: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const mounted = useRef(true);

  const load = useCallback(async (): Promise<void> => {
    const shell = getShell();
    if (shell === undefined) {
      if (mounted.current) setState({ status: 'error' });
      return;
    }
    setState((current) => (current.status === 'ready' ? current : { status: 'loading' }));
    try {
      const list = await shell.charts.list();
      if (mounted.current) setState({ status: 'ready', list });
    } catch (failure) {
      if (mounted.current) setState({ status: 'error', message: describeError(failure) });
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, [load]);

  const choose = async (slug: string): Promise<void> => {
    if (state.status !== 'ready' || busy !== null) return;
    if (slug === state.list.active) {
      close();
      return;
    }
    const shell = getShell();
    if (shell === undefined) {
      setState({ status: 'error' });
      return;
    }
    setBusy(slug);
    setNotice(null);
    try {
      /*
       * 先落索引再广播：列表是异步读的，如果只广播，一个不在场的图表页会把
       * 选择丢掉；先写索引让下一次挂载也能看到用户刚点的那张图。
       */
      await shell.charts.setActive({
        active: slug,
        open: state.list.open.includes(slug) ? state.list.open : [...state.list.open, slug],
      });
      requestChartActivation(slug);
      if (!active) navigate();
      setBusy(null);
      close();
    } catch (failure) {
      if (!mounted.current) return;
      setBusy(null);
      setNotice(describeError(failure));
    }
  };

  const rows = state.status === 'ready' ? openedCharts(state.list) : [];
  const header = (
    <div className="dsh-invest-nav-popover-head">
      <span className="dsh-invest-nav-popover-title">{t('nav.chartQuick')}</span>
      {rows.length > 0 ? (
        <span className="dsh-invest-nav-popover-count" aria-hidden="true">{rows.length}</span>
      ) : null}
      <button
        type="button"
        className="dsh-invest-nav-popover-close"
        aria-label={t('nav.editor.close')}
        onClick={close}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );

  if (state.status === 'loading') {
    return (
      <>
        {header}
        {noticeText(notice)}
        <div className="dsh-invest-nav-popover-state" role="status">{t('chartTabs.loading')}</div>
      </>
    );
  }

  if (state.status === 'error') {
    return (
      <>
        {header}
        {noticeText(notice)}
        <div className="dsh-invest-nav-popover-state" data-error="true" role="status">
          <span>{t('chartTabs.listFailed')}</span>
          {state.message === undefined ? null : (
            <span className="dsh-invest-nav-popover-detail">{state.message}</span>
          )}
          <button type="button" className="dsh-invest-nav-popover-retry" onClick={() => { void load(); }}>
            {t('chartTabs.retry')}
          </button>
        </div>
      </>
    );
  }

  const { list } = state;
  if (rows.length === 0) {
    return (
      <>
        {header}
        {noticeText(notice)}
        <div className="dsh-invest-nav-popover-state" role="status">
          {list.charts.length === 0 ? t('chartTabs.empty') : t('nav.chartQuickNoOpen')}
        </div>
      </>
    );
  }

  return (
    <Fragment>
      {header}
      {noticeText(notice)}
      <div className="dsh-invest-nav-popover-list">
        {rows.map((chart) => {
          const selected = chart.slug === list.active;
          const ticker = tickerOfChart(chart);
          const meta = ticker === '' || chart.timeframe === '' ? '' : `${ticker} · ${chart.timeframe}`;
          const mark = markOfChart(chart);
          return (
            <button
              key={chart.slug}
              type="button"
              className="dsh-invest-nav-popover-item"
              data-slug={chart.slug}
              data-active={selected ? 'true' : 'false'}
              aria-current={selected ? 'true' : undefined}
              disabled={busy !== null}
              title={chart.broken === undefined ? chart.name : `${chart.name} — ${t('chartTabs.broken')}`}
              onClick={() => { void choose(chart.slug); }}
            >
              <span
                className={mark === undefined
                  ? 'dsh-invest-nav-popover-avatar'
                  : `dsh-invest-nav-popover-avatar dsh-invest-asset-mark mark-${mark.key}`}
                {...(mark === undefined ? { 'data-tone': avatarToneOf(chart.instrument?.ticker ?? chart.slug) } : {})}
                {...(mark === undefined ? {} : { style: { fontSize: markGlyphSize(20, mark.label) } })}
                aria-hidden="true"
              >
                {mark?.label ?? avatarInitialOf(chart)}
              </span>
              <span className="dsh-invest-nav-popover-text">
                <span className="dsh-invest-nav-popover-name">{chart.name}</span>
                {meta === '' ? null : <span className="dsh-invest-nav-popover-meta">{meta}</span>}
              </span>
              {chart.broken === undefined ? null : (
                <span className="dsh-invest-nav-popover-broken" aria-hidden="true" />
              )}
              {selected ? <Check className="dsh-invest-nav-popover-check" size={14} aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
    </Fragment>
  );
}
