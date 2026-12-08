/**
 * Executor Session 页的账户市值曲线卡。
 *
 * 数据由 host 采样(`GET /executor-sessions/:id/equity`),组件只负责「把这个序列交给 Vela」。
 * 不拿成交重算权益:入金/出金、资金费率与手续费都会让成交重放和真实权益对不上。
 *
 * 曲线实例**不随每次轮询重建**:点变了走 `setMarket({ data })`,用户拖过的缩放
 * 与十字光标留在原处;只有从「不够两个点」变成「够画线」时才新建。
 *
 * @module dsh-invest/client/components/session-equity-chart
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ChevronDown, Maximize2 } from 'lucide-react';
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import type { EquityPoint, ExecutorSessionStatus } from '../../shared/trading/index.ts';
import type { Translate } from '../i18n.ts';
import type { EquityChartHandle, EquityGuide } from '../chart/equity-chart.ts';
import { readDocumentTheme } from '../chart/theme.ts';
import { formatMoney, formatPct, formatSignedMoney, pnlTone } from '../trading-format.ts';

/** 账户下拉的一行。 */
export interface EquityAccountOption {
  readonly accountId: string;
  readonly label: string;
  /** 会话出生时的起始资金；有它就在图上画「初始资金」并用它算收益率。 */
  readonly initialCash?: number;
  /** 这个账户已付的手续费；回本线 = 起始资金 + 手续费。 */
  readonly fees?: number;
}

/** 卡片入参。 */
export interface ExecutorSessionEquityChartProps {
  readonly t: Translate;
  readonly points: readonly EquityPoint[];
  /** 会话里的账户；多于一个时才画账户下拉。 */
  readonly accounts?: readonly EquityAccountOption[];
  /** 选中的账户；省略 = 全部。 */
  readonly account?: string;
  onAccountChange?(accountId: string): void;
  readonly loading?: boolean;
  /** 正在从历史文件回填更早的点;只影响标题行的状态,不挡已画出的曲线。 */
  readonly backfilling?: boolean;
  /** 更早的历史还没取完;图表拖到最左缘时求下一页。 */
  readonly hasOlder?: boolean;
  readonly onLoadOlder?: () => void;
  readonly error?: string;
  /** 读取失败时的重试入口;缺省不画按钮。 */
  readonly onRetry?: () => void;
  /**
   * 初始资金:图上画一条横线,回答「现在相对起点赚了还是亏了」。
   * 缺失时整条参考线不画,不拿 0 或 10_000 冒充。
   */
  readonly startingEquity?: number;
  /** 已付手续费;回本线 = 初始资金 + 手续费。缺省只画初始资金线。 */
  readonly fees?: number;
  /** 执行会话状态；用来区分「实时 / 待更新 / 已停止」。 */
  readonly status?: ExecutorSessionStatus;
}

/** 时间范围。 */
type EquityRange = 'all' | '1d' | '1w' | '1m';

const RANGES: readonly { readonly id: EquityRange; readonly label: string; readonly ms?: number }[] = [
  { id: '1d', label: 'trading.session.equity.range.1d', ms: 86_400_000 },
  { id: '1w', label: 'trading.session.equity.range.1w', ms: 7 * 86_400_000 },
  { id: '1m', label: 'trading.session.equity.range.1m', ms: 30 * 86_400_000 },
  { id: 'all', label: 'trading.session.equity.range.all' },
];

/** 对账/成交之后超过这么久没有新点，就不再标「实时」。 */
const STALE_AFTER_MS = 15 * 60_000;

function rangeOf(points: readonly EquityPoint[], range: EquityRange): readonly EquityPoint[] {
  if (range === 'all' || points.length === 0) return points;
  const latest = points[points.length - 1]!.at;
  const span = RANGES.find((entry) => entry.id === range)?.ms ?? 0;
  return points.filter((point) => point.at >= latest - span);
}

function timeText(at: number, t: Translate): string {
  try {
    return new Date(at).toLocaleTimeString(t.locale === 'zh' ? 'zh-CN' : 'en-US', {
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    });
  } catch {
    return new Date(at).toISOString().slice(11, 19);
  }
}

