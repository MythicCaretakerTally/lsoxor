/**
 * 导入别人的 `chart.json`。
 *
 * 三道闸都在请求之前：文件太大（与宿主同一个 1 MB 上限）、不是 JSON、形状不像
 * 一份图表文档。为什么先看清单再落地：恢复 `studies` 会在浏览器里的脚本引擎中
 * **真的运行那些脚本**，用户有权在跑之前知道有几个。
 *
 * 溯源：文件自己带 `origin` 时挪进 `origin.upstream` —— `origin` 永远回答「我是
 * 从哪拿到这张图的」，两层来源不该抢同一个字段。
 *
 * @module dsh-invest/client/components/import-chart-dialog
 */

import { Upload } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { velaSymbolOf } from '../../shared/invest/identity.ts';
import type { ChartDocument, ChartOrigin } from '../../shared/document.ts';
import type { Translate } from '../i18n.ts';
import { getShell } from '../shell.ts';

/** 宿主请求体的硬上限（`src/index.ts` 的 `MAX_BODY_BYTES`）；先在客户端拦一次。 */
const MAX_BYTES = 1024 * 1024;

/** 入参。 */
export interface ImportChartDialogProps {
  readonly t: Translate;
  readonly onCancel: () => void;
  readonly onImported: (slug: string) => void;
}

/** 解析后待确认的那一份。 */
interface Pending {
  readonly fileName: string;
  readonly document: ChartDocument;
  readonly scripts: number;
  readonly drawings: number;
  readonly upstream?: ChartOrigin;
}

/** 普通对象判定。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 读文件内容。
 *
 * jsdom 的部分版本没有 `Blob.text()`，而浏览器都走它 —— 所以优先用它，缺席时退回
 * `FileReader`。两条路读出来的都是同一个字符串，不改变任何判定。
 */
async function readText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => { resolve(String(reader.result ?? '')); };
    reader.onerror = () => { reject(reader.error ?? new Error('read failed')); };
    reader.readAsText(file);
  });
}

/** 从一份待确认文档里数出「会跑几个脚本」。 */
function countScripts(doc: ChartDocument): number {
  return doc.studies.filter((study) => study.language !== 'native').length;
}

/** 导入对话框。 */
export function ImportChartDialog(props: ImportChartDialogProps): ReactElement {
  const { t } = props;
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const read = async (file: File): Promise<void> => {
    setError(null);
    if (file.size > MAX_BYTES) {
      setError(t('chartTabs.importTooLarge'));
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readText(file)) as unknown;
    } catch {
      setError(t('chartTabs.importBadJson'));
      return;
    }
    const record = recordOf(parsed);
    if (record === undefined) {
      setError(t('chartTabs.importBadJson'));
      return;
    }
    if (
      (record['schemaVersion'] !== 1 && record['schemaVersion'] !== 2)
      || !Array.isArray(record['studies'])
      || !Array.isArray(record['drawings'])
    ) {
      setError(t('chartTabs.importBadJson'));
      return;
    }
    const document = parsed as ChartDocument;
    const own = recordOf(record.origin);
    setPending({
      fileName: file.name,
      document,
      scripts: countScripts(document),
      drawings: document.drawings.length,
      ...(own === undefined ? {} : { upstream: own as unknown as ChartOrigin }),
    });
  };

  const confirm = async (): Promise<void> => {
    const shell = getShell();
    if (pending === null || shell === undefined || busy) return;
    setBusy(true);
    setError(null);
    try {
      const origin: ChartOrigin = {
        kind: 'file',
        sourceName: pending.fileName,
        importedAt: Date.now(),
        appliedRevision: 0,
        ...(pending.upstream === undefined
          ? {}
          : { upstream: { ...pending.upstream, kind: 'cloud' } }),
      };
      const { slug } = await shell.charts.create({ document: pending.document, origin });
      props.onImported(slug);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  };

  return (
    <div className="dsh-invest-charts-import" role="dialog" aria-label={t('chartTabs.import')}>
      {pending === null ? (
        <>
          <label className="dsh-invest-charts-import-drop">
            <Upload size={16} aria-hidden="true" />
            <span>{t('chartTabs.importPick')}</span>
            <input
              type="file"
              accept=".json,application/json"
              className="dsh-invest-charts-import-input"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file !== undefined) void read(file);
              }}
            />
          </label>
          {error === null ? null : (
            <div className="dsh-invest-charts-import-error" role="alert">{error}</div>
          )}
          <button
            type="button"
            className="dsh-invest-charts-import-cancel"
            onClick={props.onCancel}
          >
            {t('chartTabs.importCancel')}
          </button>
        </>
      ) : (
        <>
          <dl className="dsh-invest-charts-import-summary">
            <div><dt>{t('chartTabs.importName')}</dt><dd>{pending.document.name ?? pending.document.instrument.name ?? pending.document.instrument.ticker}</dd></div>
            <div><dt>{t('chartTabs.importMarket')}</dt><dd>{velaSymbolOf(pending.document.instrument)} · {pending.document.timeframe}</dd></div>
            <div><dt>{t('chartTabs.importScripts')}</dt><dd>{pending.scripts}</dd></div>
            <div><dt>{t('chartTabs.importDrawings')}</dt><dd>{pending.drawings}</dd></div>
            <div><dt>{t('chartTabs.importFrom')}</dt><dd>{pending.upstream?.author ?? pending.upstream?.sourceName ?? pending.fileName}</dd></div>
          </dl>
          <p className="dsh-invest-charts-import-runs">{t('chartTabs.importRuns')}</p>
          {error === null ? null : (
            <div className="dsh-invest-charts-import-error" role="alert">{error}</div>
          )}
          <div className="dsh-invest-charts-import-actions">
            <button
              type="button"
              className="dsh-invest-charts-import-cancel"
              onClick={props.onCancel}
            >
              {t('chartTabs.importCancel')}
            </button>
            <button
              type="button"
              className="dsh-invest-charts-import-confirm"
              disabled={busy}
              onClick={() => { void confirm(); }}
            >
              {t('chartTabs.importConfirm')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
