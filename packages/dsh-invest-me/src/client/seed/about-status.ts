// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「更新与关于」条目的状态投影。
 *
 * 状态**由条目自己算**:「我的」只负责订阅与显示,不知道「更新」是什么。
 * 订阅是惰性的 —— 只有列表里真的挂出这一行时才向更新面订阅,进而触发它那一次
 * 每日检查;没人看「我的」时不多打一次网络。
 *
 * @module dsh-invest-me/client/seed/about-status
 */

import type { InvestUpdateFace } from 'dsh-invest/client/service';
import type { MeEntryStatus, MeEntryStatusSource } from '../../entries.ts';
import type { Translate } from '../i18n.ts';
import type { ValueStore } from '../store.ts';

/** 从更新面快照折出一行状态文字。 */
function statusOf(face: InvestUpdateFace, t: Translate): MeEntryStatus {
  const state = face.getSnapshot();
  switch (state.phase) {
    case 'available': {
      const check = state.check?.check;
      const version = check !== undefined && check.state === 'available' ? check.latest : '';
      return { text: t('entry.about.status.available', { version }), tone: 'alert' };
    }
    case 'up-to-date':
      return { text: t('entry.about.status.upToDate') };
    case 'checking':
      return { text: t('entry.about.status.checking') };
    case 'updating':
      return { text: t('entry.about.status.updating') };
    case 'restart-required':
      return { text: t('entry.about.status.restartRequired'), tone: 'accent' };
    case 'blocked':
      return { text: t('entry.about.status.blocked'), tone: 'warn' };
    case 'unavailable':
      return { text: t('entry.about.status.unavailable') };
    case 'error':
      return { text: t('entry.about.status.error'), tone: 'warn' };
    case 'failed':
      return { text: t('entry.about.status.failed'), tone: 'warn' };
    case 'idle':
    default:
      return { text: t('entry.about.status.idle') };
  }
}

/**
 * 造一个可订阅的状态源。
 * @param store - 更新面的晚到持有者。
 * @param t - 当前语言的翻译函数(内部每次求值)。
 * @returns 状态源。
 */
export function createAboutStatusSource(
  store: ValueStore<InvestUpdateFace | undefined>,
  t: Translate,
): MeEntryStatusSource {
  const listeners = new Set<() => void>();
  let detachFace: (() => void) | undefined;
  let detachStore: (() => void) | undefined;
  let face: InvestUpdateFace | undefined;
  let references = 0;

  const emit = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* 单个订阅者抛错不该带走整行 */
      }
    }
  };

  const attachFace = (next: InvestUpdateFace | undefined): void => {
    if (next === face) return;
    if (detachFace !== undefined) {
      try {
        detachFace();
      } catch {
        /* 旧面已经关了 */
      }
    }
    face = next;
    detachFace = undefined;
    if (next === undefined) return;
    try {
      detachFace = next.subscribe(emit);
    } catch {
      detachFace = undefined;
    }
  };

  return {
    read() {
      const current = face ?? store.getSnapshot();
      return current === undefined
        ? { text: t('entry.about.status.unknown') }
        : statusOf(current, t);
    },
    subscribe(listener) {
      listeners.add(listener);
      references += 1;
      if (references === 1) {
        attachFace(store.getSnapshot());
        detachStore = store.subscribe(() => {
          attachFace(store.getSnapshot());
          emit();
        });
      }
      let live = true;
      return () => {
        if (!live) return;
        live = false;
        listeners.delete(listener);
        references = Math.max(0, references - 1);
        if (references > 0) return;
        detachStore?.();
        detachStore = undefined;
        attachFace(undefined);
      };
    },
  };
}
