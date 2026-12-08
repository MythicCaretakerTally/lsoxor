/**
 * 新建/编辑价格预警。
 *
 * 只改「定义」；暂停/恢复在详情页。客户端用 `priceAlertSpecSchema` 先校验一次，
 * 服务端再校验一次；保存成功后重读目录再退栈。
 *
 * @module dsh-invest-schedule/client/components/price-alert-editor-page
 */

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { NAMESPACE as CORE_NAMESPACE, PageHeader, loadSources, openSymbolPicker } from 'dsh-invest/client';
import type { PageRenderProps } from 'dsh-invest/client/service';
import {
  PRICE_ALERT_TIMEFRAMES,
  priceAlertSpecSchema,
  priceTargetsOf,
  type PriceAlertRecord,
  type PriceAlertTimeframe,
} from '../../shared/price-alert.ts';
import type { PriceAlertApi } from '../price-alert-api.ts';
import type { PriceAlertStore } from '../price-alert-store.ts';
import { boundTranslate, localeIdOf, type LocaleSource } from '../i18n.ts';
import type { SessionCatalog } from '../session-catalog.ts';
import { SessionTargets } from './session-targets.tsx';

/** 入口参数。 */
export interface PriceAlertEditorPageParams {
  readonly alertId?: string;
}

/** 注入。 */
export interface PriceAlertEditorPageInjected {
  readonly store: PriceAlertStore;
  readonly api: PriceAlertApi;
  readonly localeSource: LocaleSource;
  readonly sessionCatalog: SessionCatalog;
}

/** props。 */
export type PriceAlertEditorPageProps = PageRenderProps<PriceAlertEditorPageParams> & PriceAlertEditorPageInjected;

interface Draft {
  readonly mode: 'new' | 'edit';
  readonly id?: string;
  readonly expectedUpdatedAt?: string;
  title: string;
  venue: string;
  ticker: string;
  timeframe: PriceAlertTimeframe;
  direction: 'above' | 'below';
  level: string;
  /** 投递目标；空数组表示只记录命中。 */
  agentSessionIds: readonly string[];
  workspace: string;
  enabled: boolean;
  /** 创建时带上的结构化来源快照；toast 不再查 loadSources。 */
  assetClass?: string;
  marketType?: string;
  venueLabel?: { zh: string; en: string };
}

function draftOf(record: PriceAlertRecord): Draft {
  return {
    mode: 'edit',
    id: record.id,
    expectedUpdatedAt: record.updatedAt,
    title: record.title,
    venue: record.rule.venue,
    ticker: record.rule.ticker,
    timeframe: record.rule.timeframe,
    direction: record.rule.direction,
    level: String(record.rule.level),
    agentSessionIds: priceTargetsOf(record),
    workspace: record.workspace ?? '',
    enabled: record.enabled,
    ...(record.rule.assetClass === undefined ? {} : { assetClass: record.rule.assetClass }),
    ...(record.rule.marketType === undefined ? {} : { marketType: record.rule.marketType }),
    ...(record.rule.venueLabel === undefined ? {} : { venueLabel: record.rule.venueLabel }),
  };
}

/**
 * 编辑器。
 */