function sumOf(values: readonly (number | undefined)[]): number | undefined {
  if (values.length === 0 || values.some((value) => value === undefined)) return undefined;
  return values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

/**
 * 账户市值。
 * @param props - 见 {@link ExecutorSessionEquityChartProps}。
 * @returns 一张卡片;数据不足/不可用时画可断言的说明。
 */
export function ExecutorSessionEquityChart({ t, points, accounts, account, onAccountChange, loading, backfilling, hasOlder, onLoadOlder, error, onRetry, startingEquity, fees, status }: ExecutorSessionEquityChartProps): ReactElement {
  const canvas = useRef<HTMLDivElement | null>(null);
  const chart = useRef<EquityChartHandle | undefined>(undefined);
  const [mountError, setMountError] = useState<string | undefined>(undefined);
  const [range, setRange] = useState<EquityRange>('all');
  const [accountOpen, setAccountOpen] = useState(false);
  /** 「实时 / 待更新」要有自己的节拍：没有新事件时订阅不会推帧，卡片就不重渲染。 */
  const [nowTick, setNowTick] = useState(() => Date.now());
  const guidesRef = useRef<readonly EquityGuide[]>([]);
  /** Vela 的界面语言:曲线不重建,只把新标签推给 setLocale。 */
  const locale = t.locale ?? 'en';
  const localeRef = useRef(locale);
  localeRef.current = locale;
  /* 拖到最左缘的回调在图表挂载时就要有；用 ref 保持最新，不重建实例。 */
  const loadOlderRef = useRef(onLoadOlder);
  loadOlderRef.current = onLoadOlder;
  const hasOlderRef = useRef(hasOlder);
  hasOlderRef.current = hasOlder;

  const visiblePoints = useMemo(() => rangeOf(points, range), [points, range]);
  const pointsRef = useRef(visiblePoints);
  pointsRef.current = visiblePoints;
  const latest = points[points.length - 1];
  const first = visiblePoints[0];
  const delta = first === undefined || latest === undefined ? undefined : latest.equity - first.equity;
  const deltaPct = first === undefined || first.equity === 0 || delta === undefined ? undefined : (delta / first.equity) * 100;
  const drawable = visiblePoints.length >= 2;

  /* 选定账户的出生事实；全部账户时取合计，缺任何一个就不猜。 */
  const selectedAccounts = useMemo(
    () => account === undefined || account === '' ? accounts ?? [] : (accounts ?? []).filter((entry) => entry.accountId === account),
    [accounts, account],
  );
  const accountInitialCash = sumOf(selectedAccounts.map((entry) => entry.initialCash));
  const accountFees = sumOf(selectedAccounts.map((entry) => entry.fees ?? 0));
  const baseEquity = accountInitialCash ?? startingEquity;
  const paidFees = accountFees ?? fees;
  /** 没有出生资金时用「区间起点」当基线：这是可读的事实，不拿 0 冒充。 */
  const baseline = baseEquity ?? first?.equity;

  const guides: EquityGuide[] = (() => {
    if (baseline === undefined || !Number.isFinite(baseline)) return [];
    const items: EquityGuide[] = [{
      price: baseline,
      label: baseEquity === undefined
        ? t('trading.session.equity.rangeStart', { value: formatMoney(baseline) })
        : t('trading.session.equity.startingLine', { value: formatMoney(baseline) }),
      color: '#8b949e',
    }];
    if (paidFees !== undefined && Number.isFinite(paidFees) && paidFees > 0) {
      items.push({
        price: baseline + paidFees,
        label: t('trading.session.equity.breakEven', { value: formatMoney(baseline + paidFees) }),
        color: '#2da44e',
      });
    }
    return items;
  })();
  const guideKey = guides.map((guide) => `${guide.price}:${guide.label}`).join('|');
  guidesRef.current = guides;
  const guideKeyRef = useRef(guideKey);
  guideKeyRef.current = guideKey;

  /*
   * 只有这一种组合会真的画 canvas。错误/不可用/首次加载时 canvas 不在树里,
   * 挂载 effect 必须跟着它一起拆,否则 chart 实例会挂在一个已经卸载的 div 上,
   * 错误恢复后也不会重新挂。
   */
  const visible = drawable && error === undefined && !(loading === true && points.length === 0);

  /* 够画线时挂一次;从不够变够才新建,轮询不会拆掉用户的缩放。 */
  useEffect(() => {
    if (!visible) {
      chart.current?.destroy();
      chart.current = undefined;
      return undefined;
    }
    const element = canvas.current;
    if (element === null) return undefined;
    const initialGuideKey = guideKey;
    let disposed = false;
    setMountError(undefined);
    void import('../chart/equity-chart.ts').then(async (module) => {
      if (disposed) return;
      try {
        const handle = await module.mountEquityChart(element, {
          points: visiblePoints,
          guides,
          locale: localeRef.current,
          onReachStart: () => { if (hasOlderRef.current === true) loadOlderRef.current?.(); },
        });
        if (disposed) { handle.destroy(); return; }
        chart.current = handle;
        // import 期间可能已经切过语言;后赋值的 locale 要补推一次。
        handle.setLocale?.(localeRef.current);
        // import 是异步的:等待期间 props 可能已经变了,只有变了才补一次。
        if (pointsRef.current !== visiblePoints) void handle.setPoints(pointsRef.current);
        if (guideKeyRef.current !== initialGuideKey) handle.setGuides(guidesRef.current);
      } catch (caught) {
        if (!disposed) setMountError(caught instanceof Error ? caught.message : String(caught));
      }
    });
    return () => {
      disposed = true;
      chart.current?.destroy();
      chart.current = undefined;
    };
    // points 只在第一次挂载时用;后续变化走下面的 setPoints。
  }, [visible]);

  /* 语言切换:Vela 的十字光标读数/时间轴跟着换,曲线本身不动。 */
  useEffect(() => {
    chart.current?.setLocale?.(locale);
  }, [locale]);

  /* 宿主深浅色切换:Vela 的底色/文字色是构造参数,要显式推一次。 */
  useEffect(() => {
    const target = document.body;
    const sync = (): void => { chart.current?.setTheme?.(readDocumentTheme()); };
    const observer = new MutationObserver(sync);
    const options: MutationObserverInit = { attributes: true, attributeFilter: ['data-ds-dark-theme', 'data-theme', 'class'] };
    observer.observe(target, options);
    observer.observe(document.documentElement, options);
    return () => { observer.disconnect(); };
  }, []);

  /*
   * 新采样点或时间范围变化:原地换数据,不重建实例。
   * 切范围后把视口交回「全部」——用户刚换了窗口,不该停在上一段缩放里。
   */
  const appliedRange = useRef(range);
  useEffect(() => {
    if (chart.current === undefined) return;
    const changed = appliedRange.current !== range;
    appliedRange.current = range;
    void chart.current.setPoints(visiblePoints).then(() => {
      if (changed) chart.current?.fitToAll();
    }).catch((caught: unknown) => {
      setMountError(caught instanceof Error ? caught.message : String(caught));
    });
  }, [visiblePoints, range]);

  /*
   * 参考线随初始资金/手续费变化。依赖用两端拼出来的字符串,而不是每次渲染都
   * 新建的 `guides` 数组 —— 那会让每一次轮询都重画两条线。
   */
  useEffect(() => {
    chart.current?.setGuides(guides);
  }, [guideKey]);

  /** 一键把视口拉回当前区间的全部采样点;渲染器不支持时只留下一条可读的错误,不抛到页面上。 */
  const fitToAll = (): void => {
    try {
      chart.current?.fitToAll();
    } catch (caught) {
      setMountError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  useEffect(() => {
    if (status !== 'running') return undefined;
    const timer = setInterval(() => { setNowTick(Date.now()); }, 60_000);
    return () => { clearInterval(timer); };
  }, [status]);
  const stale = status === 'running' && latest !== undefined && nowTick - latest.at > STALE_AFTER_MS;
  const liveState = status === undefined
    ? undefined
    : status === 'failed' ? 'failed'
      : status === 'created' ? 'created'
        : status === 'stopped' ? 'stopped'
          : stale ? 'stale' : 'live';
  const statusKey = liveState === undefined ? undefined : `trading.session.equity.status.${liveState}`;

  const high = visiblePoints.length === 0 ? undefined : Math.max(...visiblePoints.map((point) => point.equity));
  const low = visiblePoints.length === 0 ? undefined : Math.min(...visiblePoints.map((point) => point.equity));
  const accountLabel = account === undefined || account === ''
    ? t('trading.session.equity.allAccounts')
    : (accounts ?? []).find((entry) => entry.accountId === account)?.label ?? account;

  return (
    <section className="dsh-invest-session-card dsh-invest-session-equity" data-testid="session-equity">
      <header className="dsh-invest-session-equity-head">
        <div className="dsh-invest-session-equity-heading">
          <h3>{t('trading.session.equity.title')}</h3>
          {statusKey === undefined ? null : (
            <span className="dsh-invest-session-equity-status" data-state={liveState} data-testid="session-equity-status">
              <i aria-hidden="true" />
              {t(statusKey)}
            </span>
          )}
          {backfilling === true ? (
            <span className="dsh-invest-session-equity-backfill" role="status">{t('trading.session.equity.backfilling')}</span>
          ) : null}
        </div>
        <div className="dsh-invest-session-equity-tools">
          {accounts === undefined || accounts.length <= 1 ? null : (
            <Menu
              open={accountOpen}
              portal
              align="end"
              selection="fill"
              selectedId={account === undefined || account === '' ? 'all' : account}
              items={[
                { id: 'all', label: t('trading.session.equity.allAccounts') },
                ...accounts.map((entry) => ({ id: entry.accountId, label: entry.label })),
              ]}
              onSelect={(id) => {
                setAccountOpen(false);
                onAccountChange?.(id === 'all' ? '' : id);
              }}
              onClose={() => { setAccountOpen(false); }}
              anchor={(
                <button
                  type="button"
                  className="dsh-invest-session-equity-account"
                  data-testid="session-equity-account"
                  aria-haspopup="menu"
                  aria-expanded={accountOpen}
                  onClick={() => { setAccountOpen((value) => !value); }}
                >
                  <span>{accountLabel}</span>
                  <ChevronDown size={12} aria-hidden="true" />
                </button>
              )}
            />
          )}
          <div className="dsh-invest-session-equity-range" role="group" aria-label={t('trading.session.equity.range.label')}>
            {RANGES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                data-active={range === entry.id ? 'true' : undefined}
                data-testid={`session-equity-range-${entry.id}`}
                aria-pressed={range === entry.id}
                onClick={() => { setRange(entry.id); }}
              >
                {t(entry.label)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="dsh-invest-session-equity-fit"
            data-testid="session-equity-fit"
            title={t('trading.session.equity.fit')}
            aria-label={t('trading.session.equity.fit')}
            onClick={fitToAll}
          >
            <Maximize2 size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="dsh-invest-session-equity-hero" data-testid="session-equity-hero">
        <strong className="dsh-invest-session-equity-latest">{formatMoney(latest?.equity)}</strong>
        {delta === undefined ? null : (
          <span className="dsh-invest-session-equity-delta" data-tone={pnlTone(delta)}>
            {formatSignedMoney(delta)}
            <small>{formatPct(deltaPct)}</small>
          </span>
        )}
        {latest === undefined ? null : (
          <span className="dsh-invest-session-equity-updated">{t('trading.session.equity.updatedAt', { time: timeText(latest.at, t) })}</span>
        )}
      </div>

      {error !== undefined ? (
        <div className="dsh-invest-session-files-error">
          <p className="dsh-invest-trade-muted" role="alert">{t('trading.session.equity.error', { message: error })}</p>
          {onRetry === undefined ? null : <button type="button" data-testid="session-equity-retry" onClick={onRetry}>{t('trading.files.retry')}</button>}
        </div>
      ) : loading === true && points.length === 0 ? (
        <p className="dsh-invest-trade-muted" role="status">{t('trading.session.equity.loading')}</p>
      ) : !drawable ? (
        <div className="dsh-invest-session-equity-notice">
          <span>{range === 'all' || points.length < 2 ? t('trading.session.equity.empty') : t('trading.session.equity.emptyRange')}</span>
          {range === 'all' || points.length < 2 ? null : (
            <button type="button" onClick={() => { setRange('all'); }}>{t('trading.session.equity.range.all')}</button>
          )}
        </div>
      ) : (
        <>
          {mountError === undefined ? null : (
            <p className="dsh-invest-trade-muted" role="alert">{t('trading.session.equity.mountError', { message: mountError })}</p>
          )}
          <div className="dsh-invest-session-equity-plot">
            <div ref={canvas} className="dsh-invest-session-equity-canvas" data-testid="session-equity-canvas" />
          </div>
        </>
      )}

      {baseEquity === undefined || guides.length === 0 ? null : (
        <div className="dsh-invest-session-equity-legend" data-testid="session-equity-guides">
          {guides.map((guide) => (
            <span key={guide.label}>
              <i style={{ background: guide.color }} aria-hidden="true" />
              {guide.label}
            </span>
          ))}
        </div>
      )}

      {latest === undefined ? null : (
        <div className="dsh-invest-session-equity-stats" data-testid="session-equity-stats">
          <div className="dsh-invest-session-equity-stat">
            <span>{baseEquity === undefined ? t('trading.session.equity.rangeStartLabel') : t('trading.session.equity.startingLineLabel')}</span>
            <b>{formatMoney(baseline)}</b>
          </div>
          <div className="dsh-invest-session-equity-stat">
            <span>{t('trading.session.equity.cash')}</span>
            <b>{formatMoney(latest.cash)}</b>
          </div>
          <div className="dsh-invest-session-equity-stat">
            <span>{t('trading.session.equity.positions')}</span>
            <b>{formatMoney(latest.positionsValue)}</b>
          </div>
          <div className="dsh-invest-session-equity-stat">
            <span>{t('trading.session.equity.rangeExtremes')}</span>
            <b>{formatMoney(high)} / {formatMoney(low)}</b>
          </div>
        </div>
      )}
    </section>
  );
}
