// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `strategy.md` 编辑器。
 *
 * 保存前不做“看起来像策略”的校验 —— 正文是用户/Agent 的自由文本;只拒绝空文件和
 * host 返回的错误。保存成功后把新正文交回调用方,避免详情页显示旧内容。
 *
 * 关闭语义与创建向导一致:Esc 与遮罩点击都能关,但**保存请求在飞的时候不关** ——
 * 关掉既看不到失败原因,成功回调也会落在一个已卸载的组件上。有未保存的修改时,
 * 关闭先换成「放弃 / 继续编辑」二选一,不让一次误触把正文丢掉。
 *
 * @module dsh-invest/client/components/strategy-editor
 */

import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Button, Modal, PathLabel, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import { CodeEditor } from 'dsh-invest-ui-primitives';
import { TriangleAlert, X } from 'lucide-react';
import type { Translate } from '../i18n.ts';
import type { TradingApi } from '../trading-api.ts';
import { messageOf } from '../trading-errors.ts';

/** 入参。 */
export interface StrategyEditorProps {
  readonly t: Translate;
  readonly api: TradingApi;
  readonly strategyId: string;
  readonly onClose: () => void;
  readonly onSaved?: (markdown: string) => void;
}

/** 文件大小：字节数 → 人话。 */
function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** CodeMirror 查找面板的固定词表；值仍由 `t` 提供。 */
function findPhrasesOf(t: Translate): Record<string, string> {
  return {
    Find: t('trading.strategy.find'),
    Replace: t('trading.strategy.replace'),
    next: t('trading.strategy.findNext'),
    previous: t('trading.strategy.findPrevious'),
    all: t('trading.strategy.findAll'),
    'match case': t('trading.strategy.matchCase'),
    regexp: t('trading.strategy.regexp'),
    'by word': t('trading.strategy.byWord'),
    replace: t('trading.strategy.replaceOne'),
    'replace all': t('trading.strategy.replaceAll'),
    close: t('trading.strategy.closeFind'),
    'current match': t('trading.strategy.currentMatch'),
    'on line': t('trading.strategy.onLine'),
  };
}

/**
 * 编辑器弹窗。
 * @param props - 见 {@link StrategyEditorProps}。
 * @returns 对话框。
 */
