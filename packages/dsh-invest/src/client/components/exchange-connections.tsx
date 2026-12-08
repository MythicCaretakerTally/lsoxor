// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 设置 → 交易所:一把 Key 的连接、探针与派生卡片。
 *
 * ## 交易所是注册表,不是 if/else
 *
 * 表单的交易所下拉、模式、凭据字段与能力目录都来自 `GET /trading/exchanges` 的
 * `exchanges` 投影;核心不认识任何交易所品牌,应用层插件通过 `execution 切面`
 * 注册自己的适配器。组件不知道任何交易所协议。
 *
 * ## 为什么没有「编辑账户卡」
 *
 * 账户卡与数据源卡是**探针结果**的可视化,不是用户填的表单。允许改它们,用户就能
 * 把一张「只有现货权限」的卡改成「永续」,而 Key 并不会因此多出权限。所以这里只有
 * 三种动作:添加 Key、重新探测、移除整个连接。
 *
 * @module dsh-invest/client/components/exchange-connections
 */

import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { Check, CircleAlert, CircleCheck, Landmark, Loader2, Lock, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { describeError } from '../../shared/errors.ts';
import {
  type ExchangeCapabilityDescriptor,
  type ExchangeDescriptor,
} from '../../shared/exchanges.ts';
import type {
  ExchangeCapabilitySettings,
  ExchangeConnectionSettings,
  ExchangeSourceSettings,
  ProviderProxySettings,
} from '../../shared/settings.ts';
import type { TradingAccount } from '../../shared/trading/index.ts';
import type { Translate } from '../i18n.ts';
import { resolveText, type LocalizedText } from '../../shared/locale.ts';
import type { ExchangeProbeDetails, TradingApi } from '../trading-api.ts';
import { EgressIpRow } from './egress-ip.tsx';

/** 入参。 */
export interface ExchangeConnectionsProps {
  readonly t: Translate;
  readonly api?: TradingApi;
  /**
   * 交易所操作写回了设置。宿主那边的 `exchanges` / `exchangeSources` 已经变化,
   * 这里把权威值交回对话框,避免草稿与磁盘分叉。
   */
  readonly onCardsChanged: (settings: {
    readonly exchanges: readonly ExchangeConnectionSettings[];
    readonly exchangeSources: readonly ExchangeSourceSettings[];
  }) => void;
  /**
   * 新连接建成后,问宿主「要不要把这把 Key 也设为该 provider 的全局数据 Key」。
   * 返回 undefined = 不需要 / 已经配过 / 这个部署没有全局配置面。
   */
  readonly suggestGlobalKey?: (event: ExchangeConnectedEvent) => Promise<GlobalKeySuggestion | undefined>;
  /** 把建议的 Key 写进全局 provider 配置；只有用户点了确认才会调用。 */
  readonly applyGlobalKey?: (suggestion: GlobalKeySuggestion) => Promise<void>;
}

/** 一条刚建成的连接；全局 Key 建议只读这些字段。 */
export interface ExchangeConnectedEvent {
  readonly exchangeId: string;
  readonly exchangeLabel: string;
  readonly mode: 'live' | 'testnet';
  /** 适配器声明的全局配置 id；没有对应卡片时缺省。 */
  readonly dataProviderId?: string;
  /** 用户这次实际填入的值（留空走环境变量的字段不在里面）。 */
  readonly credentials: Readonly<Record<string, string>>;
}

/** 一条「设为全局数据 Key」建议。 */
export interface GlobalKeySuggestion {
  readonly providerId: string;
  readonly label: LocalizedText;
  readonly values: Readonly<Record<string, string>>;
}

/** 探针界面状态。 */
type ProbeState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'probing' }
  | { readonly kind: 'failed'; readonly capabilities: readonly ExchangeCapabilitySettings[]; readonly message: string }
  | { readonly kind: 'done'; readonly capabilities: readonly ExchangeCapabilitySettings[] };

/** 已知能力的通用字典 key 后缀;目录里带了 label 时优先用 label。 */
const CAPABILITY_KEY: Record<string, string> = {
  'spot-data': 'spotData',
  'futures-data': 'futuresData',
  'spot-account': 'spotAccount',
  'futures-account': 'futuresAccount',
};

