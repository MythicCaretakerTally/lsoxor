// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Plugins 页里的偏好卡片(席位 `plugins.bundle.config`,按命名空间 keyed)。
 *
 * ## 两组控件都用宿主原语
 *
 * 枚举偏好是宿主 `Menu` 的下拉(触发按钮用宿主 `Button`,箭头用宿主的 chevron
 * 图标),布尔偏好是宿主 `Switch`。都在
 * `@deepseek-ai/dsh-client-ui-primitives` 里 —— 它本来就在依赖里(见
 * COMPATIBILITY.md §1)。宿主没有 listbox / select 原语;原生 `<select>` 在
 * macOS 上是一颗系统样式的按钮,和卡片其余控件不是同一套观感,而 `Menu` 的
 * `selectedId` 正好把当前取值标在菜单里。
 * @module dsh-invest/client/components/settings-card
 */

import { createElement, useCallback, useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import {
  Button,
  IconChevronDownOutlineRegular,
  Menu,
  Modal,
  Switch,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { NAMESPACE } from '../constants.ts';
import type { LocaleSource } from '../locale-source.ts';
import { useInvestSettings, type InvestSettingsStore } from '../settings.ts';
import { useInvestKit } from '../viewkit.ts';
import { currentInvestService } from '../invest/current.ts';
import { createOnboardingApi } from '../onboarding-api.ts';
import { getShell } from '../shell.ts';
import { describeError } from '../../shared/errors.ts';
import type { SettingsApi } from '../settings-api.ts';
import { isHttpUrl, type InvestSettings } from '../../shared/settings.ts';
import type { ProxyTestResult } from '../../host/feed/egress.ts';
import type { Translate } from '../i18n.ts';
import type { InvestUpdateFace } from '../update/types.ts';
import type { UpdateChannel } from '../../shared/update.ts';
import {
  ONBOARDING_GOALS,
  ONBOARDING_MARKETS,
  type InvestmentProfile,
  type OnboardingGoal,
  type OnboardingMarket,
} from '../../shared/onboarding.ts';

/** 一行枚举偏好的入参:值是字符串字面量联合。 */
interface PrefChoiceProps<Value extends string> {
  label: string;
  hint?: string;
  value: Value;
  options: readonly { readonly value: Value; readonly label: string }[];
  disabled: boolean;
  onChange: (next: Value) => void;
  testId?: string;
}

/**
 * 一行偏好:标签 + 下拉 + 说明。
 *
 * 触发按钮的可访问名称带上**当前取值**(`<设置名>:<当前值>`):按钮上只画着
 * 「先问我」,离开这一行之后那两个字说明不了它在改什么设置。
 * @param props - 见 {@link PrefChoiceProps}。
 * @returns 行节点。
 */
function PrefChoice<Value extends string>(props: PrefChoiceProps<Value>): ReactElement {
  const [open, setOpen] = useState(false);
  const current = props.options.find((option) => option.value === props.value);
  return (
    <div className="dsh-invest-pref-row" {...(props.testId === undefined ? {} : { 'data-testid': props.testId })}>
      <div className="dsh-invest-pref-copy">
        <strong>{props.label}</strong>
        {props.hint === undefined || props.hint === '' ? null : <small>{props.hint}</small>}
      </div>
      <div className="dsh-invest-pref-control">
      <Menu
        open={open}
        onClose={() => { setOpen(false); }}
        align="end"
        // portal:卡片所在滚动容器会裁掉 in-place 的弹层。
        portal
        items={props.options.map((option) => ({ id: option.value, label: option.label }))}
        selectedId={props.value}
        onSelect={(id) => {
          setOpen(false);
          if (id !== props.value) props.onChange(id as Value);
        }}
        anchor={(
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="dsh-invest-settings-menu"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`${props.label}:${current?.label ?? props.value}`}
            disabled={props.disabled}
            onClick={() => { setOpen((value) => !value); }}
          >
            {current?.label ?? props.value}
            {createElement(IconChevronDownOutlineRegular, { size: 12 })}
          </Button>
        )}
      />
      </div>
    </div>
  );
}

/** 一行布尔偏好的入参。 */
interface PrefToggleProps {
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
  testId?: string;
}

/**
 * 一行偏好:标签 + 开关 + 说明。
 *
 * 可访问名称由开关自己的 `label` 承担(原语把它放在 `aria-label` 上);说明是同一
 * 行里的可见文本 —— 原语的公开面没有 `aria-describedby` 口子,不去为一句说明
 * 发明第二套包法。
 * @param props - 见 {@link PrefToggleProps}。
 * @returns 行节点。
 */
function PrefToggle(props: PrefToggleProps): ReactElement {
  return (
    <div className="dsh-invest-pref-row" {...(props.testId === undefined ? {} : { 'data-testid': props.testId })}>
      <div className="dsh-invest-pref-copy">
        <strong>{props.label}</strong>
        {props.hint === undefined || props.hint === '' ? null : <small>{props.hint}</small>}
      </div>
      <div className="dsh-invest-pref-control">
        <Switch
          checked={props.checked}
          onChange={props.onChange}
          label={props.label}
          disabled={props.disabled}
        />
      </div>
    </div>
  );
}

/**
 * 造出偏好卡片组件。
 *
 * `t` 从同一个 {@link useInvestKit} 取,而不是从宿主席位 props 里取:席位 props
 * 的形状归宿主所有,闭包让我们只依赖自己拥有的东西。注册时仍然声明
 * `locale: NAMESPACE`,这样字典晚到时框架会通知这个席位重渲染。
 * @param settings - 偏好 store。
 * @param localeSource - 语言面持有者。
 * @returns 无入参的卡片组件;命名空间未被服务时返回 null。
 */
/** 画像读取的三态。 */
type ProfileState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly profile: InvestmentProfile }
  | { readonly kind: 'none' }
  | { readonly kind: 'error' };