export function StrategyEditor({ t, api, strategyId, onClose, onSaved }: StrategyEditorProps): ReactElement {
  const [markdown, setMarkdown] = useState('');
  const [baseline, setBaseline] = useState('');
  /** 文档的真实落点;读/写回执都带着它,界面必须显示,否则用户不知道在改哪个文件。 */
  const [path, setPath] = useState<string | undefined>(undefined);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [readError, setReadError] = useState<string | undefined>(undefined);
  const [saveError, setSaveError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [loadNonce, setLoadNonce] = useState(0);
  /** 语言切换不该触发重读：那会丢掉没保存的正文。 */
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    setPath(undefined);
    setReadError(undefined);
    setSaveError(undefined);
    setConfirmDiscard(false);
    if (api.readStrategyDocument === undefined) {
      setMarkdown('');
      setBaseline('');
      setLoadState('ready');
      return () => { cancelled = true; };
    }
    void api.readStrategyDocument(strategyId).then((doc) => {
      if (cancelled) return;
      setMarkdown(doc.markdown);
      setBaseline(doc.markdown);
      setPath(doc.path);
      setLoadState('ready');
    }).catch((caught: unknown) => {
      if (cancelled) return;
      setReadError(messageOf(caught, tRef.current));
      setLoadState('failed');
    });
    return () => { cancelled = true; };
  }, [api, strategyId, loadNonce]);

  const dirty = loadState === 'ready' && markdown !== baseline;
  const lineCount = Math.max(1, markdown.split('\n').length);
  const bytes = new TextEncoder().encode(markdown).byteLength;
  const canSave = loadState === 'ready' && !busy && dirty && markdown.trim() !== '' && api.writeStrategyDocument !== undefined;
  const findPhrases = findPhrasesOf(t);

  function requestClose(): void {
    if (busy) return;
    // 已经问过一次时，再按关闭/取消表示「继续编辑」，避免连按两下丢掉正文。
    if (confirmDiscard) { setConfirmDiscard(false); return; }
    if (dirty) { setConfirmDiscard(true); return; }
    onClose();
  }

  async function save(): Promise<void> {
    /* v8 ignore next -- 保存按钮在没有 writer 时是 disabled。 */
    if (api.writeStrategyDocument === undefined || !canSave) return;
    setBusy(true);
    setSaveError(undefined);
    setConfirmDiscard(false);
    try {
      const saved = await api.writeStrategyDocument(strategyId, markdown);
      setPath(saved.path);
      setBaseline(saved.markdown);
      onSaved?.(saved.markdown);
      onClose();
    } catch (caught) {
      setSaveError(messageOf(caught, tRef.current));
    } finally {
      setBusy(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    // 编辑器自己处理 Mod-s；只有焦点在页脚/页头时才由这一层兜底，避免保存两次。
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('.cm-editor') !== null) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void save();
    }
  }

  /*
   * 宿主 `Modal` 负责 portal 到 body:交易页根开了 container-type,它因此成了
   * fixed 后代的包含块 —— 留在树里,编辑器的遮罩只盖住侧栏那一栏。
   */
  return (
    <Modal
      open
      headless
      title={t('trading.strategy.editTitle')}
      onClose={requestClose}
      className="dsh-invest-editor-card"
    >
      <div className="dsh-invest-editor-shell" onKeyDown={handleKeyDown}>
        <header className="dsh-invest-editor-head">
          <div className="dsh-invest-editor-identity">
            <h2 className="dsh-invest-editor-title">{t('trading.strategy.editTitle')}</h2>
            {path === undefined ? null : <PathLabel className="dsh-invest-editor-path" data-testid="strategy-editor-path" path={path} />}
          </div>
          <button
            type="button"
            className="dsh-invest-editor-close"
            aria-label={t('trading.strategy.closeEditor')}
            disabled={busy}
            onClick={requestClose}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="dsh-invest-editor-body">
          {loadState === 'loading' ? (
            <div className="dsh-invest-editor-state" data-testid="strategy-editor-loading">
              <p className="dsh-invest-editor-state-loading">
                <StateDot state="ongoing" size={14} />
                {t('trading.strategy.loading')}
              </p>
            </div>
          ) : loadState === 'failed' ? (
            <div className="dsh-invest-editor-state" data-testid="strategy-editor-load-error">
              <TriangleAlert className="dsh-invest-editor-state-mark" size={18} aria-hidden="true" />
              <p className="dsh-invest-editor-state-title">{t('trading.strategy.loadFailed')}</p>
              <p className="dsh-invest-editor-state-message" role="alert">{readError}</p>
              <Button variant="outline" size="sm" data-testid="strategy-editor-retry" onClick={() => { setLoadNonce((value) => value + 1); }}>
                {t('trading.files.retry')}
              </Button>
            </div>
          ) : (
            <div className="dsh-invest-editor-surface">
              <CodeEditor
                data-testid="strategy-editor-input"
                value={markdown}
                label={t('trading.strategy.editorLabel')}
                phrases={findPhrases}
                readOnly={api.writeStrategyDocument === undefined}
                autoFocus
                onChange={(next) => {
                  setMarkdown(next);
                  setSaveError(undefined);
                  setConfirmDiscard(false);
                }}
                onSave={() => { void save(); }}
              />
            </div>
          )}
        </div>

        {saveError === undefined ? null : (
          <div className="dsh-invest-editor-error" data-testid="strategy-editor-save-error" role="alert">
            <TriangleAlert size={13} aria-hidden="true" />
            <span className="dsh-invest-editor-error-title">{t('trading.strategy.saveFailed')}</span>
            <span className="dsh-invest-editor-error-message">{saveError}</span>
          </div>
        )}

        <footer className="dsh-invest-editor-foot">
          {confirmDiscard ? (
            <>
              <p className="dsh-invest-editor-confirm">{t('trading.strategy.discardAsk')}</p>
              <div className="dsh-invest-editor-actions">
                <Button size="sm" data-testid="strategy-editor-keep" onClick={() => { setConfirmDiscard(false); }}>
                  {t('trading.strategy.keepEditing')}
                </Button>
                <Button variant="outline" size="sm" className="dsh-invest-editor-discard" data-testid="strategy-editor-discard" onClick={onClose}>
                  {t('trading.strategy.discard')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="dsh-invest-editor-status">
                {loadState === 'ready' ? (
                  <>
                    <span className="dsh-invest-editor-stats">
                      <span className="dsh-invest-editor-lines">{t('trading.strategy.lines', { count: lineCount })}</span>
                      <span className="dsh-invest-editor-divider" aria-hidden="true" />
                      <span className="dsh-invest-editor-size">{sizeText(bytes)}</span>
                    </span>
                    <span className="dsh-invest-editor-save-state" data-testid="strategy-editor-status" data-dirty={dirty ? 'true' : 'false'} aria-live="polite">
                      <StateDot state={dirty ? 'warning' : 'idle'} size={8} />
                      {t(dirty ? 'trading.strategy.unsaved' : 'trading.strategy.saved')}
                    </span>
                  </>
                ) : null}
              </div>
              <div className="dsh-invest-editor-actions">
                <Button size="sm" data-testid="strategy-editor-cancel" disabled={busy} onClick={requestClose}>
                  {t('trading.strategy.cancel')}
                </Button>
                <Button variant="primary" size="sm" data-testid="strategy-editor-save" disabled={!canSave} onClick={() => { void save(); }}>
                  {t('trading.strategy.save')}
                </Button>
              </div>
            </>
          )}
        </footer>
      </div>
    </Modal>
  );
}
