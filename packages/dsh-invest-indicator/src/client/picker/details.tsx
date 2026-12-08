// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标详情：说明、公式 / Pine 源码、参数、读法、场景、注意事项与来源。
 *
 * @module dsh-invest-indicator/client/picker/details
 */

import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { Button, IconCheckOutlineRegular, IconCopyOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import type { Translate } from '../i18n.ts';
import { PineCode } from './code.tsx';
import { ArrowLeftIcon, ChevronDownIcon, StarIcon } from './icons.tsx';
import { guideOf, relatedOf } from './guides.ts';
import { displayTitle } from './catalog.ts';
import { IndicatorPreview } from './preview.tsx';
import type { PickerEntry } from './types.ts';

/** 详情依赖。 */
export interface IndicatorDetailsProps {
  readonly entry: PickerEntry;
  readonly t: Translate;
  readonly locale: 'zh' | 'en';
  readonly relatedEntries: readonly PickerEntry[];
  readonly sourceText?: string;
  readonly sourceTextError?: string;
  readonly onOpenSource: () => void;
  readonly favorite: boolean;
  readonly onFavorite: () => void;
  readonly onSelectRelated: (entry: PickerEntry) => void;
  readonly onDelete?: () => void;
  readonly onEdit?: () => void;
  readonly onSaveAs?: () => void;
  readonly onBack?: () => void;
}

/** 详情图标。 */
function DetailIcon({ script }: { script: boolean }): ReactElement {
  return script
    ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 8-4 4 4 4" /><path d="m16 8 4 4-4 4" /></svg>
    : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 17l4-5 3 2 5-7 6 4" /></svg>;
}

/** 小标题。 */
function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }): ReactElement {
  return (
    <section className={`dsh-invest-indicator-detail-section${className === undefined ? '' : ` ${className}`}`}>
      <h4>{title}</h4>
      {children}
    </section>
  );
}

/** 带色调的元信息标签。 */
function MetaBadge({ children, tone }: { children: ReactNode; tone: string }): ReactElement {
  return <span className={`dsh-invest-indicator-badge is-${tone}`}>{children}</span>;
}

