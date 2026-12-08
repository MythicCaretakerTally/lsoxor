// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「交易动态」页签的展示面。
 *
 * 把一次交易会话读成一张仪表盘:顶部是状态条,下面是权益构成与持仓。
 * 所有数字来自 `view` 或宿主补的 `stats`;
 * 读不到的字段画 `—`,绝不用 0 冒充。
 *
 * 组件只订阅语言 hub,不订阅会话数据:数据由 session-ui 在每次轮询时作为 props
 * 传进来,这里不轮询、不请求、不写存储。
 * @module dsh-invest-executor-context/client/components/dynamics-tab
 */
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import { resolveExecutorUi, type ExecutorSessionTabProps } from 'dsh-invest-executor-ui';
import { useMasonrySpan } from 'dsh-invest-ui-primitives';
import { useMemo, useRef, useSyncExternalStore, type ReactElement } from 'react';
import {
  formatClock,
  formatMoney,
  formatNumber,
  formatPct,
  formatSigned,
} from '../format.ts';
import type { LocaleHub, LocaleId } from '../i18n.ts';
import {
  buildDynamics,
  type PositionRow,
  type Tone,
} from '../model.ts';

/** 页签渲染入参;`hub` 由 apply 闭包注入,不是契约的一部分。 */
export interface DynamicsTabProps extends ExecutorSessionTabProps {
  readonly hub: LocaleHub;
  /** 挂进内置「交易详情」时只画动态卡片,不重复页面头/KPI。 */
  readonly embedded?: boolean;
}

function statusTone(status: ExecutorSessionView['status']): Tone {
  switch (status) {
    case 'running': return 'ok';
    case 'failed': return 'bad';
    default: return 'muted';
  }
}

function pnlTone(value: number | null): Tone {
  if (value === null || value === 0) return 'muted';
  return value > 0 ? 'up' : 'down';
}

function Kpi({ label, value, sub, tone }: {
  readonly label: string;
  readonly value: string;
  readonly sub?: string;
  readonly tone?: Tone;
}): ReactElement {
  return (
    <div className="dsh-invest-executor-context-kpi" data-kpi data-tone={tone ?? 'muted'}>
      <span className="dsh-invest-executor-context-kpi-label">{label}</span>
      <strong className="dsh-invest-executor-context-kpi-value">{value}</strong>
      {sub === undefined ? null : <small className="dsh-invest-executor-context-kpi-sub">{sub}</small>}
    </div>
  );
}

function Empty({ title, hint, compact }: { readonly title: string; readonly hint?: string; readonly compact?: boolean }): ReactElement {
  return (
    <div className="dsh-invest-executor-context-empty" data-empty {...(compact === true ? { 'data-compact': true } : {})}>
      <span className="dsh-invest-executor-context-empty-title">{title}</span>
      {hint === undefined ? null : <span className="dsh-invest-executor-context-empty-hint">{hint}</span>}
    </div>
  );
}

/**
 * 动态页的 masonry 卡槽：与动作页共用 8px 自动行与实测行跨度。
 * @param props - 卡片。
 * @returns 网格里的一个卡槽。
 */
function GridSlot({ children }: { readonly children: ReactElement }): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  const rowSpan = useMasonrySpan(ref);
  return (
    <div
      ref={ref}
      className="dsh-invest-executor-context-grid-item"
      style={{ gridRowEnd: `span ${rowSpan}` }}
    >
      {children}
    </div>
  );
}

