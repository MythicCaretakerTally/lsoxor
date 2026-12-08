// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「我的 → 价格预警」列表/状态页。
 *
 * 运行时状态只在宿主内存；宿主把变化推到 mux，`PriceAlertStore` 合并进目录。行点击进详情，新建走编辑器。
 *
 * @module dsh-invest-schedule/client/components/price-alert-page
 */

import { useMemo, useState, useSyncExternalStore, type ReactElement } from 'react';
import { PageHeader } from 'dsh-invest/client';
import { Plus } from 'lucide-react';
import type { PageRenderProps } from 'dsh-invest/client/service';
import { priceTargetsOf, type PriceAlertFilter, type PriceAlertStatusView, type PriceAlertView } from '../../shared/price-alert.ts';
import { boundTranslate, localeIdOf, type LocaleSource, type Translate } from '../i18n.ts';
import { formatDateTime, formatRelative } from '../format.ts';
import type { PriceAlertStore } from '../price-alert-store.ts';
import type { SessionCatalog } from '../session-catalog.ts';

/** 页面注入。 */
export interface PriceAlertPageInjected {
  readonly store: PriceAlertStore;
  readonly localeSource: LocaleSource;
  readonly sessionCatalog: SessionCatalog;
  onOpen(alert: PriceAlertView): void;
  onNew(): void;
}

/** 页面 props。 */
export type PriceAlertPageProps = PageRenderProps<unknown> & PriceAlertPageInjected;

/** 展示状态。 */
type RowStatus = 'active' | 'paused' | 'error' | 'disabled';

function rowStatusOf(view: PriceAlertView): RowStatus {
  if (!view.record.enabled) return 'paused';
  if (view.status.state === 'error') return 'error';
  if (view.status.state === 'disabled') return 'disabled';
  return 'active';
}

function statusTone(status: RowStatus): 'ok' | 'warn' | 'bad' | 'muted' {
  if (status === 'active') return 'ok';
  if (status === 'paused') return 'warn';
  if (status === 'disabled') return 'muted';
  return 'bad';
}

function statusLabel(status: RowStatus, t: Translate): string {
  return t(`priceAlert.status.${status}`);
}

function ruleText(view: PriceAlertView, t: Translate): string {
  const rule = view.record.rule;
  return `${rule.venue}:${rule.ticker} · ${t(`priceAlert.direction.${rule.direction}`)} ${String(rule.level)} · ${rule.timeframe}`;
}

function lastBarText(view: PriceAlertView, now: number, t: Translate): string {
  const status: PriceAlertStatusView = view.status;
  if (status.lastBarAt === undefined) return t('priceAlert.never');
  const close = status.lastClose === undefined ? '—' : String(status.lastClose);
  return `${close} · ${formatRelative(status.lastBarAt, now, t)}`;
}

function lastEventText(view: PriceAlertView, locale: string | undefined, t: Translate): string {
  if (view.lastEvent === undefined) return t('priceAlert.never');
  return `${String(view.lastEvent.price)} · ${formatDateTime(view.lastEvent.barAt, locale)}`;
}

/**
 * 列表页。
 */