/** 详情主体。 */
export function IndicatorDetails({
  entry, t, locale, relatedEntries, sourceText, sourceTextError,
  onOpenSource, favorite, onFavorite, onSelectRelated, onDelete, onEdit, onSaveAs, onBack,
}: IndicatorDetailsProps): ReactElement {
  const [codeOpen, setCodeOpen] = useState(false);
  const [paramsExpanded, setParamsExpanded] = useState(false);
  const [copiedParam, setCopiedParam] = useState<string | undefined>();
  useEffect(() => {
    setCodeOpen(false);
    setParamsExpanded(false);
    setCopiedParam(undefined);
  }, [entry.id]);
  const guide = guideOf(entry, locale, sourceText);
  const visibleParams = paramsExpanded ? guide.params : guide.params.slice(0, 6);
  const related = relatedOf(entry, relatedEntries);
  const isScript = entry.kind === 'script';
  const sourceTone = entry.source;
  const scope = entry.kind === 'script' ? entry.scope : undefined;
  const copyParam = (name: string, value: string): void => {
    const clipboard = navigator.clipboard;
    if (clipboard === undefined) return;
    void clipboard.writeText(value).then(() => {
      setCopiedParam(name);
      setTimeout(() => setCopiedParam((current) => current === name ? undefined : current), 1200);
    }).catch(() => {});
  };
  return (
    <aside className="dsh-invest-indicator-detail" aria-label={t('indicatorPicker.detail')}>
      {onBack === undefined ? null : (
        <div className="dsh-invest-indicator-mobile-detail-head">
          <button type="button" className="dsh-invest-indicator-mobile-back" aria-label={t('indicatorPicker.back')} onClick={onBack}><ArrowLeftIcon size={18} /></button>
          <span>{t('indicatorPicker.detail')}</span>
        </div>
      )}
      <div className="dsh-invest-indicator-detail-head">
        <span className="dsh-invest-indicator-tile is-lg" aria-hidden="true"><DetailIcon script={isScript} /></span>
        <span className="dsh-invest-indicator-heading">
          <span className="dsh-invest-indicator-detail-title">{displayTitle(entry, locale)}</span>
          <span className="dsh-invest-indicator-detail-sub">
            {isScript
              ? `${t(`indicatorPicker.source.${entry.source}`)} · ${entry.externalKey} · ${t('indicatorPicker.meta.pine')}`
              : `${t('indicatorPicker.source.native')} · ${entry.type}`}
          </span>
        </span>
        <button
          type="button"
          className="dsh-invest-indicator-favorite"
          aria-pressed={favorite}
          aria-label={favorite ? t('indicatorPicker.favorite.remove') : t('indicatorPicker.favorite.add')}
          onClick={onFavorite}
        ><StarIcon filled={favorite} /></button>
      </div>

      <div className="dsh-invest-indicator-badges">
        <MetaBadge tone={sourceTone}>{t(`indicatorPicker.source.${entry.source}`)}</MetaBadge>
        {scope === undefined ? null : <MetaBadge tone={scope}>{t(`indicatorPicker.scope.${scope}`)}</MetaBadge>}
        <MetaBadge tone="family">{t(`indicatorPicker.family.${entry.family}`)}</MetaBadge>
        <MetaBadge tone="placement">{entry.overlay ? t('indicatorPicker.placement.main') : t('indicatorPicker.placement.subchart')}</MetaBadge>
        {isScript ? <MetaBadge tone="pine">{t('indicatorPicker.meta.pine')}</MetaBadge> : null}
        {guide.params.length === 0 ? null : <MetaBadge tone="params">{t('indicatorPicker.meta.params', { n: guide.params.length })}</MetaBadge>}
        {entry.kind === 'native' && entry.beta === true ? <MetaBadge tone="beta">beta</MetaBadge> : null}
      </div>

      <IndicatorPreview entry={entry} label={t('indicatorPicker.preview.sample')} />

      <p className="dsh-invest-indicator-desc">{guide.summary}</p>
      {entry.kind === 'native' && !entry.supported ? <p className="dsh-invest-indicator-desc">{t('indicatorPicker.unsupported')}</p> : null}

      {guide.formula === undefined ? null : (
        <Section title={t('indicatorPicker.detail.formula')}>
          <pre className="dsh-invest-indicator-formula">{guide.formula}</pre>
        </Section>
      )}

      {guide.params.length === 0 ? null : (
        <Section title={t('indicatorPicker.detail.params')}>
          <div className="dsh-invest-indicator-params">
            {visibleParams.map((param) => (
              <div className="dsh-invest-indicator-param" key={`${param.name}-${param.value}`}>
                <div>
                  <b>{param.name}</b>
                  <Button
                    variant="outline"
                    size="sm"
                    className={`dsh-invest-indicator-param-copy${copiedParam === param.name ? ' is-copied' : ''}`}
                    aria-label={copiedParam === param.name ? t('indicatorPicker.copied') : `${t('indicatorPicker.copy')} ${param.name}`}
                    title={copiedParam === param.name ? t('indicatorPicker.copied') : t('indicatorPicker.copy')}
                    onClick={() => copyParam(param.name, param.value)}
                  >
                    <span className="dsh-invest-indicator-param-value">{param.value}</span>
                    {copiedParam === param.name ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
                  </Button>
                </div>
                {param.description === undefined ? null : <small>{param.description}</small>}
              </div>
            ))}
          </div>
          {guide.params.length > 6 ? (
            <div className="dsh-invest-indicator-more">
              <button
                type="button"
                aria-expanded={paramsExpanded}
                onClick={() => setParamsExpanded((current) => !current)}
              >
                {paramsExpanded ? t('indicatorPicker.params.less') : t('indicatorPicker.params.more', { n: guide.params.length - 6 })}
                <ChevronDownIcon size={12} />
              </button>
            </div>
          ) : null}
        </Section>
      )}

      <Section title={t('indicatorPicker.detail.usage')}>
        <ul className="dsh-invest-indicator-guide">{guide.usage.map((line) => <li key={line}>{line}</li>)}</ul>
      </Section>

      <Section title={t('indicatorPicker.detail.scenarios')}>
        <div className="dsh-invest-indicator-tags">{guide.scenarios.map((line) => <span key={line}>{line}</span>)}</div>
      </Section>

      {guide.cautions.length === 0 ? null : (
        <Section title={t('indicatorPicker.detail.cautions')}>
          <ul className="dsh-invest-indicator-guide is-caution">{guide.cautions.map((line) => <li key={line}>{line}</li>)}</ul>
        </Section>
      )}

      {isScript && entry.plots.length > 0 ? (
        <Section title={t('indicatorPicker.detail.outputs')}>
          <div className="dsh-invest-indicator-tags">
            {entry.plots.map((plot) => <span key={plot.id}>{locale === 'en' ? plot.title.en : plot.title.zh}</span>)}
          </div>
        </Section>
      ) : null}

      {related.length === 0 ? null : (
        <Section title={t('indicatorPicker.detail.related')}>
          <div className="dsh-invest-indicator-related">
            {related.map((one) => (
              <button type="button" key={one.id} onClick={() => onSelectRelated(one)}>{displayTitle(one, locale)}</button>
            ))}
          </div>
        </Section>
      )}

      {!isScript ? (
        <Section title={t('indicatorPicker.detail.source')} className="is-source">
          <div className="dsh-invest-indicator-meta-grid">
            <div className="dsh-invest-indicator-meta-row">
              <span className="dsh-invest-indicator-meta-label">{t('indicatorPicker.meta.source')}</span>
              <MetaBadge tone="native">{t('indicatorPicker.source.native')}</MetaBadge>
              <span className="dsh-invest-indicator-meta-value">{t('indicatorPicker.source.vela')}</span>
              <span className="dsh-invest-indicator-meta-value">{entry.type}</span>
            </div>
            <div className="dsh-invest-indicator-meta-row">
              <span className="dsh-invest-indicator-meta-label">{t('indicatorPicker.meta.detail')}</span>
              <span className="dsh-invest-indicator-meta-value">{t(`indicatorPicker.family.${entry.family}`)}</span>
              <span className="dsh-invest-indicator-meta-sep">·</span>
              <span className="dsh-invest-indicator-meta-value">{entry.overlay ? t('indicatorPicker.placement.main') : t('indicatorPicker.placement.subchart')}</span>
              <span className="dsh-invest-indicator-meta-sep">·</span>
              <span className="dsh-invest-indicator-meta-value">{t('indicatorPicker.meta.params', { n: guide.params.length })}</span>
            </div>
          </div>
        </Section>
      ) : null}

      {isScript ? (
        <Section title={t('indicatorPicker.detail.source')} className="is-source">
          <div className="dsh-invest-indicator-meta-grid">
            <div className="dsh-invest-indicator-meta-row">
              <MetaBadge tone={sourceTone}>{t(`indicatorPicker.source.${entry.source}`)}</MetaBadge>
              <span className="dsh-invest-indicator-meta-value is-strong">{entry.sourceName}</span>
              <span className="dsh-invest-indicator-meta-sep">·</span>
              <span className="dsh-invest-indicator-meta-value">v{entry.version}</span>
              {scope === undefined ? null : <MetaBadge tone={scope}>{t(`indicatorPicker.scope.${scope}`)}</MetaBadge>}
            </div>
            <div className="dsh-invest-indicator-meta-row">
              <span className="dsh-invest-indicator-meta-label">{t('indicatorPicker.meta.record')}</span>
              <span className="dsh-invest-indicator-meta-value">{entry.externalKey}</span>
              {entry.origin === undefined ? null : <><span className="dsh-invest-indicator-meta-sep">·</span><span className="dsh-invest-indicator-meta-value">{entry.origin}</span></>}
              {entry.license === undefined ? null : <><span className="dsh-invest-indicator-meta-sep">·</span><span className="dsh-invest-indicator-meta-value">{entry.license}</span></>}
              <span className="dsh-invest-indicator-meta-sep">·</span>
              <span className="dsh-invest-indicator-meta-value">{entry.updatedAt === '' ? '' : new Date(entry.updatedAt).toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US')}</span>
            </div>
          </div>
          <div className="dsh-invest-indicator-code">
            <button
              type="button"
              className="dsh-invest-indicator-code-toggle"
              aria-expanded={codeOpen}
              onClick={() => {
                const next = !codeOpen;
                setCodeOpen(next);
                if (next) onOpenSource();
              }}
            >
              <span>{t('indicatorPicker.code')}</span>
              <ChevronDownIcon size={12} />
            </button>
            {codeOpen ? (
              <>
                {sourceTextError === undefined ? null : <p className="dsh-invest-indicator-desc" role="alert">{t('indicatorPicker.failed.source')}</p>}
                {sourceText === undefined && sourceTextError === undefined ? <p className="dsh-invest-indicator-loading-source">{t('indicatorPicker.loading.source')}</p> : null}
                {sourceText === undefined ? null : <PineCode source={sourceText} copyLabel={t('indicatorPicker.copy')} copiedLabel={t('indicatorPicker.copied')} />}
              </>
            ) : null}
          </div>
        </Section>
      ) : null}

      {isScript && entry.source === 'my' && (onDelete !== undefined || onEdit !== undefined || onSaveAs !== undefined) ? (
        <div className="dsh-invest-indicator-my-actions">
          {onEdit === undefined ? null : <button type="button" className="dsh-invest-indicator-btn is-outline" onClick={onEdit}>{t('indicatorPicker.edit')}</button>}
          {onSaveAs === undefined ? null : <button type="button" className="dsh-invest-indicator-btn is-outline" onClick={onSaveAs}>{t('indicatorPicker.saveAs')}</button>}
          {onDelete === undefined ? null : <button type="button" className="dsh-invest-indicator-btn is-danger" onClick={onDelete}>{t('indicatorPicker.delete')}</button>}
        </div>
      ) : null}
    </aside>
  );
}

/** 图上脚本的详情：库外脚本没有索引元信息，直接展示源码与运行参数。 */
export interface ScriptHandleDetailsProps {
  readonly handle: {
    readonly id: string;
    readonly title: string;
    readonly source?: string;
    readonly language?: string;
    readonly inputs: Readonly<Record<string, unknown>>;
  };
  readonly t: Translate;
  readonly onRemove: () => void;
  readonly onBack?: () => void;
}

export function ScriptHandleDetails({ handle, t, onRemove, onBack }: ScriptHandleDetailsProps): ReactElement {
  const params = Object.entries(handle.inputs);
  return (
    <aside className="dsh-invest-indicator-detail" aria-label={t('indicatorPicker.detail')}>
      {onBack === undefined ? null : (
        <div className="dsh-invest-indicator-mobile-detail-head">
          <button type="button" className="dsh-invest-indicator-mobile-back" aria-label={t('indicatorPicker.back')} onClick={onBack}><ArrowLeftIcon size={18} /></button>
          <span>{t('indicatorPicker.detail')}</span>
        </div>
      )}
      <div className="dsh-invest-indicator-detail-head">
        <span className="dsh-invest-indicator-tile is-lg" aria-hidden="true"><DetailIcon script /></span>
        <span className="dsh-invest-indicator-heading">
          <span className="dsh-invest-indicator-detail-title">{handle.title}</span>
          <span className="dsh-invest-indicator-detail-sub">{t('indicatorPicker.source.script')} · {t('indicatorPicker.meta.pine')}</span>
        </span>
      </div>
      <div className="dsh-invest-indicator-badges">
        <MetaBadge tone="my">{t('indicatorPicker.source.script')}</MetaBadge>
        <MetaBadge tone="placement">{t('indicatorPicker.added')}</MetaBadge>
        {params.length === 0 ? null : <MetaBadge tone="params">{t('indicatorPicker.meta.params', { n: params.length })}</MetaBadge>}
      </div>
      {handle.source === undefined ? null : (
        <Section title={t('indicatorPicker.detail.source')} className="is-source">
          <PineCode source={handle.source} copyLabel={t('indicatorPicker.copy')} copiedLabel={t('indicatorPicker.copied')} />
        </Section>
      )}
      {params.length === 0 ? null : (
        <Section title={t('indicatorPicker.detail.params')}>
          <div className="dsh-invest-indicator-params">
            {params.map(([name, value]) => (
              <div className="dsh-invest-indicator-param" key={name}>
                <div>
                  <b>{name}</b>
                  <span className="dsh-invest-indicator-param-value">{String(value)}</span>
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}
      <div className="dsh-invest-indicator-my-actions">
        <button type="button" className="dsh-invest-indicator-btn is-danger" onClick={onRemove}>{t('indicatorPicker.removeFromChart')}</button>
      </div>
    </aside>
  );
}