function PositionLine({ position, t, locale }: { readonly position: PositionRow; readonly t: LocaleHub['t']; readonly locale: LocaleId }): ReactElement {
  const tone = pnlTone(position.pnl);
  return (
    <div className="dsh-invest-executor-context-position" data-position>
      <div className="dsh-invest-executor-context-pos-main">
        <div className="dsh-invest-executor-context-pos-instrument">
          {position.instrument.ticker}
          {position.side === null ? null : (
            <span className="dsh-invest-executor-context-pos-side" data-side={position.side}>
              {t(`executor.dynamics.positions.${position.side}`)}
            </span>
          )}
        </div>
        <div className="dsh-invest-executor-context-pos-numbers">
          {t('executor.dynamics.positions.qty')} {position.qty} · {t('executor.dynamics.positions.avg')} {position.avg}
          {position.value === null ? '' : ` · ${t('executor.dynamics.positions.value')} ${formatNumber(position.value, locale)}`}
        </div>
      </div>
      <span className="dsh-invest-executor-context-pos-pnl" data-tone={tone} title={t('executor.dynamics.positions.pnl')}>
        {position.pnl === null ? '—' : formatSigned(position.pnl, '', locale)}
      </span>
    </div>
  );
}

/**
 * 一条持仓：有 provider 卡片就用它，缺省回退通用行。
 * @param row - 权益投影里的持仓行。
 * @param view - 会话视图（找原始 PositionView / ExecutorView / AccountView）。
 * @param t - 当前语言。
 * @param locale - 数值格式化的语言。
 * @returns 持仓卡。
 */
function PositionEntry({ row, view, t, locale }: {
  readonly row: PositionRow;
  readonly view: ExecutorSessionView;
  readonly t: LocaleHub['t'];
  readonly locale: LocaleId;
}): ReactElement {
  const position = view.positions.find((one) => one.accountId === row.accountId
    && one.instrument.venue === row.instrument.venue
    && one.instrument.market === row.instrument.market
    && one.instrument.ticker === row.instrument.ticker);
  const executor = position === undefined ? undefined : view.executors.find((one) => one.executorId === position.executorId);
  const account = position === undefined ? undefined : view.accounts.find((one) => one.accountId === position.accountId);
  const PositionCard = executor === undefined ? undefined : resolveExecutorUi(executor.pluginId, executor.kind).PositionCard;
  if (PositionCard === undefined || position === undefined || executor === undefined || account === undefined) {
    return <PositionLine position={row} t={t} locale={locale} />;
  }
  return <PositionCard t={t} executor={executor} account={account} position={position} readOnly />;
}

/**
 * 页签本体。
 * @param props - 会话视图、账户筛选、宿主账户汇总与语言 hub。
 * @returns 仪表盘。
 */
