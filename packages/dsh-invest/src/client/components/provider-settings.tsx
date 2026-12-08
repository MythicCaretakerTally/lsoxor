// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「提供商配置」页：选一个 provider，按它声明的字段配好，保存。
 *
 * 布局照交易所页：**一个选择器 + 一个表单 + 已配置列表**，而不是把几百张卡
 * 一次铺开。已配置的 provider 只在下面出现，默认折叠；超过一页时分页。
 * CCXT 有几百个交易所，所以选择器带搜索，未配置的走选择器。
 *
 * 两条纪律：
 *  1. **secret 永远不回显**：输入框初始为空，占位符只说明「已配置 / 从哪个环境
 *     变量兜底 / 还没配置」；留空保存表示不改。
 *  2. **空表不是错误**：没有已配置项时说明这件事，而不是画一张假表单。
 *
 * 自定义面板（`ctx.invest.providerConfigPanels`）优先于通用表单；两者拿到的是
 * 同一份 `ProviderConfigView`，所以自定义面板不可能拿到更多密钥。
 *
 * @module dsh-invest/client/components/provider-settings
 */

import { createElement, Fragment, useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { Check, ChevronDown, ChevronRight, ExternalLink, Plug, RefreshCw } from 'lucide-react';
import { describeError } from '../../shared/errors.ts';
import { resolveText, type LocalizedText } from '../../shared/locale.ts';
import type { ProviderConfigField, ProviderConfigPanel, ProviderConfigView } from '../../shared/provider-config.ts';
import type { Translate } from '../i18n.ts';
import { currentInvestService } from '../invest/current.ts';
import { getShell } from '../shell.ts';
import type { ProviderConfigApi, ProviderConfigList } from '../provider-config-api.ts';
import { hasPluginBundleNavigation, openPluginBundle, subscribeNavigation } from '../navigation.ts';
import { ProviderPicker } from './provider-picker.tsx';

/** 一页显示几个已配置的 provider。 */
const PAGE_SIZE = 6;

/** 入参。 */
export interface ProviderSettingsProps {
  readonly t: Translate;
  /** 缺省取壳上的客户端（测试注入时显式给）。 */
  readonly api?: ProviderConfigApi;
  /** 自定义面板；缺省从 `ctx.invest` 的注册表读。 */
  readonly panels?: readonly ProviderConfigPanel[];
}

/** 一个字段的草稿值。 */
type DraftValue = string | number | boolean;
type Drafts = Record<string, Record<string, DraftValue>>;

/** 字段文案：`LocalizedText` 跟当前语言，缺省回中文。 */
function textOf(value: LocalizedText, t: Translate): string {
  return resolveText(value, t.locale ?? 'zh');
}

/** 按展示名排序；已配置的排在前面。 */
function sortViews(views: readonly ProviderConfigView[]): ProviderConfigView[] {
  const nameOf = (view: ProviderConfigView): string => `${view.label.zh}\u0000${view.label.en}\u0000${view.id}`;
  return [...views].sort((left, right) => {
    if (left.configured !== right.configured) return left.configured ? -1 : 1;
    return nameOf(left).localeCompare(nameOf(right));
  });
}

/** 一个 provider 的初始草稿：非 secret 字段用当前值，secret 永远从空开始。 */
function initialDraftOf(view: ProviderConfigView): Record<string, DraftValue> {
  const draft: Record<string, DraftValue> = {};
  for (const field of view.fields) {
    if (field.kind === 'secret') continue;
    draft[field.key] = view.values[field.key] ?? field.default ?? (field.kind === 'boolean' ? false : '');
  }
  return draft;
}

/** 一个 secret 字段的占位说明。 */
function secretHint(field: ProviderConfigField, view: ProviderConfigView, t: Translate): string {
  const state = view.secrets[field.key];
  if (state?.configured === true) {
    const masked = state.masked;
    return masked === undefined
      ? t('prefs.providers.secretSaved')
      : t('prefs.providers.secretSavedMasked', { masked });
  }
  return t('prefs.providers.secretMissing');
}

/** 一个字段的输入控件。 */
function FieldInput({ field, value, placeholder, onChange, t, testId, configured }: {
  readonly field: ProviderConfigField;
  readonly value: DraftValue | undefined;
  readonly placeholder: string;
  readonly onChange: (value: DraftValue) => void;
  readonly t: Translate;
  readonly testId?: string;
  /** secret 已配置：输入框用成功色描边，和「未配置」一眼分开。 */
  readonly configured?: boolean;
}): ReactElement {
  if (field.kind === 'boolean') {
    return (
      <input
        type="checkbox"
        data-testid={testId}
        aria-label={textOf(field.label, t)}
        checked={value === true}
        onChange={(event) => { onChange(event.target.checked); }}
      />
    );
  }
  if (field.kind === 'select') {
    return (
      <select
        data-testid={testId}
        aria-label={textOf(field.label, t)}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => { onChange(event.target.value); }}
      >
        <option value="">{t('prefs.providers.selectPlaceholder')}</option>
        {(field.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>{textOf(option.label, t)}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      type={field.kind === 'secret' ? 'password' : field.kind === 'number' ? 'number' : 'text'}
      data-testid={testId}
      aria-label={textOf(field.label, t)}
      autoComplete="off"
      placeholder={placeholder}
      value={value === undefined ? '' : String(value)}
      data-configured={configured === true ? 'true' : undefined}
      className={configured === true ? 'dsh-invest-connect-input-configured' : undefined}
      onChange={(event) => { onChange(event.target.value); }}
    />
  );
}

/** 一个 provider 的字段表单；选择器与已配置卡片共用。 */
function ProviderForm({ view, t, draft, onField, onSave, busy, notice, custom, testIdPrefix }: {
  readonly view: ProviderConfigView;
  readonly t: Translate;
  readonly draft: Record<string, DraftValue>;
  readonly onField: (key: string, value: DraftValue) => void;
  readonly onSave: () => void;
  readonly busy: boolean;
  readonly notice?: string;
  readonly custom?: ReactElement | null;
  readonly testIdPrefix: string;
}): ReactElement {
  return (
    <>
      {custom ?? (
        <div className="dsh-invest-connect-fields">
          {view.fields.map((field) => {
            const configured = field.kind === 'secret' && view.secrets[field.key]?.configured === true;
            return (
              <label
                key={field.key}
                className={`dsh-invest-connect-field${configured ? ' dsh-invest-connect-field-configured' : ''}`}
                data-configured={configured ? 'true' : undefined}
              >
                <span className="dsh-invest-connect-field-label">
                  {textOf(field.label, t)}
                  {field.required === true ? <span className="dsh-invest-connect-required" aria-hidden="true">*</span> : null}
                  {configured
                    ? createElement('span', {
                      className: 'dsh-invest-connect-configured',
                      'data-testid': `${testIdPrefix}-${field.key}-configured`,
                    },
                    createElement(Check, { size: 11, 'aria-hidden': true }),
                    t('prefs.providers.secretConfigured'))
                    : null}
                </span>
                <span className="dsh-invest-connect-input-wrap">
                  <FieldInput
                    testId={`${testIdPrefix}-${field.key}`}
                    field={field}
                    value={draft[field.key]}
                    placeholder={field.kind === 'secret'
                      ? secretHint(field, view, t)
                      : textOf(field.placeholder ?? { zh: '', en: '' }, t)}
                    onChange={(value) => { onField(field.key, value); }}
                    t={t}
                    configured={configured}
                  />
                </span>
                {field.description === undefined
                  ? null
                  : <span className="dsh-invest-connect-hint">{textOf(field.description, t)}</span>}
              </label>
            );
          })}
        </div>
      )}
      {view.writable ? (
        <div className="dsh-invest-dialog-actions">
          <button
            type="button"
            className="dsh-invest-dialog-button dsh-invest-dialog-primary"
            data-testid={`${testIdPrefix}-save`}
            disabled={busy}
            onClick={onSave}
          >
            {busy ? t('prefs.providers.saving') : t('prefs.providers.save')}
          </button>
        </div>
      ) : null}
      {notice === undefined || notice === ''
        ? null
        : (
          <p
            data-testid={`${testIdPrefix}-notice`}
            className={notice === t('prefs.providers.saved') ? 'dsh-invest-provider-config-note' : 'dsh-invest-dialog-error'}
          >
            {notice}
          </p>
        )}
    </>
  );
}

/**
 * 从界面草稿折出**要写回的值**。
 *
 * 只有一条规则值得单独成函数:secret 留空表示「不改」,绝不能把空串当成
 * 「删掉密钥」——两个页面(提供商配置页与插件页的行页)必须用同一条规则。
 * @param view - 这份草稿对应的 provider。
 * @param draft - 界面上的草稿值。
 * @returns 要交给 `write` 的值。
 */
export function draftValuesForSave(
  view: ProviderConfigView,
  draft: Record<string, DraftValue>,
): Record<string, DraftValue> {
  const values: Record<string, DraftValue> = {};
  for (const field of view.fields) {
    const value = draft[field.key];
    if (value === undefined) continue;
    if (field.kind === 'secret' && String(value).trim() === '') continue;
    values[field.key] = value;
  }
  return values;
}

/** 单个 provider 的编辑面入参。 */
export interface ProviderConfigEditorProps {
  readonly view: ProviderConfigView;
  readonly api: ProviderConfigApi;
  readonly t: Translate;
  /** 测试 id 前缀(行页与设置页各自唯一)。 */
  readonly testIdPrefix: string;
  /** 该 provider 注册的自定义面板;缺省只画通用表单。 */
  readonly panels?: readonly ProviderConfigPanel[];
  /** 保存成功后的新视图;调用方据此刷新自己的列表。 */
  readonly onSaved?: (view: ProviderConfigView) => void;
  /** 行页已经在上方写了描述;那里关掉,避免同一句话出现两次。 */
  readonly showDescription?: boolean;
}

/**
 * 一个 provider 的编辑面:说明 + 字段 + 保存。
 *
 * 提供商配置页与插件页的行页共用这一份 —— 同一套字段、同一条 secret 规则、
 * 同一份脱敏视图(`ProviderConfigView` 里本来就没有 secret 值)。
 * @param props - 见 {@link ProviderConfigEditorProps}。
 * @returns 编辑面节点。
 */
export function ProviderConfigEditor({ view, api, t, testIdPrefix, panels, onSaved, showDescription = true }: ProviderConfigEditorProps): ReactElement {
  const [draft, setDraft] = useState<Record<string, DraftValue>>(() => initialDraftOf(view));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  /** 保存返回的新视图：父级即使不重读，也要立刻把掩码/已配置标签换过来。 */
  const [current, setCurrent] = useState(view);
  useEffect(() => { setCurrent(view); }, [view]);
  const panel = panels?.find((candidate) => candidate.id === current.id);
  const custom = panel === undefined
    ? null
    : createElement(panel.component as unknown as (props: Record<string, unknown>) => ReactElement, {
      view: current,
      save: async (values: Readonly<Record<string, DraftValue>>) => {
        const next = await api.write(current.id, values);
        setCurrent(next);
        onSaved?.(next);
        return next;
      },
      reload: () => { setNotice(undefined); },
    });

  const save = async (): Promise<void> => {
    setBusy(true);
    setNotice(undefined);
    try {
      const next = await api.write(current.id, draftValuesForSave(current, draft));
      const cleared = { ...draft };
      for (const field of current.fields) {
        if (field.kind === 'secret') cleared[field.key] = '';
      }
      setDraft(cleared);
      setCurrent(next);
      setNotice(t('prefs.providers.saved'));
      onSaved?.(next);
    } catch (error) {
      setNotice(t('prefs.providers.saveFailed', { message: describeError(error) }));
    } finally {
      setBusy(false);
    }
  };

  return createElement(Fragment, null,
    !showDescription || current.description === undefined
      ? null
      : createElement('p', { className: 'dsh-invest-provider-config-desc' }, textOf(current.description, t)),
    current.writable
      ? null
      : createElement('p', { className: 'dsh-invest-settings-note', role: 'status' }, t('providerPage.readonly')),
    createElement(ProviderForm, {
      view: current,
      t,
      draft,
      onField: (key, value) => { setDraft((current) => ({ ...current, [key]: value })); },
      onSave: () => { void save(); },
      busy,
      ...(notice === undefined ? {} : { notice }),
      custom,
      testIdPrefix,
    }));
}

/**
 * 提供商配置页。
 * @param props - 见 {@link ProviderSettingsProps}。
 * @returns 设置页内容；没有 HTTP 面时明确说明。
 */
export function ProviderSettings({ t, api, panels }: ProviderSettingsProps): ReactElement {
  const client = api ?? getShell()?.providerConfigs;
  const panelList = panels ?? currentInvestService()?.providerConfigPanels.list() ?? [];
  const [data, setData] = useState<ProviderConfigList | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Drafts>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<Record<string, string>>({});
  /** 宿主有没有插件详情导航；没有时不画一个按下去没反应的按钮。 */
  const pluginNav = useSyncExternalStore(subscribeNavigation, hasPluginBundleNavigation, hasPluginBundleNavigation);

  useEffect(() => {
    if (client === undefined) return undefined;
    let cancelled = false;
    void client.list().then((value) => {
      if (cancelled) return;
      setData(value);
      setError(undefined);
    }).catch((caught: unknown) => {
      if (cancelled) return;
      setError(describeError(caught));
    });
    return () => { cancelled = true; };
  }, [client, reload]);

  if (client === undefined) {
    return (
      <div className="dsh-invest-provider-config" data-testid="provider-config">
        <p className="dsh-invest-dialog-hint">{t('prefs.providers.unavailable')}</p>
      </div>
    );
  }

  if (error !== undefined) {
    return (
      <div className="dsh-invest-provider-config" data-testid="provider-config">
        <p className="dsh-invest-dialog-error">{t('prefs.providers.error', { message: error })}</p>
        <div className="dsh-invest-dialog-actions">
          <button type="button" className="dsh-invest-dialog-button" onClick={() => { setReload((count) => count + 1); }}>
            {t('prefs.providers.retry')}
          </button>
        </div>
      </div>
    );
  }

  if (data === undefined) {
    return (
      <div className="dsh-invest-provider-config" data-testid="provider-config">
        <p className="dsh-invest-dialog-hint">{t('prefs.providers.loading')}</p>
      </div>
    );
  }

  const sorted = sortViews(data.providers);
  const selected = sorted.find((view) => view.id === selectedId) ?? sorted[0];
  const configured = sorted.filter((view) => view.configured);
  const pages = Math.max(1, Math.ceil(configured.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visible = configured.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);

  const draftOf = (view: ProviderConfigView): Record<string, DraftValue> =>
    drafts[view.id] ?? initialDraftOf(view);

  const setDraft = (view: ProviderConfigView, key: string, value: DraftValue): void => {
    setDrafts((current) => ({
      ...current,
      [view.id]: { ...(current[view.id] ?? initialDraftOf(view)), [key]: value },
    }));
  };

  const save = async (view: ProviderConfigView): Promise<void> => {
    const draft = draftOf(view);
    const values = draftValuesForSave(view, draft);
    setBusy((current) => ({ ...current, [view.id]: true }));
    setNotice((current) => ({ ...current, [view.id]: '' }));
    try {
      const next = await client.write(view.id, values);
      setData((current) => current === undefined
        ? current
        : { ...current, providers: current.providers.map((provider) => provider.id === next.id ? next : provider) });
      // 保存成功后清掉密码框里的草稿：值已经在 provider 的存储里，界面只留掩码占位。
      setDrafts((current) => {
        const draftState = current[view.id];
        if (draftState === undefined) return current;
        const cleared = { ...draftState };
        for (const field of view.fields) {
          if (field.kind === 'secret') cleared[field.key] = '';
        }
        return { ...current, [view.id]: cleared };
      });
      setNotice((current) => ({ ...current, [view.id]: t('prefs.providers.saved') }));
      // 刚配置好的那一项要能被看见：翻到第一页；卡片保持默认折叠。
      setPage(0);
    } catch (caught) {
      setNotice((current) => ({ ...current, [view.id]: t('prefs.providers.saveFailed', { message: describeError(caught) }) }));
    } finally {
      setBusy((current) => ({ ...current, [view.id]: false }));
    }
  };

  const customOf = (view: ProviderConfigView): ReactElement | null => {
    const panel = panelList.find((candidate) => candidate.id === view.id);
    if (panel === undefined) return null;
    const Component = panel.component as unknown as (props: Record<string, unknown>) => ReactElement;
    return createElement(Component, {
      view,
      save: (values: Readonly<Record<string, DraftValue>>) => {
        return client.write(view.id, values).then((updated) => {
          setData((current) => current === undefined
            ? current
            : { ...current, providers: current.providers.map((provider) => provider.id === updated.id ? updated : provider) });
          setNotice((current) => ({ ...current, [view.id]: t('prefs.providers.saved') }));
          return updated;
        });
      },
      reload: () => { setReload((count) => count + 1); },
    });
  };

  return (
    <div className="dsh-invest-provider-config" data-testid="provider-config">
      {data.errors.length === 0 ? null : (
        <p className="dsh-invest-dialog-error">
          {t('prefs.providers.partialError', { message: data.errors.map((entry) => `${entry.id}: ${entry.message}`).join('; ') })}
        </p>
      )}

      <form className="dsh-invest-provider-config-form" onSubmit={(event) => { event.preventDefault(); if (selected) void save(selected); }}>
        <div className="dsh-invest-provider-config-form-head">
          <span className="dsh-invest-provider-config-form-icon"><Plug size={14} aria-hidden="true" /></span>
          <span>
            <h4>{t('prefs.providers.addTitle')}</h4>
          </span>
          <span className="dsh-invest-provider-config-head-actions">
            {selected?.plugin === undefined || !pluginNav ? null : (
              <button
                type="button"
                className="dsh-invest-provider-config-plugin-link"
                data-testid="provider-config-open-plugin"
                onClick={() => { openPluginBundle(selected.plugin!); }}
              >
                <ExternalLink size={12} aria-hidden="true" />
                {t('prefs.providers.openPlugin')}
              </button>
            )}
            <button
              type="button"
              className="dsh-invest-provider-config-refresh"
              data-testid="provider-config-refresh"
              aria-label={t('prefs.providers.refresh')}
              onClick={() => { setReload((count) => count + 1); }}
            >
              <RefreshCw size={13} aria-hidden="true" />
            </button>
          </span>
        </div>
        <label className="dsh-invest-dialog-field dsh-invest-provider-config-picker-field">
          <span>{t('prefs.providers.provider')}</span>
          <ProviderPicker
            t={t}
            views={sorted}
            selectedId={selected?.id}
            onSelect={(id) => { setSelectedId(id); setPage(0); }}
          />
        </label>
        {selected === undefined ? null : (
          <>
            {selected.description === undefined
              ? null
              : <p className="dsh-invest-provider-config-desc">{textOf(selected.description, t)}</p>}
            <ProviderForm
              view={selected}
              t={t}
              draft={draftOf(selected)}
              onField={(key, value) => { setDraft(selected, key, value); }}
              onSave={() => { void save(selected); }}
              busy={busy[selected.id] === true}
              notice={notice[selected.id]}
              custom={customOf(selected)}
              testIdPrefix="provider-config-form"
            />
          </>
        )}
      </form>

      <div className="dsh-invest-provider-config-list-head">
        <span>{t('prefs.providers.configuredTitle')}</span>
        <span className="dsh-invest-dialog-count">{configured.length}</span>
      </div>
      {configured.length === 0 ? <p className="dsh-invest-dialog-hint">{t('prefs.providers.configuredEmpty')}</p> : null}

      <div className="dsh-invest-provider-config-cards" data-testid="provider-config-configured">
        {visible.map((view) => {
          const open = expanded[view.id] === true;
          const secrets = Object.values(view.secrets).filter((state) => state.configured);
          const summary = secrets.map((state) => state.masked ?? t('prefs.providers.secretConfigured'))
            .join(' · ');
          return (
            <section
              key={view.id}
              className="dsh-invest-provider-config-card"
              data-provider={view.id}
              data-testid={`provider-config-card-${view.id}`}
            >
              <button
                type="button"
                className="dsh-invest-provider-config-card-head"
                aria-expanded={open}
                aria-label={open ? t('prefs.providers.collapse') : t('prefs.providers.expand')}
                onClick={() => { setExpanded((current) => ({ ...current, [view.id]: !open })); }}
              >
                {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                <span className="dsh-invest-provider-config-title">{textOf(view.label, t)}</span>
                {summary === '' ? null : <code className="dsh-invest-provider-config-summary">{summary}</code>}
                {view.plugin === undefined ? null : <span className="dsh-invest-provider-config-plugin">{view.plugin}</span>}
              </button>
              {open ? (
                <div className="dsh-invest-provider-config-card-body">
                  {view.description === undefined
                    ? null
                    : <p className="dsh-invest-provider-config-desc">{textOf(view.description, t)}</p>}
                  <ProviderForm
                    view={view}
                    t={t}
                    draft={draftOf(view)}
                    onField={(key, value) => { setDraft(view, key, value); }}
                    onSave={() => { void save(view); }}
                    busy={busy[view.id] === true}
                    notice={notice[view.id]}
                    custom={customOf(view)}
                    testIdPrefix={`provider-config-${view.id}`}
                  />
                </div>
              ) : null}
            </section>
          );
        })}
      </div>

      {pages <= 1 ? null : (
        <div className="dsh-invest-provider-config-pager">
          <button
            type="button"
            className="dsh-invest-dialog-button"
            data-testid="provider-config-page-prev"
            disabled={currentPage <= 0}
            onClick={() => { setPage(Math.max(0, currentPage - 1)); }}
          >
            {t('prefs.providers.prev')}
          </button>
          <span data-testid="provider-config-page-label">
            {t('prefs.providers.page', { page: currentPage + 1, pages })}
          </span>
          <button
            type="button"
            className="dsh-invest-dialog-button"
            data-testid="provider-config-page-next"
            disabled={currentPage >= pages - 1}
            onClick={() => { setPage(Math.min(pages - 1, currentPage + 1)); }}
          >
            {t('prefs.providers.next')}
          </button>
        </div>
      )}
    </div>
  );
}