/** 把宿主的失败码折成一句界面语言的话。 */
function exchangeErrorText(t: Translate, failure: unknown): string {
  const message = describeError(failure);
  if ((failure as { code?: string }).code === 'exchange-secret-missing') return t('prefs.exchange.error.secretMissing');
  if (message.includes('position-open')) return t('prefs.exchange.error.positionOpen');
  if (message.includes('session-active')) return t('prefs.exchange.error.sessionActive');
  if (message.includes('exchange-unavailable')) return t('prefs.exchange.error.adapterMissing');
  return message;
}

/** 能力的展示名:目录里的 label 优先,通用能力 id 才走字典。 */
function capabilityLabel(t: Translate, capability: { id: string; label?: string }): string {
  if (capability.label !== undefined) return capability.label;
  const key = CAPABILITY_KEY[capability.id];
  if (key !== undefined) {
    const translated = t(`prefs.exchange.capability.${key}`);
    if (translated !== `prefs.exchange.capability.${key}`) return translated;
  }
  return capability.label ?? capability.id;
}

/** 能力的 kind;旧连接没有 kind 时按已知 id 回退。 */
function kindOf(capability: ExchangeCapabilitySettings, descriptor?: ExchangeCapabilityDescriptor): 'data' | 'account' | undefined {
  if (capability.kind !== undefined) return capability.kind;
  if (descriptor !== undefined) return descriptor.kind;
  if (CAPABILITY_KEY[capability.id] === 'spotAccount' || CAPABILITY_KEY[capability.id] === 'futuresAccount') return 'account';
  if (CAPABILITY_KEY[capability.id] === 'spotData' || CAPABILITY_KEY[capability.id] === 'futuresData') return 'data';
  return undefined;
}

/** 能力的状态文案。 */
function capabilityStateLabel(t: Translate, capability: ExchangeCapabilitySettings | undefined, probing: boolean): string {
  if (probing) return t('prefs.exchange.capability.pending');
  if (capability === undefined) return t('prefs.exchange.capability.unknown');
  if (!capability.available) return t('prefs.exchange.capability.unavailable');
  if (capability.state === 'read-only') return t('prefs.exchange.capability.readOnly');
  return t('prefs.exchange.capability.available');
}

/** 一个能力行。 */
function CapabilityRow({ t, descriptor, capability, probing }: {
  t: Translate;
  descriptor: ExchangeCapabilityDescriptor;
  capability?: ExchangeCapabilitySettings;
  probing: boolean;
}): ReactElement {
  const available = capability?.available === true;
  return (
    <li className="dsh-invest-exchange-capability" data-available={available} data-unknown={capability === undefined}>
      <span className="dsh-invest-exchange-capability-icon" aria-hidden="true">
        {probing
          ? <Loader2 size={13} className="dsh-invest-exchange-spin" />
          : available
            ? <CircleCheck size={13} />
            : <CircleAlert size={13} />}
      </span>
      <span className="dsh-invest-exchange-capability-name">{capabilityLabel(t, descriptor)}</span>
      <span className="dsh-invest-exchange-capability-state">{capabilityStateLabel(t, capability, probing)}</span>
      {capability?.message === undefined || capability.available ? null : (
        <span className="dsh-invest-exchange-capability-message" title={capability.message}>{capability.message}</span>
      )}
    </li>
  );
}

/** 一张只读派生卡。 */
function DerivedCard({ t, title, id, detail, kind }: {
  t: Translate;
  title: string;
  id: string;
  detail?: string;
  kind: 'account' | 'source';
}): ReactElement {
  return (
    <div className="dsh-invest-exchange-derived" data-kind={kind}>
      <div className="dsh-invest-exchange-derived-head">
        <span className="dsh-invest-exchange-derived-title">{title}</span>
        <span className="dsh-invest-exchange-derived-lock"><Lock size={10} aria-hidden="true" /> {t('prefs.exchange.readOnly')}</span>
      </div>
      <code className="dsh-invest-exchange-derived-id">{id}</code>
      {detail === undefined ? null : <span className="dsh-invest-exchange-derived-detail">{detail}</span>}
    </div>
  );
}