export function DynamicsTab(props: DynamicsTabProps): ReactElement {
  const { view, selectedAccountIds, stats, hub } = props;
  // 语言面到达/切换时重画;只用到递增版本号,不把快照对象塞进 React。
  useSyncExternalStore(hub.subscribe, hub.getSnapshot, hub.getSnapshot);
  const t = hub.t;
  const locale = hub.locale();
  const selectedKey = selectedAccountIds.join('\u0000');
  const model = useMemo(
    () => buildDynamics(view, selectedAccountIds, stats),
    // selectedAccountIds 的内容才是依赖;数组引用在轮询里可能稳定,但不必赌。
    [view, stats, selectedKey],
  );
  const tone = statusTone(view.status);
  const clock = view.clock;
  const clockStatus = t(`executor.dynamics.clock.${clock.status}`);
  const schedule = clock.scheduleKind === null ? '' : t(`executor.dynamics.clock.${clock.scheduleKind}`);
  const next = clock.status === 'running' && clock.nextAt !== null
    ? t('executor.dynamics.clock.next', { time: formatClock(clock.nextAt, locale) })
    : t('executor.dynamics.clock.noNext');
  const lastCause = clock.lastCause === null ? undefined : t(`executor.dynamics.clock.last.${clock.lastCause}`);
  const linkTone: Tone = view.link.status === 'broken' ? 'bad' : 'muted';
  const pendingCount = model.totals.openOrders + model.totals.pendingApprovals;
  const composition = model.composition;
  const metricLabel = t(composition.metric === 'positionsValue' ? 'executor.dynamics.kpi.positions' : 'executor.dynamics.kpi.equity');
  return (
    <section
      className={`dsh-invest-executor-context${props.embedded === true ? ' dsh-invest-executor-context-embedded' : ''}`}
      data-executor-dynamics
      data-embedded={props.embedded === true ? true : undefined}
      data-status={view.status}
    >
      {props.embedded === true ? null : (
      <>
      <header className="dsh-invest-executor-context-head">
        <div className="dsh-invest-executor-context-headline">
          <span className="dsh-invest-executor-context-live" data-tone={tone} aria-hidden="true" />
          <h2 className="dsh-invest-executor-context-title">{t('executor.dynamics.tab')}</h2>
          <span className="dsh-invest-executor-context-status" data-tone={tone}>{t(`executor.dynamics.status.${view.status}`)}</span>
        </div>
        <div className="dsh-invest-executor-context-meta">
          <span className="dsh-invest-executor-context-meta-item" data-clock>
            {[clockStatus, schedule, next].filter((part) => part !== '').join(' · ')}
          </span>
          {lastCause === undefined ? null : <span className="dsh-invest-executor-context-meta-item">{lastCause}</span>}
          <span className="dsh-invest-executor-context-meta-item" data-seq>
            {t('executor.dynamics.meta.seq', { seq: view.asOfSeq })}
          </span>
          <span className="dsh-invest-executor-context-meta-item" data-executors>
            <span className="dsh-invest-executor-context-executors" aria-hidden="true">
              {view.executors.map((executor) => (
                <span
                  key={executor.executorId}
                  className="dsh-invest-executor-context-executor"
                  data-health={executor.health}
                  title={`${executor.venue}/${executor.kind} · ${t(`executor.dynamics.health.${executor.health}`)}`}
                />
              ))}
            </span>
            {t('executor.dynamics.account.executors', { count: view.executors.length })}
          </span>
          <span className="dsh-invest-executor-context-meta-item">{t('executor.dynamics.account.list', { count: model.totals.accounts })}</span>
          <span className="dsh-invest-executor-context-meta-item" data-tone={linkTone} data-link={view.link.status}>
            {t(`executor.dynamics.link.${view.link.status}`)}
          </span>
        </div>
      </header>

      <div className="dsh-invest-executor-context-kpis">
        <Kpi
          label={t('executor.dynamics.kpi.equity')}
          value={model.totals.currency === null ? t('executor.dynamics.kpi.mixed') : formatMoney(model.totals.equity, model.totals.currency, locale)}
          sub={t('executor.dynamics.kpi.accounts', { count: model.totals.accounts })}
        />
        <Kpi
          label={t('executor.dynamics.kpi.pnl')}
          value={model.totals.currency === null ? t('executor.dynamics.kpi.mixed') : formatSigned(model.totals.pnl, model.totals.currency, locale)}
          {...(model.totals.dayPnl === null ? {} : { sub: t('executor.dynamics.kpi.day', { value: formatSigned(model.totals.dayPnl, model.totals.currency ?? '', locale) }) })}
          tone={pnlTone(model.totals.pnl)}
        />
        <Kpi
          label={t('executor.dynamics.kpi.positions')}
          value={model.totals.currency === null ? t('executor.dynamics.kpi.mixed') : formatMoney(model.totals.positionsValue, model.totals.currency, locale)}
          sub={t('executor.dynamics.positions.count', { count: model.positions.length })}
        />
        <Kpi
          label={t('executor.dynamics.kpi.pending')}
          value={String(pendingCount)}
          sub={t('executor.dynamics.kpi.pendingHint', { orders: model.totals.openOrders, approvals: model.totals.pendingApprovals })}
          tone={pendingCount > 0 ? 'warn' : 'muted'}
        />
      </div>

      </>
      )}
      {props.embedded === true ? (
        <div className="dsh-invest-executor-context-embedded-summary" data-embedded-summary>
          <div className="dsh-invest-executor-context-embedded-status" data-embedded-status>
            {[clockStatus, schedule, next, lastCause].filter((part): part is string => part !== undefined && part !== '').join(' · ')}
            {' · '}{t('executor.dynamics.meta.seq', { seq: view.asOfSeq })}
            {' · '}{t(`executor.dynamics.link.${view.link.status}`)}
          </div>
          <div className="dsh-invest-executor-context-embedded-pending" data-embedded-pending>
            <b>{pendingCount}</b>{' '}
            {t('executor.dynamics.kpi.pendingHint', { orders: model.totals.openOrders, approvals: model.totals.pendingApprovals })}
          </div>
        </div>
      ) : null}
      <div className="dsh-invest-executor-context-grid">
        <GridSlot>
          <section className="dsh-invest-executor-context-card" aria-label={t('executor.dynamics.composition.title')}>
            <header className="dsh-invest-executor-context-card-head">
              <span className="dsh-invest-executor-context-card-title">{t('executor.dynamics.composition.title')}</span>
              <span className="dsh-invest-executor-context-card-sub">{composition.mixed ? '' : metricLabel}</span>
            </header>
            {composition.mixed ? (
              <div className="dsh-invest-executor-context-mixed" data-composition-mixed>
                <p className="dsh-invest-executor-context-mixed-note">{t('executor.dynamics.composition.mixed')}</p>
                <div className="dsh-invest-executor-context-currency">
                  {model.totals.perCurrency.map((entry) => (
                    <div key={entry.currency} className="dsh-invest-executor-context-currency-row" data-currency={entry.currency}>
                      <span className="dsh-invest-executor-context-currency-code">{entry.currency === '' ? t('executor.dynamics.account.unknown') : entry.currency}</span>
                      <span className="dsh-invest-executor-context-currency-value">
                        {t('executor.dynamics.composition.equity', { value: formatMoney(entry.equity, entry.currency, locale) })}
                      </span>
                      <span className="dsh-invest-executor-context-currency-pnl" data-tone={pnlTone(entry.pnl)}>
                        {entry.pnl === null ? '' : t('executor.dynamics.composition.pnl', { value: formatSigned(entry.pnl, entry.currency, locale) })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : composition.segments.length === 0 ? (
              <Empty title={t('executor.dynamics.kpi.none')} />
            ) : (
              <div className="dsh-invest-executor-context-composition">
                <div className="dsh-invest-executor-context-bar" role="img" aria-label={t('executor.dynamics.composition.title')}>
                  {composition.segments.map((segment, index) => (
                    <span
                      key={segment.accountId}
                      className="dsh-invest-executor-context-seg"
                      data-index={index}
                      data-segment
                      style={{ width: `${Math.max(0, segment.share * 100)}%` }}
                      title={`${segment.label} · ${formatMoney(segment.value, segment.currency, locale)}`}
                    />
                  ))}
                </div>
                <div className="dsh-invest-executor-context-legend">
                  {composition.segments.map((segment, index) => (
                    <div key={segment.accountId} className="dsh-invest-executor-context-legend-row" data-index={index}>
                      <span className="dsh-invest-executor-context-legend-dot" aria-hidden="true" />
                      <span className="dsh-invest-executor-context-legend-label">{segment.label}</span>
                      <span className="dsh-invest-executor-context-legend-value">{formatMoney(segment.value, segment.currency, locale)}</span>
                      <span className="dsh-invest-executor-context-legend-share">{formatPct(segment.share, locale)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </GridSlot>

        <GridSlot>
          <section className="dsh-invest-executor-context-card" aria-label={t('executor.dynamics.positions.title')}>
            <header className="dsh-invest-executor-context-card-head">
              <span className="dsh-invest-executor-context-card-title">{t('executor.dynamics.positions.title')}</span>
              <span className="dsh-invest-executor-context-card-sub">{t('executor.dynamics.positions.count', { count: model.positions.length })}</span>
            </header>
            {model.positions.length === 0 ? (
              <Empty title={t('executor.dynamics.positions.empty')} hint={t('executor.dynamics.positions.emptyHint')} compact />
            ) : (
              <div className="dsh-invest-executor-context-positions">
                {model.positions.map((position) => <PositionEntry key={position.id} row={position} view={view} t={t} locale={locale} />)}
              </div>
            )}
          </section>
        </GridSlot>

      </div>
    </section>
  );
}
