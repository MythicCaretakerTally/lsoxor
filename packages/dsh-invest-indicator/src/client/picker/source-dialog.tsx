// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标库管理：内置来源状态、第三方来源列表与新增表单。
 *
 * 官方源只读，只显示同步状态与重试；第三方源可移除。新增表单的 Git 字段只在
 * Git 传输下出现，HTTPS JSON 不会被无关字段干扰。
 *
 * @module dsh-invest-indicator/client/picker/source-dialog
 */

import { useState, type ReactElement } from 'react';
import type { Translate } from '../i18n.ts';
import type { LibraryRevision, LibrarySource, LibrarySourcePreview } from './library.ts';
import { CloseIcon, HistoryIcon, RefreshIcon } from './icons.tsx';

/** 添加来源的输入。 */
export interface SourceFormInput {
  readonly url: string;
  readonly path?: string;
  readonly ref?: string;
}

/** 管理弹窗依赖。 */
export interface SourceDialogProps {
  readonly sources: readonly LibrarySource[];
  readonly loading: boolean;
  readonly locale: 'zh' | 'en';
  readonly t: Translate;
  readonly close: () => void;
  readonly add: (input: SourceFormInput) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  readonly refresh: (id?: string) => Promise<void>;
  readonly revisions: (id: string) => Promise<readonly LibraryRevision[]>;
  readonly rollback: (id: string, revision: number) => Promise<void>;
  readonly preview: (id: string) => Promise<LibrarySourcePreview>;
}

/** 显示用的主机名；解析不了时退回原串。 */
function hostOf(url: string): string {
  try {
    return new URL(url.replace(/^git\+/, '')).hostname;
  } catch {
    return url;
  }
}

/** 同步失败只显示状态，不把后端校验原文丢给用户。 */
function statusOf(source: LibrarySource, t: Translate): string {
  return source.lastError === undefined ? t('indicatorPicker.source.status.ready') : t('indicatorPicker.source.status.failed');
}

