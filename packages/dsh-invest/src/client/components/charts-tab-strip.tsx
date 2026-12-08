// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表标签条：菜单触发器 / 一排 tab / 新建。
 *
 * 纯展示 —— 打开哪张、关哪张都由宿主页面决定。这样「关闭不能顺带切换」这种
 * 交互约束可以只靠 `stopPropagation` 实现，而不用把状态机搬进组件。
 *
 * 视觉目标是 `docs/openchart/charts.png` 的标签形状：标签条比画布错开一档，当前
 * tab 用画布那层底色、底边吃掉分隔线，看起来和下面的图连成一张面；头像是 ticker
 * 首字母（**不伪造交易所 logo**），底色由 symbol 稳定哈希到 6 个色位。
 *
 * 行上**只放名字**（重名时名字里已经带序号，见 host/charts 的 `uniqueDisplayNames`）；
 * ticker 与周期收进 tooltip —— 多出来的那一截在窄栏里最先被挤掉，而图表的顶栏本来
 * 就写着当前标的与周期。
 *
 * @module dsh-invest/client/components/charts-tab-strip
 */

import { ChevronDown, ChevronUp, PanelsTopLeft, Plus, X } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type ReactElement } from 'react';
import type { ChartSummary } from '../../shared/charts.ts';
import type { Translate } from '../i18n.ts';
import { avatarInitialOf, avatarToneOf, markGlyphSize, markOfChart, tickerOfChart } from './chart-avatar.ts';
import { ChartTip } from './chart-tip.tsx';

/** 入参。 */
export interface ChartsTabStripProps {
  readonly t: Translate;
  /** 只含「打开着的」图，顺序即 tab 顺序。 */
  readonly charts: readonly ChartSummary[];
  readonly active: string | null;
  readonly menuOpen: boolean;
  readonly onSelect: (slug: string) => void;
  readonly onClose: (slug: string) => void;
  readonly onCreate: () => void;
  readonly onOpenMenu: () => void;
  /** 右键菜单开着时收起所有 tab 气泡，别让它盖在菜单上。 */
  readonly tipHidden?: boolean;
  /**
   * 右键 / ContextMenu 键在某个 tab 上唤起菜单。
   *
   * `keyboard` 只影响菜单的初始焦点与关闭后的焦点去向：鼠标右键不该把焦点从
   * 别处抢走，键盘唤起则必须能把焦点交给菜单、再还回来。
   */
  readonly onContextMenu: (slug: string, point: { readonly x: number; readonly y: number }, keyboard?: boolean) => void;
}

/** 标签条。 */
export function ChartsTabStrip(props: ChartsTabStripProps): ReactElement {
  const { t, charts, active, menuOpen } = props;
  const stripRef = useRef<HTMLDivElement>(null);

  /*
   * 当前 tab 自己滚进可视区：tab 一多，横向滚动条又被隐藏，切到一张藏在右边的图
   * 会让「现在看的是哪张」完全看不出来。
   */
  useEffect(() => {
    const strip = stripRef.current;
    if (strip === null) return;
    const selected = strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    selected?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  /** 键盘：左右/Home/End 在 tab 之间移动（WAI-ARIA 的自动激活）。 */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number): void => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      const chart = charts[index];
      if (chart !== undefined) props.onContextMenu(chart.slug, { x: rect.left, y: rect.bottom }, true);
      return;
    }
    const keys: Record<string, number> = {
      ArrowRight: (index + 1) % charts.length,
      ArrowLeft: (index - 1 + charts.length) % charts.length,
      Home: 0,
      End: charts.length - 1,
    };
    const next = keys[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = charts[next];
    if (target === undefined) return;
    props.onSelect(target.slug);
    stripRef.current
      ?.querySelector<HTMLElement>(`[role="tab"][data-slug="${target.slug}"]`)
      ?.focus();
  };

  return (
    <div
      className="dsh-invest-chart-tabs"
      role="tablist"
      aria-label={t('chartTabs.tabs')}
      ref={stripRef}
    >
      <button
        type="button"
        className="dsh-invest-chart-tabs-menu"
        aria-label={t('chartTabs.menu')}
        aria-expanded={menuOpen}
        data-state={menuOpen ? 'open' : 'closed'}
        onClick={props.onOpenMenu}
      >
        <PanelsTopLeft size={15} aria-hidden="true" />
        <span className="dsh-invest-chart-tabs-caret" aria-hidden="true">
          {menuOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </span>
      </button>
      <div className={`dsh-invest-chart-tabs-scroll${charts.length > 1 ? ' is-many' : ''}`}>
      {charts.map((chart, index) => {
        const selected = chart.slug === active;
        const ticker = tickerOfChart(chart);
        const meta = ticker === '' || chart.timeframe === ''
          ? undefined
          : `${ticker} · ${chart.timeframe}`;
        const tip = chart.broken === undefined
          ? (meta === undefined ? chart.name : `${chart.name} — ${meta}`)
          : `${chart.name} — ${t('chartTabs.broken')}`;
        const mark = markOfChart(chart);
        return (
          <ChartTip key={chart.slug} label={tip} hidden={props.tipHidden === true}>
          <div
            role="tab"
            tabIndex={selected ? 0 : -1}
            aria-selected={selected}
            data-slug={chart.slug}
            data-active={selected}
            {...(chart.broken === undefined ? {} : { 'data-broken': 'true' })}
            className="dsh-invest-chart-tab"
            onClick={() => props.onSelect(chart.slug)}
            onKeyDown={(event) => onKeyDown(event, index)}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              props.onContextMenu(chart.slug, { x: event.clientX, y: event.clientY });
            }}
            onAuxClick={(event) => {
              // 中键关闭（与浏览器标签页一致）：只关标签，不动文件。
              if (event.button !== 1) return;
              event.preventDefault();
              event.stopPropagation();
              props.onClose(chart.slug);
            }}
          >
            <span
              className={mark === undefined
                ? 'dsh-invest-chart-tab-avatar'
                : `dsh-invest-chart-tab-avatar dsh-invest-asset-mark mark-${mark.key}`}
              {...(mark === undefined ? { 'data-tone': avatarToneOf(chart.instrument?.ticker ?? chart.slug) } : {})}
              {...(mark === undefined ? {} : { style: { fontSize: markGlyphSize(20, mark.label) } })}
              aria-hidden="true"
            >
              {mark?.label ?? avatarInitialOf(chart)}
            </span>
            <span className="dsh-invest-chart-tab-label">{chart.name}</span>
            {chart.broken === undefined
              ? null
              : <span className="dsh-invest-chart-tab-dot" aria-hidden="true" />}
            <button
              type="button"
              className="dsh-invest-chart-tab-close"
              aria-label={t('chartTabs.closeTab', { name: chart.name })}
              onClick={(event) => { event.stopPropagation(); props.onClose(chart.slug); }}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
          </ChartTip>
        );
      })}
      </div>
      <button
        type="button"
        className="dsh-invest-chart-tabs-new"
        aria-label={t('chartTabs.newTab')}
        onClick={props.onCreate}
      >
        <Plus size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
