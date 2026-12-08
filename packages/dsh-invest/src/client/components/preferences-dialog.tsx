// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 数据源偏好对话框(代理 / 金融数据 / 关于)。
 *
 * ## 模态层用宿主的 `Modal`
 *
 * 本插件早在窗口层就 value-import 了这个包(关闭图标),`Menu` 也在用,所以
 * 兼容预检**已经**在审查它(见 COMPATIBILITY.md §1);自己再写一层遮罩/焦点/Esc
 * 只会多一套与宿主不一致的实现。这里只保留对话框自己的内容与布局,模态层
 * (portal、遮罩、只关最上层的 Esc、焦点归还)交给 `Modal`。
 *
 * 图表页的根开了 `container-type`(容器查询的前提),它是 `position: fixed` 后代的
 * **包含块** —— 覆盖层留在原地就只盖住右侧栏。`Modal` 自己 portal 到 `document.body`,
 * 这条副作用因此不再适用。
 *
 * ## 手机上是两级页面
 *
 * 侧栏 168px(窄档 148px)在 342px 的对话框里占掉四成,剩下的正文只有十来个字宽 ——
 * 表格与输入框会被折成一列竖条。所以窄容器(CSS 的 `@container`,不是视口断点)
 * 把同一份 DOM 改成两级页面:先是一张分区列表,点进去是分区内容,页面栏给「返回」。
 * 桌面端由同一套 CSS 忽略 `data-view`、把列表放回左侧 —— 只有一份状态,不按宽度分叉渲染。
 *
 * ## 状态归属
 *
 * 对话框只改**草稿**:保存由页面交给 `shell.settings.write`(宿主规整后的
 * 那份才是准),所以取消是零成本的,而保存后界面一定与磁盘一致。读取失败时这里
 * 只画一行错误 + 重试,不去猜默认值 —— 那是「把默认值画成当前设置」的老问题。
 *
 * @module dsh-invest/client/components/preferences-dialog
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { IconChevronDownOutlineRegular, Menu, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { reportToHost } from '../diagnostics.ts';
import { changedSettingFields } from '../../shared/settings-diff.ts';
import {
  ChevronLeft,
  ChevronRight,
  History,
  Info,
  Network,
  Plug,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import { DEFAULT_UPDATE_CHANNEL, resolveUpdateTitle, type UpdateChannel } from '../../shared/update.ts';
import type { InvestUpdateFace, InvestUpdateState } from '../update/types.ts';
import {
  PLUGIN_AUTHOR,
  PLUGIN_CHANGELOG,
  PLUGIN_GITHUB,
  PLUGIN_HOME,
  PLUGIN_ISSUES,
  PLUGIN_LICENSE,
  PLUGIN_LICENSE_URL,
  PLUGIN_RELEASES,
} from '../../shared/about.ts';
import { describeError } from '../../shared/errors.ts';
import {
  DEFAULT_SETTINGS,
  isHttpUrl,
  type ExchangeConnectionSettings,
  type ExchangeSourceSettings,
  type InvestSettings,
} from '../../shared/settings.ts';
import type { ProxyTestResult } from '../../host/feed/egress.ts';
import type { Translate } from '../i18n.ts';
import { PREFERENCES_TABS, type PreferencesTabId } from '../invest/preferences.ts';
import type { TradingApi } from '../trading-api.ts';
import { ExchangeConnections, type ExchangeConnectedEvent, type GlobalKeySuggestion } from './exchange-connections.tsx';
import { ProviderSettings } from './provider-settings.tsx';
import type { ProviderConfigApi } from '../provider-config-api.ts';
import type { ProviderStatusApi } from '../provider-status-api.ts';
import type { ProviderConfigPanel } from '../../shared/provider-config.ts';

/**
 * 每个页签的标题与图标。
 *
 * 用 `Record` 而不是一张数组：漏一个页签是编译错误，`PREFERENCES_TABS` 里的
 * 每个 id 都必须在这里有内容。
 */
const TAB_META: Record<PreferencesTabId, { label: string; Icon: typeof SlidersHorizontal }> = {
  general: { label: 'prefs.tab.general', Icon: SlidersHorizontal },
  replay: { label: 'prefs.tab.replay', Icon: History },
  proxy: { label: 'prefs.tab.proxy', Icon: Network },
  providers: { label: 'prefs.tab.providers', Icon: Plug },
  trading: { label: 'prefs.tab.trading', Icon: Wallet },
  about: { label: 'prefs.tab.about', Icon: Info },
};

/** 分区页签；顺序即渲染顺序。 */
const TABS = PREFERENCES_TABS.map((id) => ({ id, ...TAB_META[id] }));

/** tab id。 */
export type SettingsTabId = PreferencesTabId;
type TabId = SettingsTabId;

/**
 * 手机上同时只画一页:分区列表,或某个分区的内容。
 *
 * 桌面端两页同屏,这个值只落到 `data-view` 上,由 CSS 决定要不要理它。
 */
type View = 'index' | 'panel';

/** 没有更新面时的稳定空快照(不能每次渲染都新建,否则 `useSyncExternalStore` 会死循环)。 */
const EMPTY_UPDATE_STATE: InvestUpdateState = {
  phase: 'idle',
  allowed: true,
  channel: DEFAULT_UPDATE_CHANNEL,
  channelWritable: false,
  channelSwitching: false,
};

/** 更新步骤 → 文案 key。 */
function stepKeyOf(step: InvestUpdateState['step']): Parameters<Translate>[0] {
  switch (step) {
    case 'checking': return 'prefs.about.stepChecking';
    case 'removing': return 'prefs.about.stepRemoving';
    case 'installing': return 'prefs.about.stepInstalling';
    case 'restoring': return 'prefs.about.stepRestoring';
    default: return 'prefs.about.updating';
  }
}

/** 对话框入参。 */
export interface PreferencesDialogProps {
  /** 翻译函数。 */
  readonly t: Translate;
  /** 已读到的设置;未读到(加载中/失败)时缺席。 */
  readonly settings?: InvestSettings;
  /** 读取失败的说明(与 `settings` 互斥)。 */
  readonly error?: string;
  /** 重新读取(失败时的重试入口)。 */
  readonly onRetry: () => void;
  /** 关闭(Esc / 遮罩 / 取消)。 */
  readonly onClose: () => void;
  /** 保存;resolve 宿主规整后的设置,reject 时对话框留在原地显示原因。 */
  readonly onSave: (next: InvestSettings) => Promise<InvestSettings>;
  /** 插件更新面(`ctx.invest.update`);缺席时关于页只说「这个部署没有」并把链接留着。 */
  readonly update?: InvestUpdateFace;
  /** 用尚未保存的代理草稿测一次出站;网络失败会 reject。 */
  readonly testProxy?: (proxy: { readonly enabled: boolean; readonly url: string }) => Promise<ProxyTestResult>;
  /** 交易运行时；没有时交易账户页只显示不可用。 */
  readonly trading?: TradingApi;
  /** provider 配置客户端；缺省取壳上的那个。 */
  readonly providerConfigs?: ProviderConfigApi;
  /** 运行状态客户端（N 个源/M 运行中/需配置/失败）；缺省不画状态只画清单。 */
  readonly providerStatus?: ProviderStatusApi;
  /** provider 注册的自定义配置面板。 */
  readonly providerPanels?: readonly ProviderConfigPanel[];
  /** 打开时选中的 tab;缺省通用。 */
  readonly initialTab?: SettingsTabId;
  /** 插件版本(构建注入)。 */
  readonly version: string;
  /** 构建时间戳(构建注入)。 */
  readonly build: string;
}

/**
 * 数据源偏好对话框。
 * @param props - 见 {@link PreferencesDialogProps}。
 * @returns 由宿主 `Modal` 承载的对话框。
 */
export function PreferencesDialog({
  t,
  settings,
  error,
  onRetry,
  onClose,
  onSave,
  update: updateFace,
  testProxy,
  trading,
  providerConfigs,
  providerPanels,
  initialTab,
  version,
  build,
}: PreferencesDialogProps): ReactElement {
  const [tab, setTab] = useState<TabId>(initialTab ?? 'general');
  /**
   * 手机上停在列表页还是内容页。**不按宽度初始化**:未知宽度时两页都在 DOM 里,
   * 由 CSS 决定画哪个;显式指定了分区就落在内容页,没指定就先看列表。
   */
  const [view, setView] = useState<View>(initialTab === undefined ? 'index' : 'panel');
  useEffect(() => {
    /* 条件渲染:挂载即「用户打开了设置」。只在打开时报一次,tab 切换不报。 */
    reportToHost('ui.settings.open', { tab: initialTab ?? 'general' });
  }, []);
  /*
   * 上一次成功保存的设置。用 ref 而不是 `settings` prop:自动保存会在父级刷新
   * 之前连续发生,拿 prop 比会把同一项重复报成两次变更。
   */
  const savedSettingsRef = useRef<InvestSettings | undefined>(settings);
  useEffect(() => {
    if (settings !== undefined) savedSettingsRef.current = settings;
  }, [settings]);
  const reportSettingChanges = (before: InvestSettings, after: InvestSettings): void => {
    for (const field of changedSettingFields(before, after)) {
      reportToHost('ui.settings.change', { field });
    }
  };
  const [draft, setDraft] = useState<InvestSettings | undefined>(settings);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [channelOpen, setChannelOpen] = useState(false);
  /*
   * 更新状态是**共享**的:首页头像右边那个按钮看的是同一份 store。这里只负责
   * 设置页的画法(两行版本、强制检查、内联确认),不自己另存一份。
   */
  const updateView = useSyncExternalStore(
    useCallback((listener: () => void) => updateFace?.subscribe(listener) ?? (() => { /* 没有更新面 */ }), [updateFace]),
    useCallback(() => updateFace?.getSnapshot() ?? EMPTY_UPDATE_STATE, [updateFace]),
    useCallback(() => updateFace?.getSnapshot() ?? EMPTY_UPDATE_STATE, [updateFace]),
  );
  const [proxyTest, setProxyTest] = useState<
    | { readonly kind: 'idle' }
    | { readonly kind: 'testing' }
    | { readonly kind: 'done'; readonly result: ProxyTestResult }
    | { readonly kind: 'failed'; readonly message: string }
  >({ kind: 'idle' });
  const firstControl = useRef<HTMLButtonElement | null>(null);
  /** 手机页面栏的标题:内容页要让屏幕阅读器读出「现在在哪个分区」。 */
  const headTitle = useRef<HTMLHeadingElement | null>(null);
  /** 内容页的滚动容器。换分区要回到顶部,否则新分区从上一页的滚动位置开始。 */
  const body = useRef<HTMLDivElement | null>(null);
  /** 按分区存页签按钮:返回列表时把焦点放回「刚离开的那个分区」。 */
  const tabButtons = useRef(new Map<TabId, HTMLButtonElement>());
  const firstRender = useRef(true);
  // 重新读取成功后把草稿换成宿主给的那份(失败时不会走到这里)。
  useEffect(() => { setDraft(settings); }, [settings]);

  /*
   * 打开即聚焦第一个控件(键盘用户不必先 Tab 一圈才能离开 Esc 之外的路径)。
   * 手机的内容页把列表藏起来了,那个页签此时不可聚焦;页面栏标题只在窄容器里可见,
   * 所以在桌面上这一步是空操作、焦点仍落在页签上,而手机上轮到标题接住焦点。
   */
  useEffect(() => {
    headTitle.current?.focus();
    firstControl.current?.focus();
  }, []);

  /* 两级页面切换后,原来拿着焦点的控件会被 CSS 藏掉(列表页藏内容、内容页藏列表)。
   * 焦点跟着可见的那一侧走:内容页落到标题上(读屏会念出分区名),返回列表时落回
   * 刚才那个分区。桌面端这两个落点都不显示,focus() 是空操作 —— 焦点留在用户点的控件上。 */
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (view === 'index') tabButtons.current.get(tab)?.focus();
    else headTitle.current?.focus();
  }, [view, tab]);

  /* 换一个分区就从顶部开始读。写 scrollTop 而不是 scrollTo:jsdom 没有后者。 */
  useEffect(() => {
    if (view === 'panel' && body.current !== null) body.current.scrollTop = 0;
  }, [view, tab]);

  /** 进入一个分区(手机上是「点一行」;桌面上就是切页签)。 */
  const openTab = (id: TabId): void => {
    setTab(id);
    setView('panel');
  };

  /**
   * 开关类改动立即落盘(对齐 dsh-git 的偏好行为:开关不是草稿,改了就生效)。
   * 文本框仍然留在草稿里,由底部「保存」统一提交;否则每敲一个字符就发一次 PUT。
   */
  const autoSave = async (next: InvestSettings): Promise<void> => {
    setDraft(next);
    if (saving) return;
    setSaving(true);
    setSaveError(undefined);
    try {
      const saved = await onSave(next);
      const before = savedSettingsRef.current;
      if (before !== undefined) reportSettingChanges(before, saved);
      savedSettingsRef.current = saved;
      setDraft(saved);
    } catch (failure) {
      setSaveError(t('prefs.saveFailed', { message: describeError(failure) }));
    } finally {
      setSaving(false);
    }
  };

  /** 保存前的表单校验:返回一句错误,或 undefined。 */
  const invalidOf = (candidate: InvestSettings): string | undefined => {
    if (candidate.proxy.enabled && !isHttpUrl(candidate.proxy.url)) {
      return t('prefs.invalidProxy');
    }
    return undefined;
  };

  /** 保存:先本地校验,再交给页面(PUT + 切换图表)。 */
  const save = async (): Promise<void> => {
    if (draft === undefined || saving) return;
    const invalid = invalidOf(draft);
    if (invalid !== undefined) {
      setSaveError(invalid);
      return;
    }
    setSaving(true);
    setSaveError(undefined);
    try {
      const saved = await onSave(draft);
      const before = savedSettingsRef.current;
      if (before !== undefined) reportSettingChanges(before, saved);
      savedSettingsRef.current = saved;
      onClose();
    } catch (failure) {
      setSaveError(t('prefs.saveFailed', { message: describeError(failure) }));
    } finally {
      setSaving(false);
    }
  };

  /** 每个子页面的标题区。dialog 本身没有标题,页面自己回答「这一页是什么」。 */
  const sectionHead = (title: string, description?: string): ReactElement => (
    <header className="dsh-invest-dialog-section-head">
      <h3 className="dsh-invest-dialog-section-title">{title}</h3>
      {description === undefined ? null : <p className="dsh-invest-dialog-section-desc">{description}</p>}
    </header>
  );

  /** 回放页:速度、自动播放与 Vela 自带的水印。 */
  const replayPanel = (current: InvestSettings): ReactElement => (
    <div className="dsh-invest-dialog-panel">
      {sectionHead(t('prefs.tab.replay'), t('prefs.replay.desc'))}
      <div className="dsh-invest-dialog-card">
        <label className="dsh-invest-dialog-field">
          <span>{t('prefs.replay.speed')}</span>
          <select
            className="dsh-invest-dialog-input"
            value={current.replay.intervalMs}
            onChange={(event) => {
              const intervalMs = Number(event.currentTarget.value);
              setDraft({ ...current, replay: { ...current.replay, intervalMs } });
            }}
          >
            <option value={500}>{t('prefs.replay.speedFast')}</option>
            <option value={1000}>{t('prefs.replay.speedNormal')}</option>
            <option value={2000}>{t('prefs.replay.speedSlow')}</option>
          </select>
        </label>
        <p className="dsh-invest-dialog-hint">{t('prefs.replay.hint')}</p>
        <label className="dsh-invest-dialog-toggle-row">
          <span className="dsh-invest-dialog-toggle-copy">
            <span className="dsh-invest-dialog-toggle-title">{t('prefs.replay.autoPlay')}</span>
            <span className="dsh-invest-dialog-toggle-desc">{t('prefs.replay.autoPlayDesc')}</span>
          </span>
          <input
            type="checkbox"
            className="dsh-invest-dialog-switch"
            checked={current.replay.autoPlay}
            onChange={(event) => {
              const autoPlay = event.currentTarget.checked;
              setDraft({ ...current, replay: { ...current.replay, autoPlay } });
            }}
          />
        </label>
        <label className="dsh-invest-dialog-toggle-row">
          <span className="dsh-invest-dialog-toggle-copy">
            <span className="dsh-invest-dialog-toggle-title">{t('prefs.replay.watermark')}</span>
            <span className="dsh-invest-dialog-toggle-desc">{t('prefs.replay.watermarkDesc')}</span>
          </span>
          <input
            type="checkbox"
            className="dsh-invest-dialog-switch"
            checked={current.replay.watermark}
            onChange={(event) => {
              const watermark = event.currentTarget.checked;
              setDraft({ ...current, replay: { ...current.replay, watermark } });
            }}
          />
        </label>
      </div>
    </div>
  );

  /** 通用页:紧凑布局、语言说明与恢复默认。 */
  const generalPanel = (current: InvestSettings): ReactElement => (
    <div className="dsh-invest-dialog-panel">
      {sectionHead(t('prefs.tab.general'), t('prefs.general.desc'))}
      <div className="dsh-invest-dialog-card">
        <label className="dsh-invest-dialog-toggle-row">
          <span className="dsh-invest-dialog-toggle-copy">
            <span className="dsh-invest-dialog-toggle-title">{t('prefs.general.compact')}</span>
            <span className="dsh-invest-dialog-toggle-desc">{t('prefs.general.compactDesc')}</span>
          </span>
          <input
            type="checkbox"
            className="dsh-invest-dialog-switch"
            checked={current.general.compact}
            onChange={(event) => {
              const compact = event.currentTarget.checked;
              setDraft({ ...current, general: { ...current.general, compact } });
            }}
          />
        </label>
      </div>
      <div className="dsh-invest-dialog-note-card">
        <span className="dsh-invest-dialog-note-title">{t('prefs.general.language')}</span>
        <p className="dsh-invest-dialog-hint">{t('prefs.general.languageHint')}</p>
      </div>
      <div className="dsh-invest-dialog-actions">
        <button
          type="button"
          className="dsh-invest-dialog-button"
          onClick={() => { setDraft(DEFAULT_SETTINGS); }}
        >
          {t('prefs.general.reset')}
        </button>
      </div>
    </div>
  );

  /**
   * 用**草稿里的**代理测一次出站。
   *
   * 不先保存再测:用户点了「测试」却发现配置被写进磁盘、或者一次失败的测试把
   * 原来的代理改掉了,都会让人不再相信这个按钮。
   */
  const runProxyTest = async (proxy: { enabled: boolean; url: string }): Promise<void> => {
    if (testProxy === undefined) return;
    if (!isHttpUrl(proxy.url.trim())) {
      setProxyTest({ kind: 'failed', message: t('prefs.proxy.testInvalid') });
      return;
    }
    setProxyTest({ kind: 'testing' });
    try {
      const result = await testProxy({ enabled: true, url: proxy.url.trim() });
      setProxyTest({ kind: 'done', result });
    } catch (failure) {
      setProxyTest({ kind: 'failed', message: describeError(failure) });
    }
  };

  /** 代理页。 */
  const proxyPanel = (current: InvestSettings): ReactElement => {
    /*
     * 哪些源覆盖了全局代理。它把「代理页只管全局」这句解释变成一份可核对的清单:
     * 用户不必逐个打开数据源卡才知道为什么某条请求没走代理。
     */
    const overrides = [
      ...current.builtins.map((provider) => ({ label: provider.label, proxy: provider.proxy })),
      ...current.custom.map((provider) => ({ label: provider.label, proxy: provider.proxy })),
      ...current.exchangeSources.map((provider) => ({ label: provider.label, proxy: provider.proxy })),
    ].filter((provider) => provider.proxy.mode !== 'global');
    return (
      <div className="dsh-invest-dialog-panel">
        {sectionHead(t('prefs.tab.proxy'), t('prefs.proxy.desc'))}
        <div className="dsh-invest-dialog-card">
          <label className="dsh-invest-dialog-toggle-row">
            <span className="dsh-invest-dialog-toggle-copy">
              <span className="dsh-invest-dialog-toggle-title">{t('prefs.proxy.enabled')}</span>
              <span className="dsh-invest-dialog-toggle-desc">{t('prefs.proxy.enabledDesc')}</span>
            </span>
            <input
              type="checkbox"
              className="dsh-invest-dialog-switch"
              checked={current.proxy.enabled}
              onChange={(event) => {
                const enabled = event.currentTarget.checked;
                void autoSave({ ...current, proxy: { ...current.proxy, enabled } });
              }}
            />
          </label>
          <label className="dsh-invest-dialog-field">
            <span>{t('prefs.proxy.url')}</span>
            <input
              data-testid="proxy-url"
              className="dsh-invest-dialog-input"
              value={current.proxy.url}
              placeholder="http://127.0.0.1:7890"
              spellCheck={false}
              onChange={(event) => {
                const url = event.currentTarget.value;
                setDraft({ ...current, proxy: { ...current.proxy, url } });
                setProxyTest({ kind: 'idle' });
              }}
            />
          </label>
          <div className="dsh-invest-proxy-test-row">
            <button
              data-testid="proxy-test"
              type="button"
              className="dsh-invest-dialog-button"
              disabled={testProxy === undefined || proxyTest.kind === 'testing' || current.proxy.url.trim() === ''}
              onClick={() => { void runProxyTest({ enabled: current.proxy.enabled, url: current.proxy.url }); }}
            >
              {proxyTest.kind === 'testing' ? t('prefs.proxy.testing') : t('prefs.proxy.test')}
            </button>
            <span
              className="dsh-invest-proxy-test-status"
              data-kind={proxyTest.kind === 'done' ? (proxyTest.result.ok ? 'ok' : 'failed') : proxyTest.kind}
            >
              {proxyTest.kind === 'idle' ? t('prefs.proxy.testIdle') : null}
              {proxyTest.kind === 'testing' ? t('prefs.proxy.testingHint') : null}
              {proxyTest.kind === 'done' && proxyTest.result.ok
                ? t('prefs.proxy.testOk', { ms: proxyTest.result.latencyMs, target: proxyTest.result.target })
                : null}
              {proxyTest.kind === 'done' && !proxyTest.result.ok
                ? t('prefs.proxy.testFailed', { message: proxyTest.result.message ?? `HTTP ${proxyTest.result.status ?? '?'}` })
                : null}
              {proxyTest.kind === 'failed' ? t('prefs.proxy.testFailed', { message: proxyTest.message }) : null}
            </span>
          </div>
          <p className="dsh-invest-dialog-hint">{t('prefs.proxy.hint')}</p>
        </div>
        <div className="dsh-invest-dialog-note-card">
          <span className="dsh-invest-dialog-note-title">{t('prefs.proxy.scopeTitle')}</span>
          <p className="dsh-invest-dialog-hint">{t('prefs.proxy.scope')}</p>
          <p className="dsh-invest-dialog-hint">{t('prefs.proxy.socks')}</p>
        </div>
        {overrides.length === 0 ? null : (
          <div className="dsh-invest-dialog-note-card">
            <span className="dsh-invest-dialog-note-title">{t('prefs.proxy.overrideTitle')}</span>
            <ul className="dsh-invest-proxy-overrides">
              {overrides.map((provider) => (
                <li key={provider.label}>
                  <span>{provider.label}</span>
                  <span className="dsh-invest-dialog-kind">
                    {provider.proxy.mode === 'none' ? t('prefs.data.proxyNone') : `${t('prefs.data.proxyCustom')} · ${provider.proxy.url}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  };

  /**
   * 交易所操作写回了设置：把权威的 `exchanges` / `exchangeSources` 换进草稿，
   * 避免对话框里还留着一份过期列表。
   */
  const applyExchangeCards = (cards: {
    readonly exchanges: readonly ExchangeConnectionSettings[];
    readonly exchangeSources: readonly ExchangeSourceSettings[];
  }): void => {
    setDraft((current) => current === undefined ? current : {
      ...current,
      exchanges: [...cards.exchanges],
      exchangeSources: [...cards.exchangeSources],
    });
  };

  /**
   * 提供商配置页：全局的行情 / 数据 Key。只画已配置项，未配置的（CCXT 几百个）
   * 走选择器，所以不会一次渲染几百张卡。
   * @returns 面板。
   */
  const providersPanel = (): ReactElement => (
    <div className="dsh-invest-dialog-panel">
      {sectionHead(t('prefs.tab.providers'), t('prefs.providers.desc'))}
      <ProviderSettings
        t={t}
        {...(providerConfigs === undefined ? {} : { api: providerConfigs })}
        {...(providerPanels === undefined ? {} : { panels: providerPanels })}
      />
    </div>
  );

  /**
   * 关于页的更新区。同一份 store 驱动首页那个按钮,这里只换画法:
   * 强制检查(`force` 绕过 24h)+ 两行版本 + 行内确认,不再叠第二层弹窗。
   */
  const aboutUpdate = (): ReactElement => {
    if (updateFace === undefined) {
      return <p className="dsh-invest-dialog-hint">{t('prefs.about.updateUnavailable')}</p>;
    }
    const check = updateView.check?.check;
    const bundle = check !== undefined && check.state !== 'unavailable' && check.state !== 'error'
      ? check.bundle
      : undefined;
    const available = check?.state === 'available' ? check : undefined;
    const candidate = updateView.channel === 'next';
    const busy = updateView.phase === 'checking' || updateView.phase === 'updating' || updateView.channelSwitching;
    const canRetry = updateView.phase === 'failed' && available !== undefined && updateView.allowed;
    const status = ((): ReactElement | null => {
      switch (updateView.phase) {
        case 'checking':
          return <p className="dsh-invest-dialog-hint">{t('prefs.about.checking')}</p>;
        case 'up-to-date':
          return (
            <p className="dsh-invest-dialog-hint">
              {t('prefs.about.upToDate', { current: bundle?.installed ?? '' })}
            </p>
          );
        case 'available': {
          if (available === undefined) return null;
          if (!updateView.allowed) return <p className="dsh-invest-dialog-hint">{t('prefs.about.updatePermission')}</p>;
          if (!confirming) {
            return (
              <div className="dsh-invest-dialog-actions">
                <button type="button" className="dsh-invest-dialog-button" onClick={() => { setConfirming(true); }}>
                  {t(candidate ? 'prefs.about.updateNowNext' : 'prefs.about.updateNow', { version: available.latest })}
                </button>
              </div>
            );
          }
          return (
            <div className="dsh-invest-dialog-update-confirm">
              <p className="dsh-invest-dialog-hint">
                {t(candidate ? 'prefs.about.updateConfirmNext' : 'prefs.about.updateConfirm', { from: available.bundle.installed, to: available.latest })}
              </p>
              <div className="dsh-invest-dialog-actions">
                <button type="button" className="dsh-invest-dialog-button" onClick={() => { setConfirming(false); }}>
                  {t('prefs.about.updateCancel')}
                </button>
                <button
                  type="button"
                  className="dsh-invest-dialog-button"
                  onClick={() => { setConfirming(false); void updateFace.start(); }}
                >
                  {t('prefs.about.updateConfirmAction')}
                </button>
              </div>
            </div>
          );
        }
        case 'blocked':
          return (
            <p className="dsh-invest-dialog-hint">
              {check?.state === 'blocked' && check.required !== undefined
                ? t('prefs.about.blocked', { latest: check.latest, required: check.required })
                : t('prefs.about.blockedNoRequirement', { latest: check?.state === 'blocked' ? check.latest : '' })}
            </p>
          );
        case 'unavailable': {
          const reason = check?.state === 'unavailable' ? check.reason : 'host';
          return (
            <p className="dsh-invest-dialog-hint">
              {t(reason === 'install'
                ? 'prefs.about.updateInstall'
                : reason === 'missing' ? 'prefs.about.updateMissing' : 'prefs.about.updateHost')}
            </p>
          );
        }
        case 'error':
          return <p className="dsh-invest-dialog-error">{t('prefs.about.failed', { message: updateView.failure ?? '' })}</p>;
        case 'updating':
          return <p className="dsh-invest-dialog-hint">{t(stepKeyOf(updateView.step))}</p>;
        case 'restart-required':
          return (
            <p className="dsh-invest-dialog-hint">
              {t('prefs.about.restart', { version: updateView.receipt?.to ?? bundle?.installed ?? '' })}
            </p>
          );
        case 'failed':
          return <p className="dsh-invest-dialog-error">{t('prefs.about.failed', { message: updateView.failure ?? '' })}</p>;
        default:
          return null;
      }
    })();
    return (
      <div className="dsh-invest-dialog-update">
        <div className="dsh-invest-dialog-actions">
          <button
            type="button"
            className="dsh-invest-dialog-button"
            disabled={busy}
            onClick={() => { void updateFace.check({ force: true }); }}
          >
            {busy ? t('prefs.about.checking') : t('prefs.about.check')}
          </button>
          {canRetry ? (
            <button type="button" className="dsh-invest-dialog-button" onClick={() => { void updateFace.start(); }}>
              {t('prefs.about.retryUpdate')}
            </button>
          ) : null}
        </div>
        {status}
      </div>
    );
  };

  /**
   * 更新通道那一行。形态照宿主的桌面渠道设置:一行 `role="group"` + `Menu`。
   * 选项直接写 npm dist-tag,不再另起「正式版 / 预览版」这类要二次翻译的说法 ——
   * 界面上的字必须能直接和 `npm dist-tag ls` 对上。
   */
  const aboutChannel = (): ReactElement | null => {
    if (updateFace === undefined) return null;
    const channel = updateView.channel;
    const busy = updateView.channelSwitching || updateView.phase === 'updating';
    return (
      <div className="dsh-invest-dialog-channel" role="group" aria-label={t('prefs.about.channel')}>
        <div className="dsh-invest-dialog-channel-copy">
          <span className="dsh-invest-dialog-channel-title">{t('prefs.about.channel')}</span>
          {updateView.channelFailure === undefined ? null : (
            <span className="dsh-invest-dialog-error" role="alert">{t('prefs.about.channelFailed')}</span>
          )}
        </div>
        <Menu
          open={channelOpen}
          onClose={() => { setChannelOpen(false); }}
          align="end"
          portal
          selectedId={channel}
          items={[{ id: 'latest', label: 'latest' }, { id: 'next', label: 'next' }]}
          onSelect={(id) => {
            setChannelOpen(false);
            if (id !== channel) void updateFace.setChannel(id as UpdateChannel);
          }}
          anchor={(
            <button
              type="button"
              className="dsh-invest-dialog-button"
              disabled={!updateView.channelWritable || busy}
              aria-busy={busy}
              aria-haspopup="menu"
              aria-expanded={channelOpen}
              aria-label={t('prefs.about.channel')}
              onClick={() => { setChannelOpen((open) => !open); }}
            >
              {busy ? t('prefs.about.channelBusy') : channel}
              <IconChevronDownOutlineRegular size={12} />
            </button>
          )}
        />
      </div>
    );
  };

  /** 关于页。 */
  const aboutPanel = (): ReactElement => {
    const check = updateView.check?.check;
    const aboutBundle = check !== undefined && check.state !== 'unavailable' && check.state !== 'error'
      ? check.bundle
      : undefined;
    return (
    <div className="dsh-invest-dialog-panel">
      {sectionHead(t('prefs.tab.about'), t('prefs.about.desc'))}
      <div className="dsh-invest-dialog-hero">
        <div className="dsh-invest-dialog-hero-mark">INV</div>
        <div className="dsh-invest-dialog-hero-copy">
          <span className="dsh-invest-dialog-hero-name">dsh-invest</span>
          <span className="dsh-invest-dialog-hero-version">v{version}</span>
        </div>
      </div>
      {aboutChannel()}
      <dl className="dsh-invest-dialog-meta">
        <div className="dsh-invest-dialog-meta-row">
          <dt>{t('prefs.about.version')}</dt>
          <dd>v{version}</dd>
        </div>
        {aboutBundle === undefined ? null : (
          <div className="dsh-invest-dialog-meta-row">
            <dt>{t('prefs.about.bundle')}</dt>
            <dd>{resolveUpdateTitle(aboutBundle.title, aboutBundle.name, t.locale)}</dd>
          </div>
        )}
        {aboutBundle === undefined ? null : (
          <div className="dsh-invest-dialog-meta-row">
            <dt>{t('prefs.about.bundleVersion')}</dt>
            <dd>v{aboutBundle.installed}</dd>
          </div>
        )}
        <div className="dsh-invest-dialog-meta-row">
          <dt>{t('prefs.about.build')}</dt>
          <dd>{build}</dd>
        </div>
        <div className="dsh-invest-dialog-meta-row">
          <dt>{t('prefs.about.license')}</dt>
          <dd><a className="dsh-invest-dialog-link" href={PLUGIN_LICENSE_URL} target="_blank" rel="noreferrer">{PLUGIN_LICENSE}</a></dd>
        </div>
        <div className="dsh-invest-dialog-meta-row">
          <dt>{t('prefs.about.settingsFile')}</dt>
          <dd><code className="dsh-invest-dialog-provider-code">.dsh/invest/settings.json</code></dd>
        </div>
        <div className="dsh-invest-dialog-meta-row">
          <dt>{t('prefs.about.author')}</dt>
          <dd><a className="dsh-invest-dialog-link" href={PLUGIN_AUTHOR.url} target="_blank" rel="noreferrer">{PLUGIN_AUTHOR.name}</a></dd>
        </div>
      </dl>
      <p className="dsh-invest-dialog-links">
        <a className="dsh-invest-dialog-link" href={PLUGIN_RELEASES} target="_blank" rel="noreferrer">{t('prefs.about.release')}</a>
        <a className="dsh-invest-dialog-link" href={PLUGIN_HOME} target="_blank" rel="noreferrer">{t('prefs.about.website')}</a>
        <a className="dsh-invest-dialog-link" href={PLUGIN_GITHUB} target="_blank" rel="noreferrer">{t('prefs.about.github')}</a>
        <a className="dsh-invest-dialog-link" href={PLUGIN_CHANGELOG} target="_blank" rel="noreferrer">{t('prefs.about.changelog')}</a>
        <a className="dsh-invest-dialog-link" href={PLUGIN_ISSUES} target="_blank" rel="noreferrer">{t('prefs.about.issues')}</a>
      </p>
      {aboutUpdate()}
    </div>
    );
  };

  /**
   * 连接成功后，看该 provider 的全局数据 Key 是否还空着。
   *
   * 只读 provider 配置的脱敏视图：已配置就不提示（不覆盖用户已有的默认值），
   * 没配置才把这次填进去的 secret 原样建议过去。
   */
  const suggestGlobalKey = async (event: ExchangeConnectedEvent): Promise<GlobalKeySuggestion | undefined> => {
    // 测试网的 Key 不是行情/数据 Key，不往全局配置里搬。
    if (event.mode !== 'live') return undefined;
    if (providerConfigs === undefined || event.dataProviderId === undefined) return undefined;
    if (Object.keys(event.credentials).length === 0) return undefined;
    try {
      const list = await providerConfigs.list();
      const view = list.providers.find((provider) => provider.id === event.dataProviderId);
      if (view === undefined || view.configured) return undefined;
      const values: Record<string, string> = {};
      for (const field of view.fields) {
        if (field.kind !== 'secret') continue;
        const value = event.credentials[field.key];
        if (value !== undefined && value !== '') values[field.key] = value;
      }
      if (Object.keys(values).length === 0) return undefined;
      return { providerId: view.id, label: view.label, values };
    } catch {
      // 读不到全局配置只是没有这条建议，连接本身已经建成。
      return undefined;
    }
  };

  const applyGlobalKey = async (suggestion: GlobalKeySuggestion): Promise<void> => {
    if (providerConfigs === undefined) return;
    await providerConfigs.write(suggestion.providerId, suggestion.values);
  };

  const tradingPanel = (
    <div className="dsh-invest-dialog-panel">
      {sectionHead(t('prefs.tab.trading'), t('prefs.trading.desc'))}
      <ExchangeConnections
        t={t}
        {...(trading === undefined ? {} : { api: trading })}
        onCardsChanged={applyExchangeCards}
        suggestGlobalKey={suggestGlobalKey}
        applyGlobalKey={applyGlobalKey}
      />
    </div>
  );

  const panel = draft === undefined
    ? undefined
    : tab === 'general'
      ? generalPanel(draft)
      : tab === 'replay'
      ? replayPanel(draft)
      : tab === 'proxy'
      ? proxyPanel(draft)
      : tab === 'providers'
        ? providersPanel()
        : tab === 'trading'
          ? tradingPanel
          : aboutPanel();

  /*
   * 还没读到设置时列表是空的(没有分区可点),手机上必须先把内容页画出来,
   * 否则「正在读取 / 重试」会被列表页挡掉 —— 那正是数据态约定不允许的永恒空屏。
   */
  const shown: View = draft === undefined ? 'panel' : view;
  const headText = t(
    shown === 'index'
      ? 'prefs.title'
      : (TABS.find((entry) => entry.id === tab)?.label ?? 'prefs.title'),
  );

  return (
    <Modal
      open
      headless
      title={t('prefs.title')}
      onClose={onClose}
      className="dsh-invest-dialog"
    >
        {/*
         * 页面栏。桌面上它是右上角那颗关闭按钮(标题与返回藏起来),手机上它是
         * 整条:返回 / 分区名 / 关闭。
         */}
        <header className="dsh-invest-dialog-head">
          {shown === 'panel' ? (
            <button
              type="button"
              className="dsh-invest-dialog-back"
              aria-label={t('prefs.back')}
              onClick={() => { setView('index'); }}
            >
              <ChevronLeft size={20} strokeWidth={1.8} aria-hidden="true" />
            </button>
          ) : null}
          <h2 className="dsh-invest-dialog-head-title" tabIndex={-1} ref={headTitle}>{headText}</h2>
          <button
            type="button"
            className="dsh-invest-dialog-close"
            aria-label={t('prefs.close')}
            onClick={onClose}
          >
            <X size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </header>
        <div className="dsh-invest-dialog-layout" data-view={shown}>
          <aside className="dsh-invest-dialog-sidebar">
            {draft === undefined ? null : (
              <div
                className="dsh-invest-dialog-tabs"
                role="tablist"
                aria-label={t('prefs.tabs')}
                aria-orientation="vertical"
              >
                {TABS.map((entry, index) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="tab"
                    className="dsh-invest-dialog-tab"
                    aria-selected={tab === entry.id}
                    data-active={tab === entry.id}
                    ref={(element) => {
                      if (element === null) tabButtons.current.delete(entry.id);
                      else tabButtons.current.set(entry.id, element);
                      if (index === 0) firstControl.current = element;
                    }}
                    onClick={() => { openTab(entry.id); }}
                  >
                    <entry.Icon className="dsh-invest-dialog-tab-icon" size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>{t(entry.label)}</span>
                    <ChevronRight
                      className="dsh-invest-dialog-tab-chevron"
                      size={16}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
            )}
          </aside>
          <section className="dsh-invest-dialog-main">
            {draft === undefined ? (
              <div className="dsh-invest-dialog-state">
                <p className="dsh-invest-dialog-hint">
                  {error === undefined ? t('prefs.loading') : t('prefs.loadFailed', { message: error })}
                </p>
                <div className="dsh-invest-dialog-actions">
                  <button type="button" className="dsh-invest-dialog-button" onClick={onRetry}>
                    {t('prefs.retry')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="dsh-invest-dialog-body" ref={body}>
                {panel}
                {saveError === undefined ? null : <p className="dsh-invest-dialog-error">{saveError}</p>}
              </div>
            )}
          </section>
        </div>
        {draft === undefined || tab === 'trading' || tab === 'providers' ? null : (
          <div className="dsh-invest-dialog-footer">
            <button type="button" className="dsh-invest-dialog-button" onClick={onClose}>
              {t('prefs.cancel')}
            </button>
            <button
              type="button"
              className="dsh-invest-dialog-button dsh-invest-dialog-primary"
              disabled={saving}
              onClick={() => { void save(); }}
            >
              {saving ? t('prefs.saving') : t('prefs.save')}
            </button>
          </div>
        )}
    </Modal>
  );
}