/** 来源管理弹窗。 */
export function SourceDialog({ sources, loading, locale, t, close, add, remove, refresh, revisions, rollback, preview }: SourceDialogProps): ReactElement {
  const [transport, setTransport] = useState<'https' | 'git'>('https');
  const [url, setUrl] = useState('');
  const [path, setPath] = useState('');
  const [ref, setRef] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [historySource, setHistorySource] = useState<LibrarySource | undefined>();
  const [history, setHistory] = useState<readonly LibraryRevision[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [previewSource, setPreviewSource] = useState<LibrarySource | undefined>();
  const [updatePreview, setUpdatePreview] = useState<LibrarySourcePreview | undefined>();
  const [previewBusy, setPreviewBusy] = useState(false);
  const official = sources.filter((source) => source.kind === 'official');
  const thirdparty = sources.filter((source) => source.kind === 'thirdparty');

  const submit = async (): Promise<void> => {
    if (url.trim() === '') {
      setError(t('indicatorPicker.source.required'));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await add({
        url: url.trim(),
        ...(transport === 'git' && path.trim() !== '' ? { path: path.trim() } : {}),
        ...(transport === 'git' && ref.trim() !== '' ? { ref: ref.trim() } : {}),
      });
      setUrl('');
      setPath('');
      setRef('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const drop = async (id: string): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await remove(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openHistory = async (source: LibrarySource): Promise<void> => {
    if (historySource?.id === source.id) {
      setHistorySource(undefined);
      return;
    }
    setHistorySource(source);
    setHistoryBusy(true);
    setHistory([]);
    try {
      setHistory(await revisions(source.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setHistorySource(undefined);
    } finally {
      setHistoryBusy(false);
    }
  };

  const restore = async (source: LibrarySource, revision: number): Promise<void> => {
    setHistoryBusy(true);
    setError(undefined);
    try {
      await rollback(source.id, revision);
      setHistorySource(undefined);
      await refresh(source.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setHistoryBusy(false);
    }
  };

  const checkUpdate = async (source: LibrarySource): Promise<void> => {
    if (previewSource?.id === source.id) {
      setPreviewSource(undefined);
      return;
    }
    setPreviewSource(source);
    setUpdatePreview(undefined);
    setPreviewBusy(true);
    try {
      setUpdatePreview(await preview(source.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setPreviewSource(undefined);
    } finally {
      setPreviewBusy(false);
    }
  };

  const applyUpdate = async (source: LibrarySource): Promise<void> => {
    setPreviewBusy(true);
    setError(undefined);
    try {
      await refresh(source.id);
      setPreviewSource(undefined);
      setUpdatePreview(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPreviewBusy(false);
    }
  };

  const previewPanel = (source: LibrarySource): ReactElement | null => {
    if (previewSource?.id !== source.id) return null;
    const changed = updatePreview !== undefined
      && (updatePreview.inserted > 0 || updatePreview.updated > 0 || updatePreview.removed > 0 || updatePreview.revision !== updatePreview.currentRevision);
    return (
      <div className="dsh-invest-source-preview" role="group" aria-label={t('indicatorPicker.source.preview')}>
        <div className="dsh-invest-source-preview-head">
          <span>{t('indicatorPicker.source.preview')}</span>
          <button type="button" onClick={() => setPreviewSource(undefined)} aria-label={t('indicatorPicker.close')}><CloseIcon size={12} /></button>
        </div>
        {previewBusy ? <span className="dsh-invest-source-history-empty">{t('indicatorPicker.loading.library')}</span> : null}
        {!previewBusy && updatePreview !== undefined ? (
          <>
            <div className="dsh-invest-source-preview-row">
              <span>r{updatePreview.currentRevision} → r{updatePreview.revision} · v{updatePreview.version}</span>
            </div>
            <div className="dsh-invest-source-preview-counts">
              <span>+{updatePreview.inserted}</span><span>~{updatePreview.updated}</span><span>−{updatePreview.removed}</span>
            </div>
            <div className="dsh-invest-source-preview-actions">
              <button type="button" onClick={() => setPreviewSource(undefined)}>{t('indicatorPicker.cancel')}</button>
              <button type="button" disabled={!changed || previewBusy} onClick={() => { void applyUpdate(source); }}>{t('indicatorPicker.source.applyUpdate')}</button>
            </div>
          </>
        ) : null}
      </div>
    );
  };

  const historyPanel = (source: LibrarySource): ReactElement | null => {
    if (historySource?.id !== source.id) return null;
    return (
      <div className="dsh-invest-source-history" role="group" aria-label={t('indicatorPicker.source.history')}>
        <div className="dsh-invest-source-history-head">
          <span>{t('indicatorPicker.source.history')}</span>
          <button type="button" onClick={() => setHistorySource(undefined)} aria-label={t('indicatorPicker.close')}><CloseIcon size={12} /></button>
        </div>
        {historyBusy ? <span className="dsh-invest-source-history-empty">{t('indicatorPicker.loading.library')}</span> : null}
        {!historyBusy && history.length === 0 ? <span className="dsh-invest-source-history-empty">{t('indicatorPicker.source.history.empty')}</span> : null}
        {history.map((revision) => (
          <div className="dsh-invest-source-history-row" key={revision.revision}>
            <span>v{revision.version} · r{revision.revision}</span>
            {revision.revision === source.revision
              ? <span className="dsh-invest-source-history-current">{t('indicatorPicker.source.current')}</span>
              : <button type="button" disabled={historyBusy} onClick={() => { void restore(source, revision.revision); }}>{t('indicatorPicker.source.restore')}</button>}
          </div>
        ))}
      </div>
    );
  };

  const retry = async (id?: string): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await refresh(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dsh-invest-source-backdrop">
      <div className="dsh-invest-source-dialog" role="dialog" aria-modal="true" aria-label={t('indicatorPicker.source.manageTitle')}>
        <div className="dsh-invest-source-head">
          <h2>{t('indicatorPicker.source.manageTitle')}</h2>
          <button type="button" className="dsh-invest-indicator-close" onClick={close} aria-label={t('indicatorPicker.close')}><CloseIcon size={16} /></button>
        </div>
        <div className="dsh-invest-source-body">
          <section className="dsh-invest-source-section">
            <h3>{t('indicatorPicker.source.builtinSection')}</h3>
            {official.length === 0 && !loading ? (
              <div className="dsh-invest-source-empty">
                <span>{t('indicatorPicker.source.empty.official')}</span>
                <button type="button" disabled={busy} onClick={() => { void retry(); }}>{t('indicatorPicker.source.retry')}</button>
              </div>
            ) : null}
            <ul className="dsh-invest-source-list">
              {official.map((source) => (
                <li className="dsh-invest-source-row" key={source.id} title={source.lastError}>
                  <span className="dsh-invest-source-mark">官</span>
                  <span className="dsh-invest-source-main">
                    <b>{t('indicatorPicker.source.officialLibrary')}</b>
                    <small>{hostOf(source.url) || source.slug} · {t('indicatorPicker.count', { n: source.count })}</small>
                  </span>
                  <span className={`dsh-invest-source-status${source.lastError === undefined ? ' is-ready' : ' is-error'}`}>
                    {statusOf(source, t)}
                  </span>
                  <button type="button" className="dsh-invest-source-history-button" aria-label={t('indicatorPicker.source.preview')} onClick={() => { void checkUpdate(source); }}>
                    <RefreshIcon />
                  </button>
                  <button type="button" className="dsh-invest-source-history-button" aria-label={t('indicatorPicker.source.history')} onClick={() => { void openHistory(source); }}>
                    <HistoryIcon />
                  </button>
                  {source.lastError === undefined ? null : (
                    <button type="button" className="dsh-invest-source-retry" disabled={busy} onClick={() => { void retry(source.id); }}>
                      {t('indicatorPicker.source.retry')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {official.map((source) => <div key={`preview-${source.id}`}>{previewPanel(source)}</div>)}
            {official.map((source) => <div key={`history-${source.id}`}>{historyPanel(source)}</div>)}
          </section>

          <section className="dsh-invest-source-section">
            <h3>{t('indicatorPicker.source.thirdpartySection')}</h3>
            {loading ? <div className="dsh-invest-source-empty"><span>{t('indicatorPicker.loading.library')}</span></div> : null}
            {!loading && thirdparty.length === 0 ? (
              <div className="dsh-invest-source-empty"><span>{t('indicatorPicker.source.empty.thirdparty')}</span></div>
            ) : null}
            <ul className="dsh-invest-source-list">
              {thirdparty.map((source) => (
                <li className="dsh-invest-source-row" key={source.id} title={source.lastError}>
                  <span className="dsh-invest-source-mark">库</span>
                  <span className="dsh-invest-source-main">
                    <b>{(locale === 'en' ? source.title.en : source.title.zh) || source.slug}</b>
                    <small>{hostOf(source.url)} · {t('indicatorPicker.count', { n: source.count })}</small>
                  </span>
                  <span className={`dsh-invest-source-status${source.lastError === undefined ? ' is-ready' : ' is-error'}`}>
                    {source.lastError === undefined ? t('indicatorPicker.source.trusted') : t('indicatorPicker.source.status.failed')}
                  </span>
                  <button type="button" className="dsh-invest-source-history-button" aria-label={t('indicatorPicker.source.preview')} onClick={() => { void checkUpdate(source); }}>
                    <RefreshIcon />
                  </button>
                  <button type="button" className="dsh-invest-source-history-button" aria-label={t('indicatorPicker.source.history')} onClick={() => { void openHistory(source); }}>
                    <HistoryIcon />
                  </button>
                  {source.lastError === undefined ? null : (
                    <button type="button" className="dsh-invest-source-retry" disabled={busy} onClick={() => { void retry(source.id); }}>
                      {t('indicatorPicker.source.retry')}
                    </button>
                  )}
                  <button type="button" className="dsh-invest-source-remove" aria-label={`${t('indicatorPicker.source.remove')} ${source.slug}`} onClick={() => { void drop(source.id); }}>
                    <CloseIcon size={13} />
                  </button>
                </li>
              ))}
            </ul>
            {thirdparty.map((source) => <div key={`preview-${source.id}`}>{previewPanel(source)}</div>)}
            {thirdparty.map((source) => <div key={`history-${source.id}`}>{historyPanel(source)}</div>)}
          </section>

          <section className="dsh-invest-source-section">
            <h3>{t('indicatorPicker.source.addSection')}</h3>
            <form className="dsh-invest-source-form" aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
              <div className="dsh-invest-source-transport" role="tablist" aria-label={t('indicatorPicker.source.transport')}>
                <button type="button" role="tab" aria-selected={transport === 'https'} className={transport === 'https' ? 'is-active' : ''} onClick={() => { setTransport('https'); setError(undefined); }}>
                  {t('indicatorPicker.source.transport.https')}
                </button>
                <button type="button" role="tab" aria-selected={transport === 'git'} className={transport === 'git' ? 'is-active' : ''} onClick={() => { setTransport('git'); setError(undefined); }}>
                  {t('indicatorPicker.source.transport.git')}
                </button>
              </div>
              <label className="dsh-invest-source-field">
                <span>{t('indicatorPicker.source.url')} <em>*</em></span>
                <input
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder={transport === 'git' ? 'git+https://github.com/owner/repo' : 'https://example.com/indicators/index.json'}
                  spellCheck={false}
                  required
                  aria-invalid={error !== undefined && url.trim() === ''}
                />
              </label>
              {transport === 'git' ? (
                <>
                  <label className="dsh-invest-source-field">
                    <span>{t('indicatorPicker.source.path')}</span>
                    <input value={path} onChange={(event) => setPath(event.target.value)} placeholder="index.json" spellCheck={false} />
                  </label>
                  <label className="dsh-invest-source-field">
                    <span>{t('indicatorPicker.source.ref')}</span>
                    <input value={ref} onChange={(event) => setRef(event.target.value)} placeholder="main" spellCheck={false} />
                  </label>
                </>
              ) : null}
              <p className="dsh-invest-source-notice">{t('indicatorPicker.source.trust')}</p>
              {error === undefined ? null : <p className="dsh-invest-source-error-text" role="alert">{error}</p>}
              <div className="dsh-invest-source-actions">
                <button type="button" className="is-ghost" onClick={close}>{t('indicatorPicker.cancel')}</button>
                <button type="submit" disabled={busy || url.trim() === ''}>{busy ? t('indicatorPicker.adding') : t('indicatorPicker.source.submit')}</button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