/**
 * 交易所 Key 面板。
 * @param props - 见 {@link ExchangeConnectionsProps}。
 * @returns 添加表单 + 连接卡。
 */
export function ExchangeConnections({ t, api, onCardsChanged, suggestGlobalKey, applyGlobalKey }: ExchangeConnectionsProps): ReactElement {
  const [connections, setConnections] = useState<readonly ExchangeConnectionSettings[]>([]);
  const [descriptors, setDescriptors] = useState<readonly ExchangeDescriptor[]>([]);
  const [accounts, setAccounts] = useState<readonly TradingAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState<string | undefined>(undefined);
  const [confirmRemove, setConfirmRemove] = useState<string | undefined>(undefined);
  const [suggestion, setSuggestion] = useState<GlobalKeySuggestion | undefined>(undefined);
  const [applying, setApplying] = useState(false);

  const [exchangeId, setExchangeId] = useState('');
  const [mode, setMode] = useState<'live' | 'testnet'>('live');
  const [label, setLabel] = useState('');
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [proxyMode, setProxyMode] = useState<ProviderProxySettings['mode']>('global');
  const [proxyUrl, setProxyUrl] = useState('');
  const [probe, setProbe] = useState<ProbeState>({ kind: 'idle' });

  const load = useCallback(async (): Promise<void> => {
    if (api?.listExchanges === undefined) { setLoading(false); return; }
    setLoading(true);
    try {
      const [list, state] = await Promise.all([
        api.listExchanges(),
        api.readState() as Promise<{ accounts: { items: readonly TradingAccount[] } }>,
      ]);
      setConnections(list.connections);
      setDescriptors(list.exchanges);
      setAccounts(state.accounts.items);
      setExchangeId((current) =>
        current !== '' && list.exchanges.some((descriptor) => descriptor.id === current)
          ? current
          : list.exchanges[0]?.id ?? '');
      setError(undefined);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  const selected = descriptors.find((descriptor) => descriptor.id === exchangeId) ?? descriptors[0];
  const activeMode: 'live' | 'testnet' = selected !== undefined && selected.modes.includes(mode)
    ? mode
    : selected?.modes[0] ?? 'live';
  const fields = selected?.credentialFields ?? [];
  // 有 env 默认值的字段允许留空：探针/落盘会去读启动环境或凭据域。
  const missingRequired = selected !== undefined && fields.some((field) =>
    field.required === true && field.env === undefined && (credentials[field.key] ?? '').trim() === '');

  function chooseExchange(nextId: string): void {
    const next = descriptors.find((descriptor) => descriptor.id === nextId);
    setExchangeId(nextId);
    setMode(next?.modes[0] ?? 'live');
    setCredentials({});
    setProbe({ kind: 'idle' });
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (api?.createExchange === undefined || selected === undefined) return;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    setProbe({ kind: 'probing' });
    try {
      const proxy: ProviderProxySettings = { mode: proxyMode, url: proxyMode === 'custom' ? proxyUrl.trim() : '' };
      const result = await api.createExchange({
        exchange: selected.id,
        mode: activeMode,
        ...(label.trim() === '' ? {} : { label: label.trim() }),
        credentials: Object.fromEntries(fields.map((field) => [field.key, (credentials[field.key] ?? '').trim()])),
        proxy,
      });
      setConnections(result.settings.exchanges);
      setDescriptors(result.exchanges);
      onCardsChanged({ exchanges: result.settings.exchanges, exchangeSources: result.settings.exchangeSources });
      setProbe({ kind: 'done', capabilities: result.connection.capabilities });
      setNotice(t('prefs.exchange.created', { label: result.connection.label }));
      setLabel('');
      const suggestion = await suggestGlobalKey?.({
        exchangeId: selected.id,
        exchangeLabel: selected.label,
        mode: activeMode,
        ...(selected.dataProviderIds?.[activeMode] === undefined
          ? {}
          : { dataProviderId: selected.dataProviderIds[activeMode] }),
        credentials: Object.fromEntries(fields
          .map((field) => [field.key, (credentials[field.key] ?? '').trim()] as const)
          .filter(([, value]) => value !== '')),
      }).catch(() => undefined);
      setSuggestion(suggestion);
      setCredentials({});
      await load();
    } catch (failure) {
      const details = (failure as { details?: ExchangeProbeDetails }).details;
      // 已知失败码用界面语言重说一遍;宿主那句诊断只适合日志。
      const message = (failure as { code?: string }).code === 'exchange-probe-failed'
        ? t('prefs.exchange.probeFailedMessage')
        : exchangeErrorText(t, failure);
      setProbe({
        kind: 'failed',
        capabilities: details?.capabilities ?? [],
        message,
      });
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  async function refresh(connectionId: string): Promise<void> {
    if (api?.refreshExchange === undefined) return;
    setRefreshing(connectionId);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.refreshExchange(connectionId);
      setConnections(result.settings.exchanges);
      onCardsChanged({ exchanges: result.settings.exchanges, exchangeSources: result.settings.exchangeSources });
      setNotice(t('prefs.exchange.refreshed', { label: result.connection.label }));
      await load();
    } catch (failure) {
      setError(exchangeErrorText(t, failure));
    } finally {
      setRefreshing(undefined);
    }
  }

  async function remove(connectionId: string): Promise<void> {
    if (api?.removeExchange === undefined) return;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.removeExchange(connectionId);
      setConnections(result.settings.exchanges);
      onCardsChanged({ exchanges: result.settings.exchanges, exchangeSources: result.settings.exchangeSources });
      setNotice(t('prefs.exchange.removed'));
      setConfirmRemove(undefined);
      await load();
    } catch (failure) {
      // 有运行中的 Executor Session 或持仓时宿主会拒绝;连接与卡都保留。
      setError(exchangeErrorText(t, failure));
    } finally {
      setBusy(false);
    }
  }

  async function applySuggestion(): Promise<void> {
    if (suggestion === undefined || applyGlobalKey === undefined) return;
    setApplying(true);
    setError(undefined);
    try {
      await applyGlobalKey(suggestion);
      setNotice(t('prefs.exchange.suggestApplied', {
        provider: resolveText(suggestion.label, t.locale ?? 'zh'),
      }));
      setSuggestion(undefined);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setApplying(false);
    }
  }

  if (api?.listExchanges === undefined) {
    return <p className="dsh-invest-trade-muted">{t('prefs.exchange.unavailable')}</p>;
  }

  const probing = probe.kind === 'probing';
  const canSubmit = !busy && selected !== undefined && !missingRequired
    && (proxyMode !== 'custom' || proxyUrl.trim() !== '');
  const catalog = selected?.capabilities ?? [];
  const probeCapabilities = probe.kind === 'probing' || probe.kind === 'idle' ? [] : probe.capabilities;

  return (
    <div className="dsh-invest-exchange">
      {error === undefined ? null : (
        <div className="dsh-invest-workspace-error">
          <p className="dsh-invest-trade-error" role="alert">{error}</p>
          <button type="button" data-testid="exchanges-retry" onClick={() => { void load(); }}>{t('prefs.exchange.retry')}</button>
        </div>
      )}
      {notice === undefined ? null : <p className="dsh-invest-trade-notice">{notice}</p>}
      {loading ? <p className="dsh-invest-trade-muted">{t('trading.loading')}</p> : null}

      {descriptors.length === 0 ? (
        loading ? null : <p className="dsh-invest-dialog-hint">{t('prefs.exchange.noAdapters')}</p>
      ) : (
        <form className="dsh-invest-exchange-form" onSubmit={(event) => { void submit(event); }}>
          <div className="dsh-invest-exchange-form-head">
            <span className="dsh-invest-exchange-form-icon"><Plus size={14} aria-hidden="true" /></span>
            <span>
              <h4>{t('prefs.exchange.addTitle')}</h4>
              <p className="dsh-invest-dialog-hint">{t('prefs.exchange.addHint')}</p>
            </span>
          </div>
          <div className="dsh-invest-exchange-fields">
            <label className="dsh-invest-dialog-field">
              <span>{t('prefs.exchange.exchange')}</span>
              <select
                data-testid="exchange-id"
                className="dsh-invest-dialog-input"
                value={selected?.id ?? ''}
                onChange={(event) => { chooseExchange(event.currentTarget.value); }}
              >
                {descriptors.map((descriptor) => (
                  <option key={descriptor.id} value={descriptor.id}>{descriptor.label}</option>
                ))}
              </select>
            </label>
            <label className="dsh-invest-dialog-field">
              <span>{t('prefs.exchange.mode')}</span>
              <select
                data-testid="exchange-mode"
                className="dsh-invest-dialog-input"
                value={activeMode}
                onChange={(event) => { setMode(event.currentTarget.value === 'testnet' ? 'testnet' : 'live'); }}
              >
                {(selected?.modes ?? ['live', 'testnet']).map((modeOption) => (
                  <option key={modeOption} value={modeOption}>{modeOption}</option>
                ))}
              </select>
            </label>
            <label className="dsh-invest-dialog-field">
              <span>{t('prefs.exchange.label')}</span>
              <input
                data-testid="exchange-label"
                className="dsh-invest-dialog-input"
                value={label}
                placeholder={t('prefs.exchange.labelPlaceholder')}
                onChange={(event) => { setLabel(event.currentTarget.value); }}
              />
            </label>
            {fields.map((field) => {
              const testId = field.key === 'apiKey' ? 'exchange-api-key' : field.key === 'apiSecret' ? 'exchange-api-secret' : `exchange-credential-${field.key}`;
              const placeholder = field.placeholder ?? (field.env === undefined ? '' : t('prefs.exchange.envDefault', { env: field.env }));
              const onChange = (event: { currentTarget: { value: string } }): void => {
                const value = event.currentTarget.value;
                setCredentials((current) => ({ ...current, [field.key]: value }));
              };
              return (
                <label className="dsh-invest-dialog-field" key={field.key}>
                  <span>{field.label}{field.required === true ? ' *' : ''}</span>
                  {field.multiline === true ? (
                    <textarea
                      data-testid={testId}
                      className="dsh-invest-dialog-input dsh-invest-exchange-multiline"
                      rows={6}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={placeholder}
                      value={credentials[field.key] ?? ''}
                      onChange={onChange}
                    />
                  ) : (
                    <input
                      data-testid={testId}
                      className="dsh-invest-dialog-input"
                      type={field.secret === true ? 'password' : 'text'}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={placeholder}
                      value={credentials[field.key] ?? ''}
                      onChange={onChange}
                    />
                  )}
                </label>
              );
            })}
            <label className="dsh-invest-dialog-field">
              <span>{t('prefs.exchange.proxy')}</span>
              <select
                data-testid="exchange-proxy-mode"
                className="dsh-invest-dialog-input"
                value={proxyMode}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setProxyMode(next === 'none' || next === 'custom' ? next : 'global');
                }}
              >
                <option value="global">{t('prefs.exchange.proxyGlobal')}</option>
                <option value="none">{t('prefs.exchange.proxyNone')}</option>
                <option value="custom">{t('prefs.exchange.proxyCustom')}</option>
              </select>
            </label>
            {proxyMode === 'custom' ? (
              <label className="dsh-invest-dialog-field">
                <span>{t('prefs.exchange.proxyUrl')}</span>
                <input
                  data-testid="exchange-proxy-url"
                  className="dsh-invest-dialog-input"
                  value={proxyUrl}
                  placeholder="http://127.0.0.1:7890"
                  spellCheck={false}
                  onChange={(event) => { setProxyUrl(event.currentTarget.value); }}
                />
              </label>
            ) : null}
          </div>
          {/* 出口 IP 跟着上面选的出站代理走:申请 Key 时填的白名单必须是这把 Key 真正会用的地址。 */}
          <EgressIpRow t={t} api={api} egress={{ mode: proxyMode, url: proxyUrl }} />
          <p className="dsh-invest-exchange-security"><ShieldAlert size={12} aria-hidden="true" /> {t('prefs.exchange.security')}</p>
          <div className="dsh-invest-dialog-actions">
            <button data-testid="exchange-probe" type="submit" className="dsh-invest-dialog-button dsh-invest-dialog-primary" disabled={!canSubmit}>
              {probing ? <><Loader2 size={13} className="dsh-invest-exchange-spin" /> {t('prefs.exchange.probing')}</> : t('prefs.exchange.probe')}
            </button>
            {probe.kind === 'failed' || probe.kind === 'done' ? (
              <button type="button" className="dsh-invest-dialog-button" onClick={() => { setProbe({ kind: 'idle' }); }}>{t('prefs.exchange.reset')}</button>
            ) : null}
          </div>
          {probe.kind === 'idle' ? null : (
            <div className="dsh-invest-exchange-probe" data-kind={probe.kind}>
              <div className="dsh-invest-exchange-probe-head">
                <span>{t('prefs.exchange.capabilitiesTitle')}</span>
                {probe.kind === 'failed' ? <span className="dsh-invest-exchange-probe-failed">{t('prefs.exchange.probeFailed')}</span> : null}
                {probe.kind === 'done' ? <span className="dsh-invest-exchange-probe-ok"><Check size={12} aria-hidden="true" /> {t('prefs.exchange.probeOk')}</span> : null}
              </div>
              <ul className="dsh-invest-exchange-capabilities">
                {(catalog.length > 0
                  ? catalog
                  : probeCapabilities.map((capability) => ({
                    id: capability.id,
                    label: capability.label ?? capability.id,
                    kind: capability.kind ?? 'data',
                    market: capability.market ?? 'spot',
                  }))
                ).map((descriptor) => (
                  <CapabilityRow
                    key={descriptor.id}
                    t={t}
                    descriptor={descriptor}
                    capability={probing ? undefined : probeCapabilities.find((item) => item.id === descriptor.id)}
                    probing={probing}
                  />
                ))}
              </ul>
              {probing ? <p className="dsh-invest-dialog-hint">{t('prefs.exchange.probingHint')}</p> : null}
              {probe.kind === 'failed' ? <p className="dsh-invest-exchange-probe-message">{probe.message}</p> : null}
            </div>
          )}
        </form>
      )}

      {suggestion === undefined ? null : (
        <div className="dsh-invest-exchange-suggest" data-testid="exchange-global-suggest">
          <p className="dsh-invest-exchange-suggest-text">
            {t('prefs.exchange.suggestGlobal', {
              provider: resolveText(suggestion.label, t.locale ?? 'zh'),
            })}
          </p>
          <div className="dsh-invest-dialog-actions">
            <button
              type="button"
              className="dsh-invest-dialog-button dsh-invest-dialog-primary"
              data-testid="exchange-global-apply"
              disabled={applying}
              onClick={() => { void applySuggestion(); }}
            >
              {applying ? t('prefs.exchange.saving') : t('prefs.exchange.suggestApply')}
            </button>
            <button
              type="button"
              className="dsh-invest-dialog-button"
              disabled={applying}
              onClick={() => { setSuggestion(undefined); }}
            >
              {t('prefs.exchange.suggestDismiss')}
            </button>
          </div>
        </div>
      )}

      <div className="dsh-invest-exchange-list-head">
        <span>{t('prefs.exchange.connections')}</span>
        <span className="dsh-invest-dialog-count">{connections.length}</span>
      </div>
      {connections.length === 0 ? <p className="dsh-invest-dialog-hint">{t('prefs.exchange.empty')}</p> : null}

      {connections.map((connection) => {
        const descriptor = descriptors.find((item) => item.id === connection.exchangeId);
        const connectionAccounts = connection.accountIds
          .map((id) => accounts.find((account) => account.id === id))
          .filter((account): account is TradingAccount => account !== undefined);
        /*
         * 只看行情的 Key 是合法用法:数据能力可用就算连接可用,只是没有账户卡。
         * 状态文案把这两种情况分开,避免用户以为「仅行情」是连接失败。
         */
        const accountUsable = connection.capabilities.some((capability) =>
          capability.available && kindOf(capability, descriptor?.capabilities.find((item) => item.id === capability.id)) === 'account');
        const dataUsable = connection.capabilities.some((capability) =>
          capability.available && kindOf(capability, descriptor?.capabilities.find((item) => item.id === capability.id)) === 'data');
        const usable = accountUsable || dataUsable;
        const exchangeLabel = connection.exchangeLabel ?? descriptor?.label ?? connection.exchangeId;
        return (
          <section key={connection.id} className="dsh-invest-exchange-card" data-testid={`exchange-${connection.id}`}>
            <header className="dsh-invest-exchange-card-head">
              <span className="dsh-invest-exchange-card-main">
                <span className="dsh-invest-exchange-card-icon"><Landmark size={16} aria-hidden="true" /></span>
                <span className="dsh-invest-exchange-card-title">
                  <span className="dsh-invest-exchange-card-name">{connection.label}</span>
                  <span className="dsh-invest-trade-muted">
                    {exchangeLabel} · {connection.mode}
                    {connection.credentialHint === undefined ? '' : ` · ••••${connection.credentialHint}`}
                  </span>
                </span>
              </span>
              <span className="dsh-invest-exchange-card-aside">
                <span className={`dsh-invest-exchange-status${usable ? ' is-connected' : ''}`}>
                  <span className="dsh-invest-provider-dot" aria-hidden="true" />
                  {accountUsable
                    ? t('prefs.exchange.statusConnected')
                    : dataUsable
                      ? t('prefs.exchange.statusDataOnly')
                      : t('prefs.exchange.statusUnavailable')}
                </span>
                <span className="dsh-invest-exchange-card-actions">
                  <button type="button" disabled={refreshing === connection.id || busy} onClick={() => { void refresh(connection.id); }}>
                    {refreshing === connection.id
                      ? <><Loader2 size={11} className="dsh-invest-exchange-spin" /> {t('prefs.exchange.refreshing')}</>
                      : <><RefreshCw size={11} aria-hidden="true" /> {t('prefs.exchange.refresh')}</>}
                  </button>
                  <button
                    type="button"
                    className={confirmRemove === connection.id ? 'is-danger' : undefined}
                    disabled={busy}
                    onClick={() => {
                      if (confirmRemove !== connection.id) { setConfirmRemove(connection.id); return; }
                      void remove(connection.id);
                    }}
                  >
                    <Trash2 size={11} aria-hidden="true" />
                    {confirmRemove === connection.id ? t('prefs.exchange.confirmRemove') : t('prefs.exchange.remove')}
                  </button>
                </span>
              </span>
            </header>
            <ul className="dsh-invest-exchange-capabilities">
              {(connection.capabilities.length > 0
                ? connection.capabilities
                : (descriptor?.capabilities ?? []).map((capability) => ({
                  ...capability,
                  available: false,
                }))
              ).map((capability) => {
                const catalogEntry = descriptor?.capabilities.find((item) => item.id === capability.id);
                return (
                  <CapabilityRow
                    key={capability.id}
                    t={t}
                    descriptor={{
                      id: capability.id,
                      label: capability.label ?? catalogEntry?.label ?? capability.id,
                      kind: capability.kind ?? catalogEntry?.kind ?? 'data',
                      market: capability.market ?? catalogEntry?.market ?? 'spot',
                    }}
                    capability={capability}
                    probing={false}
                  />
                );
              })}
            </ul>
            <div className="dsh-invest-exchange-derived-group">
              <span className="dsh-invest-exchange-derived-group-title">{t('prefs.exchange.derivedAccounts')}</span>
              {connectionAccounts.length === 0 ? (
                <p className="dsh-invest-dialog-hint">{t('prefs.exchange.noAccounts')}</p>
              ) : connectionAccounts.map((account) => (
                <DerivedCard
                  key={account.id}
                  t={t}
                  kind="account"
                  title={account.label}
                  id={account.id}
                  detail={`${account.mode} · ${account.state === undefined ? t('trading.account.state.none') : t(`trading.account.state.${account.state}`)}`}
                />
              ))}
            </div>
          </section>
        );
      })}
      <p className="dsh-invest-exchange-footnote">{t('prefs.exchange.footnote')}</p>
    </div>
  );
}
