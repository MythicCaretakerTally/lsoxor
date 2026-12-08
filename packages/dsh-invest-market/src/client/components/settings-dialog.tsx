// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情设置对话框：当前分类的模块开关与顺序。
 *
 * 面板在 `.dsh-invest-market-root` 里（那个元素带 `container-type`，会成为 fixed 后代
 * 的包含块），所以对话框必须 portal 到 `document.body`，否则会被裁在面板里。
 *
 * 一页一个 `PageSettings` 子组件：A 股三个分段是三页，hooks 数量随页面固定，不能
 * 在对话框里按数组循环调用 `useModulePrefs`。
 *
 * @module dsh-invest-market/client/components/settings-dialog
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { LocaleSource, Translate } from '../i18n.ts';
import { useLocale } from './modules/shared.tsx';
import {
  PAGE_MODULES,
  resetPages,
  useModulePrefs,
  type ModulePrefsView,
} from '../module-prefs.ts';

/** 一行模块设置。 */
function ModuleRow(props: {
  readonly prefs: ModulePrefsView;
  readonly id: string;
  readonly title: string;
  readonly index: number;
  readonly count: number;
  readonly t: Translate;
}): ReactNode {
  const { prefs, id, title, index, count, t } = props;
  const enabled = prefs.enabled(id);
  return (
    <li className="dsh-invest-market-settings-row" data-settings-row={id}>
      <span className="dsh-invest-market-settings-order">
        <button
          type="button"
          className="dsh-invest-market-settings-move"
          aria-label={`${t('settings.moveUp')}: ${title}`}
          title={t('settings.moveUp')}
          disabled={index === 0}
          onClick={() => { prefs.move(id, -1); }}
        >
          <ChevronUp size={12} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="dsh-invest-market-settings-move"
          aria-label={`${t('settings.moveDown')}: ${title}`}
          title={t('settings.moveDown')}
          disabled={index === count - 1}
          onClick={() => { prefs.move(id, 1); }}
        >
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      </span>
      <span className={`dsh-invest-market-settings-name${enabled ? '' : ' is-off'}`}>{title}</span>
      <button
        type="button"
        className="dsh-invest-market-settings-toggle"
        aria-pressed={enabled}
        data-settings-toggle={id}
        onClick={() => { prefs.toggle(id); }}
      >
        {enabled ? t('settings.visible') : t('settings.hidden')}
      </button>
    </li>
  );
}

/** 一页的模块列表。 */
function PageSettings(props: {
  readonly pageKey: string;
  readonly t: Translate;
}): ReactNode {
  const { pageKey, t } = props;
  const page = PAGE_MODULES[pageKey];
  const prefs = useModulePrefs(pageKey);
  if (page === undefined) return null;
  const rows = prefs.rows;
  return (
    <section className="dsh-invest-market-settings-group" aria-label={t(page.titleKey)}>
      <h4 className="dsh-invest-market-settings-group-title">{t(page.titleKey)}</h4>
      {page.groups.map((group, groupIndex) => (
        <div key={`${pageKey}-${groupIndex}`} className="dsh-invest-market-settings-group-body">
          {group.titleKey === undefined ? null : (
            <h5 className="dsh-invest-market-settings-subtitle">{t(group.titleKey)}</h5>
          )}
          <ul className="dsh-invest-market-settings-list">
            {rows.map((row, index) => (
              <ModuleRow
                key={row.id}
                prefs={prefs}
                id={row.id}
                title={t(row.titleKey)}
                index={index}
                count={rows.length}
                t={t}
              />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/**
 * 设置对话框。
 * @param props - 开关、页面 key 列表与语言面。
 * @returns portal 里的对话框；关闭时为 null。
 */
export function SettingsDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly pageKeys: readonly string[];
  readonly localeSource: LocaleSource;
}): ReactNode {
  const { open, onClose, pageKeys, localeSource } = props;
  const { t } = useLocale(localeSource);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [open, onClose]);

  if (!open) return null;
  const body = pageKeys.map((pageKey) => <PageSettings key={pageKey} pageKey={pageKey} t={t} />);
  return createPortal(
    <div
      className="dsh-invest-market-settings-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="dsh-invest-market-settings"
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.title')}
        data-testid="market-settings-dialog"
        tabIndex={-1}
        onClick={(event) => { event.stopPropagation(); }}
      >
        <header className="dsh-invest-market-settings-head">
          <h3 className="dsh-invest-market-settings-title">{t('settings.title')}</h3>
          <button
            type="button"
            className="dsh-invest-market-icon-button"
            aria-label={t('settings.close')}
            title={t('settings.close')}
            data-testid="market-settings-close"
            onClick={onClose}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>
        <p className="dsh-invest-market-settings-hint">{t('settings.hint')}</p>
        <div className="dsh-invest-market-settings-body">
          {body.length === 0 ? <p className="dsh-invest-market-settings-hint">{t('settings.empty')}</p> : body}
        </div>
        <footer className="dsh-invest-market-settings-foot">
          <button
            type="button"
            className="dsh-invest-market-settings-reset"
            onClick={() => { resetPages(pageKeys); }}
          >
            {t('settings.reset')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