/**
 * 设置页里的投资画像卡片：把引导问卷的产物摆出来，并能一键按画像重新配置。
 *
 * 只读展示：字段的修改走 agent（重新引导会按画像补缺），避免在设置页里再养一套
 * 与 skill 并行的问卷。
 * @param props - 翻译函数。
 * @returns 卡片内容。
 */
function ProfileCard({ t }: { readonly t: (key: string) => string }): ReactElement {
  const [state, setState] = useState<ProfileState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<{ markets: OnboardingMarket[]; goal: OnboardingGoal } | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>(undefined);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    void createOnboardingApi().read()
      .then((snapshot) => {
        if (!live) return;
        setState(snapshot.profile === undefined
          ? { kind: 'none' }
          : { kind: 'ready', profile: snapshot.profile });
      })
      .catch(() => { if (live) setState({ kind: 'error' }); });
    return () => { live = false; };
  }, [attempt]);

  const head = (action?: ReactElement): ReactElement => createElement('div', { className: 'dsh-invest-pref-section-head' },
    createElement('h3', { className: 'dsh-invest-pref-section-title' }, t('onboarding.profile.group')),
    action ?? null);
  const lede = createElement('p', { className: 'dsh-invest-pref-section-lede' }, t('settings.profileLede'));
  const section = (...children: Array<ReactElement | null>): ReactElement => createElement('section', { className: 'dsh-invest-pref-section' }, ...children);
  const actionRow = (copy: ReactElement, control: ReactElement): ReactElement => createElement('div', { className: 'dsh-invest-pref-row' },
    createElement('div', { className: 'dsh-invest-pref-copy' }, copy),
    createElement('div', { className: 'dsh-invest-pref-control' }, control));

  if (state.kind === 'loading') {
    return section(head(), lede,
      createElement('p', { className: 'dsh-invest-pref-note', role: 'status' }, t('onboarding.profile.reading')));
  }
  if (state.kind === 'none') {
    return section(
      head(createElement(Button, {
        type: 'button',
        variant: 'ghost',
        size: 'sm',
        className: 'dsh-invest-pref-section-action',
        onClick: () => { currentInvestService()?.onboarding.request(); },
      }, t('onboarding.profile.start'))),
      lede,
      createElement('p', { className: 'dsh-invest-pref-note' }, t('onboarding.profile.none')));
  }
  if (state.kind === 'error') {
    return section(head(), lede,
      actionRow(
        createElement('small', null, t('onboarding.profile.error')),
        createElement(Button, {
          type: 'button',
          variant: 'outline',
          size: 'md',
          onClick: () => { setState({ kind: 'loading' }); setAttempt((n) => n + 1); },
        }, t('onboarding.profile.retry')),
      ));
  }

  const { profile } = state;
  const rows: Array<{ label: string; value: string }> = [
    { label: t('onboarding.profile.markets'), value: profile.markets.map((market) => t(`onboarding.market.${market}`)).join(' / ') },
    ...(profile.goal === undefined ? [] : [{ label: t('onboarding.profile.goal'), value: t(`onboarding.goal.${profile.goal}`) }]),
    ...(profile.experience === undefined ? [] : [{ label: t('onboarding.profile.experience'), value: t(`onboarding.experience.${profile.experience}`) }]),
    ...(profile.horizon === undefined ? [] : [{ label: t('onboarding.profile.horizon'), value: t(`onboarding.horizon.${profile.horizon}`) }]),
    ...(profile.risk === undefined ? [] : [{ label: t('onboarding.profile.risk'), value: t(`onboarding.risk.${profile.risk}`) }]),
  ];
  if (editing !== undefined) {
    const toggle = (market: OnboardingMarket): void => {
      setEditing({
        ...editing,
        markets: editing.markets.includes(market)
          ? editing.markets.filter((one) => one !== market)
          : [...editing.markets, market],
      });
    };
    const save = (): void => {
      setSaving(true);
      setSaveError(undefined);
      void createOnboardingApi().writeProfile({
        ...profile,
        markets: editing.markets,
        goal: editing.goal,
        updatedAt: new Date().toISOString(),
      }).then((next) => {
        setSaving(false);
        setEditing(undefined);
        setSaved(true);
        setState({ kind: 'ready', profile: next });
      }).catch(() => {
        setSaving(false);
        setSaveError(t('onboarding.profile.saveError'));
      });
    };
    return section(head(), lede,
      createElement('span', { className: 'dsh-invest-pref-note' }, t('onboarding.profile.pickMarkets')),
      createElement('div', { className: 'dsh-invest-profile-editor' },
        ...ONBOARDING_MARKETS.map((market) => createElement('button', {
          key: market,
          type: 'button',
          className: 'dsh-invest-profile-chip',
          'aria-pressed': editing.markets.includes(market),
          onClick: () => { toggle(market); },
        }, t(`onboarding.market.${market}`)))),
      createElement('span', { className: 'dsh-invest-pref-note' }, t('onboarding.profile.pickGoal')),
      createElement('div', { className: 'dsh-invest-profile-editor' },
        ...ONBOARDING_GOALS.map((goal) => createElement('button', {
          key: goal,
          type: 'button',
          className: 'dsh-invest-profile-chip',
          'aria-pressed': editing.goal === goal,
          onClick: () => { setEditing({ ...editing, goal }); },
        }, t(`onboarding.goal.${goal}`)))),
      saveError === undefined ? null : createElement('p', { className: 'dsh-invest-pref-note', role: 'alert' }, saveError),
      createElement('div', { className: 'dsh-invest-pref-actions' },
        createElement(Button, {
          type: 'button',
          variant: 'outline',
          size: 'md',
          disabled: saving,
          onClick: () => { setEditing(undefined); setSaveError(undefined); },
        }, t('onboarding.profile.cancel')),
        createElement(Button, {
          type: 'button',
          variant: 'primary',
          size: 'md',
          disabled: saving || editing.markets.length === 0,
          onClick: save,
        }, t('onboarding.profile.save'))));
  }

  return section(
    head(createElement(Button, {
      type: 'button',
      variant: 'ghost',
      size: 'sm',
      className: 'dsh-invest-pref-section-action',
      onClick: () => { setEditing({ markets: [...profile.markets], goal: profile.goal ?? 'watch' }); setSaved(false); },
    }, t('onboarding.profile.edit'))),
    lede,
    createElement('dl', { className: 'dsh-invest-pref-facts' },
      ...rows.map((row) => createElement('div', { className: 'dsh-invest-pref-fact', key: row.label },
        createElement('dt', null, row.label),
        createElement('dd', null, row.value)))),
    saved ? createElement('p', { className: 'dsh-invest-pref-note', role: 'status' }, t('onboarding.profile.saved')) : null);
}

