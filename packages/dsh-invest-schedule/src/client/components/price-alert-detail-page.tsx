// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警详情/状态页：规则、运行时状态、最近命中与操作。
 *
 * 运行时状态只在宿主内存；目录快照由 mux 推送更新，命中历史在事件变化时重取。
 *
 * @module dsh-invest-schedule/client/components/price-alert-detail-page
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { PageHeader } from 'dsh-invest/client';
import { Pencil, Trash2 } from 'lucide-react';
import type { PageRenderProps } from 'dsh-invest/client/service';
import { priceTargetsOf, type PriceAlertDetail, type PriceAlertRecord, type PriceAlertView } from '../../shared/price-alert.ts';
import type { PriceAlertApi } from '../price-alert-api.ts';
import type { PriceAlertStore } from '../price-alert-store.ts';
import { boundTranslate, localeIdOf, type LocaleSource } from '../i18n.ts';
import { formatDateTime, formatRelative } from '../format.ts';
import type { SessionCatalog } from '../session-catalog.ts';
import { SessionTargets } from './session-targets.tsx';
import { hitDeliveryView } from '../delivery-view.ts';

/** 入口参数。 */
export interface PriceAlertDetailPageParams {
  readonly alertId: string;
}

/** 注入。 */
export interface PriceAlertDetailPageInjected {
  readonly store: PriceAlertStore;
  readonly api: PriceAlertApi;
  readonly localeSource: LocaleSource;
  readonly sessionCatalog: SessionCatalog;
  onEdit(alert: PriceAlertRecord): void;
}

/** props。 */
export type PriceAlertDetailPageProps = PageRenderProps<PriceAlertDetailPageParams> & PriceAlertDetailPageInjected;

function statusOf(view: PriceAlertView): string {
  if (!view.record.enabled) return 'paused';
  return view.status.state;
}

/**
 * 详情页。
 */