export function PriceAlertEditorPage(props: PriceAlertEditorPageProps): ReactElement {
  const localeFace = useSyncExternalStore(props.localeSource.subscribe, props.localeSource.getSnapshot);
  const t = boundTranslate(localeFace);
  // 核心 symbol picker 的字典在 `dsh-invest` 命名空间，不能用本插件的 t。
  const coreT = boundTranslate(localeFace, CORE_NAMESPACE);
  const locale = localeIdOf(localeFace);
  const { params, api, store, back, workspace: currentWorkspace, sessionId, sessionCatalog } = props;
  const [draft, setDraft] = useState<Draft | undefined>();
  const [venues, setVenues] = useState<readonly {
    id: string;
    label: { zh: string; en: string };
    assetClass?: string;
    marketType?: string;
  }[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadSources().then((loaded) => {
      setVenues((loaded?.sources ?? []).map((one) => ({
        id: one.id,
        label: one.label,
        ...(one.assetClass === undefined ? {} : { assetClass: one.assetClass }),
        ...(one.marketType === undefined ? {} : { marketType: one.marketType }),
      })));
    }).catch(() => { setVenues([]); });
  }, []);

  useEffect(() => {
    if (params.alertId === undefined) {
      setDraft({
        mode: 'new',
        title: '',
        venue: 'binance',
        ticker: '',
        timeframe: '1m',
        direction: 'above',
        level: '',
        agentSessionIds: sessionId === undefined ? [] : [sessionId],
        workspace: currentWorkspace ?? '',
        enabled: true,
      });
      return;
    }
    const fromStore = store.getSnapshot().alerts.find((view) => view.record.id === params.alertId)?.record;
    if (fromStore !== undefined) {
      setDraft(draftOf(fromStore));
      return;
    }
    void api.view(params.alertId).then((result) => {
      if (result.ok) setDraft(draftOf(result.value.view.record));
      else setError(result.message);
    });
  }, [api, currentWorkspace, params.alertId, sessionId, store]);

  const patch = useCallback((part: Partial<Draft>): void => {
    setDraft((current) => current === undefined ? current : { ...current, ...part });
  }, []);

  // 新建时默认源可能不在这个部署的清单里（没装 Binance）；源列表到达后落到第一个。
  useEffect(() => {
    if (draft === undefined || draft.mode !== 'new' || venues.length === 0) return;
    if (!venues.some((one) => one.id === draft.venue)) patch({ venue: venues[0]?.id ?? draft.venue });
  }, [draft, patch, venues]);

  // 源信息到达/切换源时把结构化元数据带进 draft；保存时再兜底查一次。
  useEffect(() => {
    if (draft === undefined) return;
    const source = venues.find((one) => one.id === draft.venue);
    if (source === undefined) return;
    if (draft.venueLabel?.zh === source.label.zh
      && draft.venueLabel.en === source.label.en
      && draft.assetClass === source.assetClass
      && draft.marketType === source.marketType) return;
    patch({
      venueLabel: source.label,
      ...(source.assetClass === undefined ? {} : { assetClass: source.assetClass }),
      ...(source.marketType === undefined ? {} : { marketType: source.marketType }),
    });
  }, [draft, patch, venues]);

  const pickTicker = useCallback(() => {
    if (draft === undefined) return;
    void openSymbolPicker({
      venue: draft.venue,
      ...(draft.ticker === '' ? {} : { current: draft.ticker }),
      t: coreT,
    }).then((pick) => {
      if (pick !== undefined) patch({ ticker: pick.ticker });
    });
  }, [draft, patch, coreT]);

  const save = useCallback((): void => {
    if (draft === undefined) return;
    const level = Number(draft.level);
    const run = async (): Promise<void> => {
      // 源信息可能在打开编辑器后晚到；保存时兜底，保证创建出的 alert 自带元数据。
      let assetClass = draft.assetClass;
      let marketType = draft.marketType;
      let venueLabel = draft.venueLabel;
      if (assetClass === undefined || marketType === undefined || venueLabel === undefined) {
        const loaded = await loadSources().catch(() => undefined);
        const source = loaded?.sources.find((one) => one.id === draft.venue);
        assetClass ??= source?.assetClass;
        marketType ??= source?.marketType;
        venueLabel ??= source?.label;
      }
      const spec = {
        title: draft.title.trim(),
        rule: {
          venue: draft.venue.trim(),
          ticker: draft.ticker.trim(),
          timeframe: draft.timeframe,
          direction: draft.direction,
          level,
          ...(assetClass === undefined ? {} : { assetClass }),
          ...(marketType === undefined ? {} : { marketType }),
          ...(venueLabel === undefined ? {} : { venueLabel }),
        },
        agentSessionIds: [...draft.agentSessionIds],
        ...(draft.workspace.trim() === '' ? {} : { workspace: draft.workspace.trim() }),
      };
      const parsed = priceAlertSpecSchema.safeParse(spec);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        setError(`${issue?.path.map(String).join('.') ?? 'payload'}: ${issue?.message ?? t('form.invalid')}`);
        return;
      }
      setError(undefined);
      setBusy(true);
      if (draft.mode === 'new') {
        const result = await api.create(parsed.data);
        setBusy(false);
        if (!result.ok) {
          setError(t('priceAlert.notice.error', { message: result.message }));
          return;
        }
        void store.refresh();
        back();
        return;
      }
      if (draft.id === undefined) {
        setBusy(false);
        setError(t('form.invalid'));
        return;
      }
      const result = await api.update(draft.id, {
        title: parsed.data.title,
        rule: parsed.data.rule,
        agentSessionIds: parsed.data.agentSessionIds ?? [],
        workspace: draft.workspace.trim() === '' ? null : draft.workspace.trim(),
      }, draft.expectedUpdatedAt);
      setBusy(false);
      if (!result.ok) {
        setError(result.code === 'schedule_conflict'
          ? t('priceAlert.notice.conflict')
          : t('priceAlert.notice.error', { message: result.message }));
        if (result.code === 'schedule_conflict') void store.refresh();
        return;
      }
      void store.refresh();
      back();
    };
    void run();
  }, [api, back, draft, store, t]);


  if (draft === undefined) {
    return (
      <div className="dsh-invest-schedule-root dsh-invest-schedule-editor" data-testid="price-alert-editor">
        <PageHeader title={t('priceAlert.form.title')} back={back} t={props.t} />
        <div className="dsh-invest-schedule-body">
          <p className={error === undefined ? 'dsh-invest-schedule-muted' : 'dsh-invest-schedule-notice'} data-tone={error === undefined ? undefined : 'bad'}>
            {error ?? t('priceAlert.loading')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="dsh-invest-schedule-root dsh-invest-schedule-editor" data-testid="price-alert-editor">
      <PageHeader title={draft.mode === 'new' ? t('priceAlert.new') : t('priceAlert.form.edit')} back={back} t={props.t} />
      <div className="dsh-invest-schedule-body">
        <div className="dsh-invest-schedule-form">
          <label className="dsh-invest-schedule-field">
            <span className="dsh-invest-schedule-form-label">{t('priceAlert.form.titleField')}</span>
            <input
              className="dsh-invest-schedule-input"
              value={draft.title}
              placeholder={t('priceAlert.form.titlePlaceholder')}
              onChange={(event) => { patch({ title: event.target.value }); }}
              data-testid="price-alert-title"
              data-field="title"
            />
          </label>

          <div className="dsh-invest-schedule-field">
            <span className="dsh-invest-schedule-form-label">{t('priceAlert.form.instrument')}</span>
            <div className="dsh-invest-schedule-subject">
              <select
                className="dsh-invest-schedule-input"
                aria-label={t('priceAlert.form.venue')}
                value={draft.venue}
                onChange={(event) => {
                  patch({
                    venue: event.target.value,
                    ticker: '',
                    assetClass: undefined,
                    marketType: undefined,
                    venueLabel: undefined,
                  });
                }}
              >
                {venues.every((one) => one.id !== draft.venue) && draft.venue !== '' && (
                  <option value={draft.venue}>{draft.venue}</option>
                )}
                {venues.map((one) => <option key={one.id} value={one.id}>{locale.toLowerCase().startsWith('zh') ? one.label.zh : one.label.en}</option>)}
              </select>
              <input
                className="dsh-invest-schedule-input"
                aria-label={t('priceAlert.form.ticker')}
                data-field="ticker"
                value={draft.ticker}
                placeholder={t('priceAlert.form.ticker')}
                onChange={(event) => { patch({ ticker: event.target.value }); }}
              />
              <button type="button" className="dsh-invest-schedule-button" onClick={pickTicker}>
                {t('priceAlert.form.pick')}
              </button>
            </div>
          </div>

          <div className="dsh-invest-schedule-field">
            <span className="dsh-invest-schedule-form-label">{t('priceAlert.form.direction')}</span>
            <div className="dsh-invest-schedule-chips" role="group" aria-label={t('priceAlert.form.direction')}>
              {(['above', 'below'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className="dsh-invest-schedule-chip"
                  aria-pressed={draft.direction === value}
                  onClick={() => { patch({ direction: value }); }}
                >
                  {t(`priceAlert.direction.${value}`)}
                </button>
              ))}
            </div>
          </div>

          <label className="dsh-invest-schedule-field">
            <span className="dsh-invest-schedule-form-label">{t('priceAlert.form.level')}</span>
            <input
              className="dsh-invest-schedule-input"
              inputMode="decimal"
              value={draft.level}
              placeholder="100"
              onChange={(event) => { patch({ level: event.target.value }); }}
              data-testid="price-alert-level"
              data-field="level"
            />
          </label>

          <div className="dsh-invest-schedule-field">
            <span className="dsh-invest-schedule-form-label">{t('priceAlert.form.timeframe')}</span>
            <div className="dsh-invest-schedule-chips" role="group" aria-label={t('priceAlert.form.timeframe')}>
              {PRICE_ALERT_TIMEFRAMES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className="dsh-invest-schedule-chip"
                  aria-pressed={draft.timeframe === value}
                  data-timeframe={value}
                  onClick={() => { patch({ timeframe: value }); }}
                >
                  {t(`priceAlert.timeframe.${value}`)}
                </button>
              ))}
            </div>
          </div>

          <SessionTargets
            ids={draft.agentSessionIds}
            catalog={sessionCatalog}
            t={t}
            onChange={(ids) => { patch({ agentSessionIds: ids }); }}
          />

          <label className="dsh-invest-schedule-field">
            <span className="dsh-invest-schedule-form-label">{t('priceAlert.form.workspace')}</span>
            <input
              className="dsh-invest-schedule-input"
              value={draft.workspace}
              placeholder={t('priceAlert.form.workspacePlaceholder')}
              onChange={(event) => { patch({ workspace: event.target.value }); }}
            />
          </label>

          {error !== undefined && (
            <p className="dsh-invest-schedule-form-error" role="alert" data-testid="price-alert-form-error">{error}</p>
          )}

          <div className="dsh-invest-schedule-actions">
            <button type="button" className="dsh-invest-schedule-button" onClick={back} disabled={busy}>
              {t('priceAlert.action.cancel')}
            </button>
            <button type="button" className="dsh-invest-schedule-button" data-variant="primary" onClick={save} disabled={busy} data-testid="price-alert-save">
              {busy ? t('priceAlert.action.saving') : t('priceAlert.action.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