/** 工作区设置（/settings）的读取状态。 */
type WorkspaceSettingsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'ready'; readonly value: InvestSettings };

/** 代理测试状态。 */
type ProxyCheck =
  | { readonly kind: 'idle' }
  | { readonly kind: 'testing' }
  | { readonly kind: 'done'; readonly result: ProxyTestResult }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * 通用 / 回放 / 代理三组工作区设置。
 *
 * 插件页没有保存 footer，所以这里每改一项就直接写 `/settings`（与偏好卡片的即时
 * 生效一致）；写失败时回到宿主读到的那一份并显示原因，不把失败画成已保存。
 * @param props - 翻译函数与可注入的设置客户端（测试用）。
 * @returns 三个分组。
 */
function WorkspaceSettingsSections({ t, api, update }: {
  readonly t: Translate;
  readonly api?: SettingsApi;
  readonly update?: InvestUpdateFace;
}): ReactElement {
  const [state, setState] = useState<WorkspaceSettingsState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [proxyDraft, setProxyDraft] = useState('');
  const [proxyError, setProxyError] = useState<string | undefined>(undefined);
  const [proxyCheck, setProxyCheck] = useState<ProxyCheck>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (api === undefined) {
      setState({ kind: 'unavailable' });
      return undefined;
    }
    let live = true;
    setState({ kind: 'loading' });
    void api.read().then((value) => {
      if (!live) return;
      setState({ kind: 'ready', value });
      setProxyDraft(value.proxy.url);
    }).catch((failure: unknown) => {
      if (live) setState({ kind: 'error', message: describeError(failure) });
    });
    return () => { live = false; };
  }, [api, attempt]);

  const write = (next: InvestSettings): void => {
    if (api === undefined) return;
    setBusy(true);
    setWriteError(undefined);
    setState({ kind: 'ready', value: next });
    void api.write(next).then((saved) => {
      setState({ kind: 'ready', value: saved });
    }).catch((failure: unknown) => {
      setWriteError(describeError(failure));
      void api.read().then((value) => {
        setState({ kind: 'ready', value });
        setProxyDraft(value.proxy.url);
      }).catch(() => { /* 读也失败时保留乐观值，下一轮重试 */ });
    }).finally(() => { setBusy(false); });
  };

  if (state.kind !== 'ready') {
    return (
      <section className="dsh-invest-pref-section" data-testid="settings-workspace">
        <p className="dsh-invest-pref-note" role="status">
          {state.kind === 'loading'
            ? t('settings.loading')
            : state.kind === 'error'
              ? t('prefs.loadFailed', { message: state.message })
              : t('settings.unavailable')}
        </p>
        {state.kind !== 'error' ? null : (
          <div className="dsh-invest-pref-actions">
            <Button type="button" variant="outline" size="md" onClick={() => { setAttempt((count) => count + 1); }}>
              {t('prefs.retry')}
            </Button>
          </div>
        )}
      </section>
    );
  }

  const value = state.value;
  const disabled = busy;
  const patch = (mutate: (current: InvestSettings) => InvestSettings): void => {
    if (!disabled) write(mutate(value));
  };
  const saveProxy = (): void => {
    const url = proxyDraft.trim();
    if (value.proxy.enabled && !isHttpUrl(url)) {
      setProxyError(t('prefs.proxy.testInvalid'));
      return;
    }
    setProxyError(undefined);
    patch((current) => ({ ...current, proxy: { ...current.proxy, url } }));
  };
  const runProxyTest = (): void => {
    if (api === undefined) return;
    const url = proxyDraft.trim();
    if (!isHttpUrl(url)) {
      setProxyCheck({ kind: 'failed', message: t('prefs.proxy.testInvalid') });
      return;
    }
    setProxyCheck({ kind: 'testing' });
    void api.testProxy({ enabled: value.proxy.enabled, url }).then((result) => {
      setProxyCheck({ kind: 'done', result });
    }).catch((failure: unknown) => {
      setProxyCheck({ kind: 'failed', message: describeError(failure) });
    });
  };

  return (
    <>
      <section className="dsh-invest-pref-section" data-testid="settings-general">
        <div className="dsh-invest-pref-section-head">
          <h3 className="dsh-invest-pref-section-title">{t('prefs.tab.general')}</h3>
        </div>
        <PrefToggle
          label={t('prefs.general.compact')}
          checked={value.general.compact}
          disabled={disabled}
          testId="settings-general-compact"
          onChange={(compact) => { patch((current) => ({ ...current, general: { ...current.general, compact } })); }}
        />
        {update === undefined ? null : <ChannelUpdateRow update={update} t={t} disabled={disabled} />}
      </section>

      <section className="dsh-invest-pref-section" data-testid="settings-replay">
        <div className="dsh-invest-pref-section-head">
          <h3 className="dsh-invest-pref-section-title">{t('prefs.tab.replay')}</h3>
        </div>
        <PrefChoice
          label={t('prefs.replay.speed')}
          value={String(value.replay.intervalMs)}
          options={[
            { value: '500', label: t('prefs.replay.speedFast') },
            { value: '1000', label: t('prefs.replay.speedNormal') },
            { value: '2000', label: t('prefs.replay.speedSlow') },
          ]}
          disabled={disabled}
          testId="settings-replay-speed"
          onChange={(next) => { patch((current) => ({ ...current, replay: { ...current.replay, intervalMs: Number(next) } })); }}
        />
        <PrefToggle
          label={t('prefs.replay.autoPlay')}
          checked={value.replay.autoPlay}
          disabled={disabled}
          testId="settings-replay-autoplay"
          onChange={(autoPlay) => { patch((current) => ({ ...current, replay: { ...current.replay, autoPlay } })); }}
        />
        <PrefToggle
          label={t('prefs.replay.watermark')}
          checked={value.replay.watermark}
          disabled={disabled}
          testId="settings-replay-watermark"
          onChange={(watermark) => { patch((current) => ({ ...current, replay: { ...current.replay, watermark } })); }}
        />
      </section>

      <section className="dsh-invest-pref-section" data-testid="settings-proxy">
        <div className="dsh-invest-pref-section-head">
          <h3 className="dsh-invest-pref-section-title">{t('prefs.tab.proxy')}</h3>
        </div>
        <PrefToggle
          label={t('prefs.proxy.enabled')}
          checked={value.proxy.enabled}
          disabled={disabled}
          testId="settings-proxy-enabled"
          onChange={(enabled) => { patch((current) => ({ ...current, proxy: { ...current.proxy, enabled } })); }}
        />
        <div className="dsh-invest-pref-row" data-testid="settings-proxy-url-row">
          <div className="dsh-invest-pref-copy">
            <strong>{t('prefs.proxy.url')}</strong>
          </div>
          <div className="dsh-invest-pref-control dsh-invest-pref-control-proxy">
            <input
              data-testid="settings-proxy-url"
              className="dsh-invest-pref-input"
              value={proxyDraft}
              placeholder="http://127.0.0.1:7890"
              spellCheck={false}
              aria-label={t('prefs.proxy.url')}
              disabled={disabled}
              onChange={(event) => { setProxyDraft(event.currentTarget.value); setProxyError(undefined); }}
            />
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={saveProxy}>
              {t('prefs.save')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="settings-proxy-test"
              disabled={proxyCheck.kind === 'testing' || proxyDraft.trim() === ''}
              onClick={runProxyTest}
            >
              {proxyCheck.kind === 'testing' ? t('prefs.proxy.testing') : t('prefs.proxy.test')}
            </Button>
          </div>
        </div>
        {proxyError === undefined ? null : <p className="dsh-invest-pref-note" role="alert">{proxyError}</p>}
        {proxyCheck.kind === 'idle' ? null : (
          <p className="dsh-invest-pref-note" data-testid="settings-proxy-status" role="status">
            {proxyCheck.kind === 'testing' ? t('prefs.proxy.testingHint') : null}
            {proxyCheck.kind === 'done' && proxyCheck.result.ok
              ? t('prefs.proxy.testOk', { ms: proxyCheck.result.latencyMs, target: proxyCheck.result.target })
              : null}
            {proxyCheck.kind === 'done' && !proxyCheck.result.ok
              ? t('prefs.proxy.testFailed', { message: proxyCheck.result.message ?? `HTTP ${proxyCheck.result.status ?? '?'}` })
              : null}
            {proxyCheck.kind === 'failed' ? t('prefs.proxy.testFailed', { message: proxyCheck.message }) : null}
          </p>
        )}
      </section>
      {writeError === undefined ? null : (
        <p className="dsh-invest-pref-note" role="alert">{t('prefs.saveFailed', { message: writeError })}</p>
      )}
    </>
  );
}