export function PriceAlertDetailPage(props: PriceAlertDetailPageProps): ReactElement {
  const { sessionCatalog } = props;
  const localeFace = useSyncExternalStore(props.localeSource.subscribe, props.localeSource.getSnapshot);
  const t = boundTranslate(localeFace);
  const locale = localeIdOf(localeFace);
  const snapshot = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot, props.store.getSnapshot);
  const [detail, setDetail] = useState<PriceAlertDetail | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const loadedEvent = useRef<string | undefined>(undefined);
  const id = props.params.alertId;
  const view = snapshot.alerts.find((one) => one.record.id === id) ?? detail?.view;
  const lastEventId = view?.lastEvent?.id;

  const reload = useCallback((): void => {
    void props.api.view(id).then((result) => {
      if (result.ok) {
        setDetail(result.value);
        loadedEvent.current = result.value.view.lastEvent?.id;
        setError(undefined);
      } else {
        setError(result.message);
      }
    });
  }, [id, props.api]);

  useEffect(() => {
    if (lastEventId !== undefined && lastEventId === loadedEvent.current) return;
    reload();
  }, [lastEventId, reload]);

  const record = view?.record;
  const status = view === undefined ? undefined : statusOf(view);

  const toggle = useCallback((): void => {
    if (record === undefined || busy) return;
    setBusy(true);
    const run = record.enabled
      ? props.api.pause(record.id, record.updatedAt)
      : props.api.resume(record.id, record.updatedAt);
    void run.then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError(result.code === 'schedule_conflict' ? t('priceAlert.notice.conflict') : result.message);
        return;
      }
      void props.store.refresh();
      reload();
    });
  }, [busy, props.api, props.store, record, reload, t]);

  const remove = useCallback((): void => {
    if (record === undefined || busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    void props.api.remove(record.id).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      void props.store.refresh();
      props.back();
    });
  }, [busy, confirmDelete, props.api, props.back, props.store, record]);

  return (
    <div className="dsh-invest-schedule-root dsh-invest-schedule-task" data-testid="price-alert-detail">
      <PageHeader
        title={record?.title ?? t('priceAlert.detail.title')}
        back={props.back}
        t={props.t}
        actions={record === undefined ? undefined : (
          <button
            type="button"
            className="dsh-invest-schedule-header-action"
            data-testid="price-alert-edit"
            onClick={() => { props.onEdit(record); }}
          >
            <Pencil size={14} strokeWidth={2.1} aria-hidden="true" />
            {t('priceAlert.action.edit')}
          </button>
        )}
      />
      <div className="dsh-invest-schedule-body">
        {error !== undefined && (
          <p className="dsh-invest-schedule-notice" data-tone="bad" role="alert">
            {error}
            <button type="button" className="dsh-invest-schedule-link" onClick={() => { setError(undefined); reload(); }}>
              {t('priceAlert.action.retry')}
            </button>
          </p>
        )}
        {detail === undefined || view === undefined || record === undefined || status === undefined ? (
          <p className="dsh-invest-schedule-muted">{t('priceAlert.loading')}</p>
        ) : (
          <div className="dsh-invest-schedule-detail">
            <section className="dsh-invest-schedule-hero">
              <div className="dsh-invest-schedule-hero-main">
                <span className="dsh-invest-schedule-badge" data-tone={status === 'active' ? 'ok' : status === 'paused' ? 'warn' : status === 'disabled' ? 'muted' : 'bad'}>
                  {t(`priceAlert.status.${status}`)}
                </span>
                <span className="dsh-invest-schedule-muted">
                  {record.rule.venue}:{record.rule.ticker}
                </span>
              </div>
              <div className="dsh-invest-schedule-hero-label">
                {t(`priceAlert.direction.${record.rule.direction}`)} {String(record.rule.level)} · {record.rule.timeframe}
              </div>
              <div className="dsh-invest-schedule-hero-label">
                {t('priceAlert.detail.lastBar')}: {view.status.lastClose === undefined ? '—' : String(view.status.lastClose)}
                {' · '}
                {view.status.lastBarAt === undefined ? t('priceAlert.never') : formatRelative(view.status.lastBarAt, Date.now(), t)}
              </div>
              {view.status.lastError !== undefined && (
                <p className="dsh-invest-schedule-notice" data-tone="warn">{view.status.lastError}</p>
              )}
            </section>

            <div className="dsh-invest-schedule-facts">
              <div className="dsh-invest-schedule-field">
                <span className="dsh-invest-schedule-field-label">{t('priceAlert.detail.delivery')}</span>
                <SessionTargets
                  ids={priceTargetsOf(record)}
                  catalog={sessionCatalog}
                  t={t}
                  readOnly
                  compact
                />
              </div>
              <div className="dsh-invest-schedule-field">
                <span className="dsh-invest-schedule-field-label">{t('priceAlert.detail.workspace')}</span>
                <span className="dsh-invest-schedule-field-value">{record.workspace ?? t('priceAlert.detail.global')}</span>
              </div>
              <div className="dsh-invest-schedule-field">
                <span className="dsh-invest-schedule-field-label">{t('priceAlert.detail.lastEvent')}</span>
                <span className="dsh-invest-schedule-field-value">
                  {view.lastEvent === undefined
                    ? t('priceAlert.never')
                    : `${String(view.lastEvent.price)} · ${formatDateTime(view.lastEvent.barAt, locale)}`}
                </span>
              </div>
              <div className="dsh-invest-schedule-field">
                <span className="dsh-invest-schedule-field-label">{t('priceAlert.detail.updated')}</span>
                <span className="dsh-invest-schedule-field-value">{formatDateTime(record.updatedAt, locale)}</span>
              </div>
            </div>

            <div className="dsh-invest-schedule-actions">
              <button type="button" className="dsh-invest-schedule-button" disabled={busy} onClick={toggle} data-testid="price-alert-toggle">
                {record.enabled ? t('priceAlert.action.pause') : t('priceAlert.action.resume')}
              </button>
              <button type="button" className="dsh-invest-schedule-button" disabled={busy} onClick={remove} data-testid="price-alert-delete">
                <Trash2 size={14} strokeWidth={2.1} aria-hidden="true" />
                {confirmDelete ? t('priceAlert.action.confirmDelete') : t('priceAlert.action.delete')}
              </button>
            </div>

            <section className="dsh-invest-schedule-hits">
              <h2 className="dsh-invest-schedule-history">{t('priceAlert.detail.hits')}</h2>
              {detail.hits.length === 0 ? (
                <p className="dsh-invest-schedule-muted">{t('priceAlert.detail.noHits')}</p>
              ) : (
                <div className="dsh-invest-schedule-hit-list">
                  {detail.hits.map((hit) => (
                    <div key={hit.id} className="dsh-invest-schedule-hit" data-testid="price-alert-hit">
                      <div className="dsh-invest-schedule-hit-main">
                        <span className="dsh-invest-schedule-hit-title">
                          {String(hit.price)} · {t(`priceAlert.direction.${hit.direction}`)} {String(hit.level)}
                        </span>
                        <span className="dsh-invest-schedule-hit-meta">
                          {formatDateTime(hit.barAt, locale)} · {hit.timeframe}
                        </span>
                      </div>
                      <div className="dsh-invest-schedule-hit-tail">
                        <span className="dsh-invest-schedule-hit-ref">{hitDeliveryView(hit, t).label}</span>
                        {hitDeliveryView(hit, t).detail !== undefined && (
                          <span className="dsh-invest-schedule-hit-reason">{hitDeliveryView(hit, t).detail}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
