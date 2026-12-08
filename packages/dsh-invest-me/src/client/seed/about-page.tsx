// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「更新与关于」二级页。
 *
 * 内容与核心「设置 → 关于」同源:版本、工作台 bundle、许可证、设置文件、作者
 * 与仓库链接;更新区用同一份 `ctx.invest.update` store,自动检查 + 手动强制检查 +
 * 通道切换 + 更新按钮。安装仍由插件管理器执行,失败保留旧版本。
 *
 * @module dsh-invest-me/client/seed/about-page
 */

import { createElement, Fragment, useCallback, useState, useSyncExternalStore, type ReactElement } from 'react';
import { PageHeader } from 'dsh-invest/client';
import type {
  InvestUpdateBundle,
  InvestUpdateCheck,
  InvestUpdateFace,
  InvestUpdateState,
  PageRenderProps,
  UpdateChannel,
} from 'dsh-invest/client/service';
import { MeField, MePageContent } from '../components/page-frame.tsx';
import type { Translate } from '../i18n.ts';
import { useValue } from '../hooks.ts';
import type { ValueStore } from '../store.ts';
import {
  ME_AUTHOR,
  ME_CHANGELOG,
  ME_GITHUB,
  ME_HOME,
  ME_ISSUES,
  ME_LICENSE,
  ME_LICENSE_URL,
  ME_RELEASES,
  ME_SETTINGS_FILE,
} from '../about.ts';

/** 从检查结论里取已装版本。 */
function installedOf(check: InvestUpdateCheck | undefined): string | undefined {
  if (check === undefined) return undefined;
  switch (check.state) {
    case 'available':
    case 'up-to-date':
    case 'blocked':
      return check.bundle.installed;
    case 'error':
      return check.bundle?.installed;
    default:
      return undefined;
  }
}

/** 从检查结论里取 bundle。 */
function bundleOf(check: InvestUpdateCheck | undefined): InvestUpdateBundle | undefined {
  if (check === undefined) return undefined;
  switch (check.state) {
    case 'available':
    case 'up-to-date':
    case 'blocked':
      return check.bundle;
    case 'error':
      return check.bundle;
    default:
      return undefined;
  }
}

/** 更新步骤 → 文案。 */
function stepText(state: InvestUpdateState, t: Translate): string {
  switch (state.step) {
    case 'checking': return t('page.about.step.checking');
    case 'removing': return t('page.about.step.removing');
    case 'installing': return t('page.about.step.installing');
    case 'restoring': return t('page.about.step.restoring');
    default: return t('page.about.state.updating');
  }
}

/** 阶段 → 一行状态。 */
function phaseText(state: InvestUpdateState, t: Translate): string {
  switch (state.phase) {
    case 'available': {
      const check = state.check?.check;
      const version = check !== undefined && check.state === 'available' ? check.latest : '';
      return t('page.about.state.available', { version });
    }
    case 'up-to-date': return t('page.about.state.upToDate');
    case 'checking': return t('page.about.state.checking');
    case 'updating': return stepText(state, t);
    case 'restart-required': return t('page.about.restart', { version: state.receipt?.to ?? '' });
    case 'blocked': return t('page.about.state.blocked');
    case 'unavailable': return t('page.about.state.unavailable');
    case 'error':
    case 'failed': {
      const message = state.failure
        ?? (state.check?.check.state === 'error' ? state.check.check.message : '');
      return t('page.about.failed', { message });
    }
    case 'idle':
    default: return t('page.about.state.idle');
  }
}