/**
 * 「通用」分区里的更新通道行:左边标签,右边更新按钮 + 通道下拉。
 *
 * 通道名就是 npm dist-tag(`latest` / `next`),不另起中文别名 —— 用户在这里看到的
 * 词必须能和 `npm dist-tag ls` 直接对上。更新按钮沿用同一个 `ctx.invest.update`
 * store:有可装版本时先确认再装,否则强制检查一次。
 * @param props - 更新面、翻译与「偏好不可写」的禁用位。
 * @returns 一行。
 */
function ChannelUpdateRow({ update, t, disabled }: {
  readonly update: InvestUpdateFace;
  readonly t: Translate;
  readonly disabled: boolean;
}): ReactElement {
  const subscribe = useCallback((listener: () => void) => update.subscribe(listener), [update]);
  const getSnapshot = useCallback(() => update.getSnapshot(), [update]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const check = state.check?.check;
  const available = check !== undefined && check.state === 'available' ? check : undefined;
  const checking = state.phase === 'checking';
  const updating = state.phase === 'updating';
  const restarting = state.phase === 'restart-required';
  const busy = checking || updating || state.channelSwitching;
  const label = ((): string => {
    if (checking) return t('prefs.about.checking');
    if (updating) return t('prefs.about.updating');
    if (restarting) return t('prefs.general.restart');
    if (available !== undefined) {
      return t(state.channel === 'next' ? 'prefs.about.updateNowNext' : 'prefs.about.updateNow', {
        version: available.latest,
      });
    }
    return t('prefs.about.check');
  })();
  return (
    <div className="dsh-invest-pref-row" data-testid="settings-general-channel">
      <div className="dsh-invest-pref-copy">
        <strong>{t('prefs.about.channel')}</strong>
        {state.channelFailure === undefined ? null : (
          <small className="dsh-invest-pref-note" role="alert">{t('prefs.about.channelFailed')}</small>
        )}
      </div>
      <div className="dsh-invest-pref-control">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="settings-channel-update"
          disabled={disabled || busy || restarting || !state.allowed}
          onClick={() => {
            if (available === undefined) { void update.check({ force: true }); return; }
            setConfirming(true);
          }}
        >
          {label}
        </Button>
        <Menu
          open={open}
          onClose={() => { setOpen(false); }}
          align="end"
          portal
          selectedId={state.channel}
          items={[{ id: 'latest', label: 'latest' }, { id: 'next', label: 'next' }]}
          onSelect={(id) => {
            setOpen(false);
            if (id !== state.channel) void update.setChannel(id as UpdateChannel);
          }}
          anchor={(
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="settings-channel-menu"
              aria-label={`${t('prefs.about.channel')}:${state.channel}`}
              aria-haspopup="menu"
              aria-expanded={open}
              aria-busy={state.channelSwitching}
              disabled={disabled || !state.channelWritable || state.channelSwitching || updating}
              onClick={() => { setOpen((value) => !value); }}
            >
              {state.channelSwitching ? t('prefs.about.channelBusy') : state.channel}
              {createElement(IconChevronDownOutlineRegular, { size: 12 })}
            </Button>
          )}
        />
      </div>
      {confirming && available !== undefined ? (
        <Modal
          open
          title={t('prefs.general.updateTitle')}
          closeLabel={t('prefs.about.updateCancel')}
          onClose={() => { setConfirming(false); }}
          className="dsh-invest-dialog"
        >
          <p className="dsh-invest-pref-note">
            {t(state.channel === 'next' ? 'prefs.about.updateConfirmNext' : 'prefs.about.updateConfirm', {
              from: available.bundle.installed,
              to: available.latest,
            })}
          </p>
          <div className="dsh-invest-pref-actions">
            <Button type="button" variant="ghost" size="md" onClick={() => { setConfirming(false); }}>
              {t('prefs.about.updateCancel')}
            </Button>
            <Button type="button" variant="outline" size="md" onClick={() => {
              setConfirming(false);
              void update.start();
            }}>
              {t('prefs.about.updateConfirmAction')}
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/** `makeSettingsCard` 的可注入项。 */
export interface SettingsCardOptions {
  /** 工作区设置客户端；缺省取壳上的那个（测试注入）。 */
  readonly workspaceSettings?: SettingsApi;
  /** 插件更新面；缺席时不画更新通道行（测试注入）。 */
  readonly update?: InvestUpdateFace;
}

export function makeSettingsCard(
  settings: InvestSettingsStore,
  localeSource: LocaleSource,
  options: SettingsCardOptions = {},
): () => ReactElement | null {
  return function InvestSettingsCard(): ReactElement | null {
    const prefs = useInvestSettings(settings);
    const kit = useInvestKit(localeSource, NAMESPACE);
    const workspaceSettings = options.workspaceSettings ?? getShell()?.settings;
    // 命名空间没被服务 ⇒ 这一页根本不该出现这张卡片(注册侧也有 whileServed 兜底)。
    if (prefs.status === 'unavailable') return null;
    /*
     * 还没读到 Host 分段时**不画值行**。
     *
     * 这与面板的处理刻意不同(那边 fail open 到默认值,免得闪一下空白):这是一块
     * **编辑面**,把默认值画成"当前设置"等于告诉用户一个尚未读到的答案 —— 而用户
     * 会据此判断自己的配置有没有生效。宁可先说"正在读取",也不要展示一个可能不真的值。
     * 约定见 AGENTS.md 的「数据态约定」。
     */
    if (prefs.status !== 'ready') {
      return (
        <div className="dsh-invest-settings">
          <p className="dsh-invest-settings-note" role="status">{kit.t('settings.loading')}</p>
        </div>
      );
    }
    const disabled = !prefs.writable;
    return (
      <div className="dsh-invest-settings" data-testid="settings-board">
        <header className="dsh-invest-pref-head">
          <h2 className="dsh-invest-pref-title">{kit.t('settings.boardTitle')}</h2>
          <span className="dsh-invest-pref-badge">{kit.t('settings.appliesNow')}</span>
        </header>
        {!prefs.writable ? (
          <p className="dsh-invest-settings-note" role="status">{kit.t('settings.unavailable')}</p>
        ) : null}
        <section className="dsh-invest-pref-section">
          <div className="dsh-invest-pref-section-head">
            <h3 className="dsh-invest-pref-section-title">{kit.t('settings.appearance')}</h3>
          </div>
          <PrefChoice
            label={kit.t('settings.colorScheme')}
            hint={kit.t('settings.colorSchemeHint')}
            value={prefs.colorScheme}
            options={[
              { value: 'cn', label: kit.t('settings.colorSchemeCn') },
              { value: 'intl', label: kit.t('settings.colorSchemeIntl') },
            ]}
            disabled={disabled}
            onChange={(next) => { settings.set('colorScheme', next); }}
          />
          <PrefChoice
            label={kit.t('settings.panelSwitch')}
            hint={kit.t('settings.panelSwitchHint')}
            value={prefs.panelSwitch}
            options={[
              { value: 'switch', label: kit.t('settings.panelSwitchSwitch') },
              { value: 'ask', label: kit.t('settings.panelSwitchAsk') },
            ]}
            disabled={disabled}
            onChange={(next) => { settings.set('panelSwitch', next); }}
          />
          <PrefToggle
            label={kit.t('settings.pinToSidebar')}
            hint={kit.t('settings.pinToSidebarHint')}
            checked={prefs.pinToSidebar}
            disabled={disabled}
            onChange={(next) => { settings.set('pinToSidebar', next); }}
          />
          <PrefChoice
            label={kit.t('settings.externalLinkOpening')}
            value={prefs.externalLinkOpening}
            options={[
              { value: 'browser', label: kit.t('settings.externalLinkBrowser') },
              { value: 'in-app', label: kit.t('settings.externalLinkInApp') },
            ]}
            disabled={disabled}
            onChange={(next) => { settings.set('externalLinkOpening', next); }}
          />
          <PrefToggle
            label={kit.t('settings.experienceImprovement')}
            hint={kit.t('settings.experienceImprovementHint')}
            checked={prefs.experienceImprovement}
            disabled={disabled}
            testId="settings-experience-improvement"
            onChange={(next) => { settings.set('experienceImprovement', next); }}
          />
        </section>
        <WorkspaceSettingsSections
        t={kit.t}
        {...(workspaceSettings === undefined ? {} : { api: workspaceSettings })}
        {...(options.update === undefined ? {} : { update: options.update })}
      />
        <section className="dsh-invest-pref-section">
          <div className="dsh-invest-pref-section-head">
            <h3 className="dsh-invest-pref-section-title">{kit.t('onboarding.restartGroup')}</h3>
          </div>
          <div className="dsh-invest-pref-row">
            <div className="dsh-invest-pref-copy">
              <strong>{kit.t('settings.guideTitle')}</strong>
              <small>{kit.t('onboarding.restartHint')}</small>
            </div>
            <div className="dsh-invest-pref-control">
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => { currentInvestService()?.onboarding.request(); }}
              >
                {kit.t('onboarding.restart')}
              </Button>
            </div>
          </div>
        </section>
        <ProfileCard t={(key) => kit.t(key)} />
        <p className="dsh-invest-pref-foot">{kit.t('settings.sourcesFoot')}</p>
      </div>
    );
  };
}