export function PriceAlertPage(props: PriceAlertPageProps): ReactElement {
  const localeFace = useSyncExternalStore(props.localeSource.subscribe, props.localeSource.getSnapshot);
  const t = boundTranslate(localeFace);
  const locale = localeIdOf(localeFace);
  const snapshot = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot, props.store.getSnapshot);
  const [filter, setFilter] = useState<PriceAlertFilter>('all');
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return snapshot.alerts.filter((view) => {
      const status = rowStatusOf(view);
      if (filter === 'active' && status !== 'active') return false;
      if (filter === 'paused' && status !== 'paused') return false;
      if (filter === 'error' && status !== 'error' && status !== 'disabled') return false;
      if (needle !== '') {
        const hay = `${view.record.title}\n${view.record.rule.venue}:${view.record.rule.ticker}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [snapshot.alerts, filter, search]);

  const counts = useMemo(() => {
    let active = 0;
    let paused = 0;
    let error = 0;
    for (const view of snapshot.alerts) {
      const status = rowStatusOf(view);
      if (status === 'active') active += 1;
      else if (status === 'paused') paused += 1;
      else error += 1;
    }
    return { active, paused, error, all: snapshot.alerts.length };
  }, [snapshot.alerts]);

  const now = Date.now();
  const firstRun = snapshot.status === 'ready' && snapshot.alerts.length === 0 && search.trim() === ''
    && (filter === 'all' || filter === 'active');
  const showMiss = snapshot.status === 'ready' && snapshot.alerts.length > 0 && visible.length === 0;

  return (
    <div className="dsh-invest-schedule-root" data-testid="price-alert-page">
      <PageHeader
        title={t('priceAlert.title')}
        back={props.back}
        t={props.t}
        actions={(
          <button
            type="button"
            className="dsh-invest-schedule-header-action"
            data-testid="price-alert-new"
            onClick={() => { props.onNew(); }}
          >
            <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
            {t('priceAlert.new')}
          </button>
        )}
      />
      <div className="dsh-invest-schedule-body">
        {snapshot.status === 'error' && (
          <p className="dsh-invest-schedule-notice" data-tone="bad" role="status">
            {t('priceAlert.error.load', { message: snapshot.error ?? '' })}
            <button type="button" className="dsh-invest-schedule-link" onClick={() => { void props.store.refresh(); }}>
              {t('priceAlert.action.retry')}
            </button>
          </p>
        )}

        <div className="dsh-invest-schedule-board">
          <div className="dsh-invest-schedule-toolbar">
            <div className="dsh-invest-schedule-filters" role="group" aria-label={t('priceAlert.title')}>
              {(['all', 'active', 'paused', 'error'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className="dsh-invest-schedule-filter"
                  aria-pressed={filter === value}
                  onClick={() => { setFilter(value); }}
                >
                  {t(`priceAlert.filter.${value}`)}
                  <span className="dsh-invest-schedule-filter-count">{counts[value]}</span>
                </button>
              ))}
            </div>
            <input
              className="dsh-invest-schedule-search"
              type="search"
              value={search}
              aria-label={t('priceAlert.search')}
              placeholder={t('priceAlert.search')}
              onChange={(event) => { setSearch(event.target.value); }}
            />
          </div>

          {snapshot.status === 'loading' && snapshot.alerts.length === 0 && (
            <p className="dsh-invest-schedule-muted">{t('priceAlert.loading')}</p>
          )}
          {firstRun && (
            <div className="dsh-invest-schedule-empty" data-testid="price-alert-empty">
              <p>{t('priceAlert.empty.title')}</p>
              <p className="dsh-invest-schedule-muted">{t('priceAlert.empty.body')}</p>
            </div>
          )}
          {showMiss && (
            <p className="dsh-invest-schedule-muted" data-testid="price-alert-miss">{t('priceAlert.miss')}</p>
          )}

          {visible.length > 0 && (
            <div className="dsh-invest-schedule-list" role="list">
              {visible.map((view) => {
                const status = rowStatusOf(view);
                return (
                  <div
                    key={view.record.id}
                    className="dsh-invest-schedule-row dsh-invest-schedule-price-row"
                    role="listitem"
                    tabIndex={0}
                    data-testid="price-alert-row"
                    data-status={status}
                    onClick={() => { props.onOpen(view); }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        props.onOpen(view);
                      }
                    }}
                  >
                    <div className="dsh-invest-schedule-row-main">
                      <div className="dsh-invest-schedule-row-title">
                        <span className="dsh-invest-schedule-price-name">{view.record.title}</span>
                        <span className="dsh-invest-schedule-badge" data-tone={statusTone(status)}>
                          {statusLabel(status, t)}
                        </span>
                      </div>
                      <div className="dsh-invest-schedule-row-meta">
                        <span>{ruleText(view, t)}</span>
                        <span>{priceTargetsOf(view.record).length === 0
                          ? t('priceAlert.row.targets.none')
                          : t('priceAlert.row.targets', { count: priceTargetsOf(view.record).length })}</span>
                      </div>
                    </div>
                    <div className="dsh-invest-schedule-row-tail">
                      <span className="dsh-invest-schedule-price-when">{lastBarText(view, now, t)}</span>
                      <span className="dsh-invest-schedule-row-last">
                        {t('priceAlert.row.lastEvent', { value: lastEventText(view, locale, t) })}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