/** 更新区(只有拿到更新面时才挂,订阅一直保留)。 */
function UpdateSection(props: {
  readonly update: InvestUpdateFace;
  readonly t: Translate;
}): ReactElement {
  const { update, t } = props;
  const subscribe = useCallback((listener: () => void) => update.subscribe(listener), [update]);
  const getSnapshot = useCallback(() => update.getSnapshot(), [update]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [confirming, setConfirming] = useState(false);
  const check = state.check?.check;
  const available = check?.state === 'available' ? check : undefined;
  const busy = state.phase === 'checking' || state.phase === 'updating' || state.channelSwitching;
  const canUpdate = available !== undefined && state.allowed;
  const candidate = state.channel === 'next';
  const canRetry = state.phase === 'failed' && available !== undefined && state.allowed;

  const channel = (value: UpdateChannel): ReactElement => createElement('button', {
    type: 'button',
    className: 'dsh-invest-me-channel-button',
    'aria-pressed': state.channel === value,
    disabled: busy || !state.channelWritable,
    onClick: () => { void update.setChannel(value); },
  }, value);

  return createElement(
    'div',
    { className: 'dsh-invest-me-about-section' },
    createElement('span', { className: 'dsh-invest-me-about-section-title' }, t('page.about.update')),
    createElement(
      MeField,
      {
        label: t('page.about.channel'),
        action: createElement('span', { className: 'dsh-invest-me-channel', role: 'group', 'aria-label': t('page.about.channel') },
          channel('latest'), channel('next')),
      },
      busy && state.channelSwitching ? t('page.about.channelBusy') : state.channel,
    ),
    state.channelFailure === undefined
      ? null
      : createElement('p', { className: 'dsh-invest-me-error', role: 'alert' }, t('page.about.channelFailed')),
    createElement(
      'div',
      { className: 'dsh-invest-me-actions' },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-me-button',
        disabled: busy,
        onClick: () => { void update.check({ force: true }); },
      }, busy && state.phase === 'checking' ? t('page.about.checking') : t('page.about.check')),
      canUpdate && !confirming
        ? createElement('button', {
            type: 'button',
            className: 'dsh-invest-me-button',
            onClick: () => { setConfirming(true); },
          }, t(candidate ? 'page.about.updateNowNext' : 'page.about.updateNow', { version: available.latest }))
        : null,
      canRetry
        ? createElement('button', {
            type: 'button',
            className: 'dsh-invest-me-button',
            onClick: () => { setConfirming(true); },
          }, t('page.about.retryUpdate'))
        : null,
    ),
    confirming && available !== undefined
      ? createElement(
          'div',
          { className: 'dsh-invest-me-confirm' },
          createElement('span', null, t(
            candidate ? 'page.about.updateConfirmNext' : 'page.about.updateConfirm',
            { from: available.bundle.installed, to: available.latest },
          )),
          createElement('button', {
            type: 'button',
            className: 'dsh-invest-me-button',
            onClick: () => { setConfirming(false); },
          }, t('page.about.updateCancel')),
          createElement('button', {
            type: 'button',
            className: 'dsh-invest-me-button',
            onClick: () => { setConfirming(false); void update.start(); },
          }, t('page.about.updateConfirmAction')),
        )
      : null,
    available !== undefined && !state.allowed
      ? createElement('p', { className: 'dsh-invest-me-note' }, t('page.about.updatePermission'))
      : null,
    createElement('span', { role: 'status', className: 'dsh-invest-me-value' }, phaseText(state, t)),
  );
}

/** 关于内容:静态信息 + 链接 + 更新区。 */
function AboutBody(props: {
  readonly update: InvestUpdateFace | undefined;
  readonly t: Translate;
}): ReactElement {
  const { update, t } = props;
  const subscribe = useCallback(
    (listener: () => void) => (update === undefined ? () => undefined : update.subscribe(listener)),
    [update],
  );
  const getSnapshot = useCallback(() => update?.getSnapshot(), [update]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const check = state?.check?.check;
  const bundle = bundleOf(check);
  const installed = installedOf(check);
  const heroName = bundle?.name ?? 'dsh-invest';
  const heroVersion = bundle === undefined ? undefined : (installed ?? bundle.installed);
  const links: Array<{ href: string; key: string }> = [
    { href: ME_RELEASES, key: 'page.about.release' },
    { href: ME_HOME, key: 'page.about.website' },
    { href: ME_GITHUB, key: 'page.about.github' },
    { href: ME_CHANGELOG, key: 'page.about.changelog' },
    { href: ME_ISSUES, key: 'page.about.issues' },
  ];
  return createElement(
    Fragment,
    null,
    createElement(
      'div',
      { className: 'dsh-invest-me-about-hero' },
      createElement('span', { className: 'dsh-invest-me-about-mark', 'aria-hidden': 'true' }, 'INV'),
      createElement(
        'span',
        { className: 'dsh-invest-me-about-name' },
        createElement('b', null, heroName),
        createElement('span', null, heroVersion === undefined ? '—' : `v${heroVersion}`),
      ),
    ),
    createElement(MeField, { label: t('page.about.license') },
      createElement('a', { className: 'dsh-invest-me-link', href: ME_LICENSE_URL, target: '_blank', rel: 'noreferrer' }, ME_LICENSE)),
    createElement(MeField, { label: t('page.about.settingsFile') },
      createElement('code', { className: 'dsh-invest-me-code' }, ME_SETTINGS_FILE)),
    createElement(MeField, { label: t('page.about.author') },
      createElement('a', { className: 'dsh-invest-me-link', href: ME_AUTHOR.url, target: '_blank', rel: 'noreferrer' }, ME_AUTHOR.name)),
    createElement(
      'div',
      { className: 'dsh-invest-me-about-links' },
      ...links.map((link) => createElement('a', {
        key: link.key,
        className: 'dsh-invest-me-link',
        href: link.href,
        target: '_blank',
        rel: 'noreferrer',
      }, t(link.key))),
    ),
    update === undefined
      ? createElement('p', { className: 'dsh-invest-me-note' }, t('page.about.unavailable'))
      : createElement(UpdateSection, { update, t }),
  );
}

/**
 * 造「更新与关于」页面。
 * @param updateStore - 更新面的晚到持有者。
 * @param t - 当前语言的翻译函数。
 * @returns 页面组件。
 */
export function createAboutPage(
  updateStore: ValueStore<InvestUpdateFace | undefined>,
  t: Translate,
): (props: PageRenderProps<Record<string, never>>) => ReactElement {
  return function AboutPage({ back, t: coreT }: PageRenderProps<Record<string, never>>): ReactElement {
    const update = useValue(updateStore);
    return createElement(
      MePageContent,
      null,
      createElement(PageHeader, { title: t('page.about.title'), back, t: coreT }),
      createElement(
        'div',
        { className: 'dsh-invest-me-body' },
        createElement(AboutBody, { update, t }),
      ),
    );
  };
}
