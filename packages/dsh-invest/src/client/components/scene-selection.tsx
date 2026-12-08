// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件页的「场景选择」段：说明、按场景折叠、候选权重与手动指定。
 *
 * 默认全收起：收起态就是这一段的默认视图，所以「下次用谁、有没有问题」必须写在
 * 场景头上。手动指定（pin）压过排除与自动调度，详见
 * `docs/superpowers/specs/2026-11-24-scene-selection-pin-and-compact-design.md`。
 *
 * @module dsh-invest/client/components/scene-selection
 */

import { createElement, useCallback, useEffect, useState, type ReactElement } from 'react';
import { Button, Menu, Switch } from '@deepseek-ai/dsh-client-ui-primitives';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { NAMESPACE } from '../constants.ts';
import { describeError } from '../../shared/errors.ts';
import type { LocaleSource } from '../locale-source.ts';
import type { SceneCandidateReport, SceneReport, SceneSelectionMode } from '../../shared/invest/scene.ts';
import type { ScenesApi } from '../scenes-api.ts';
import { useInvestKit } from '../viewkit.ts';

/** 菜单里「自动选择」那一项的 id；候选 source 是 `<a>:<b>` 或 venue id，都不会以下划线开头。 */
const AUTO_ID = '__auto__';

/** 读取状态。 */
type ReadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ready'; readonly scenes: readonly SceneReport[]; readonly mode: SceneSelectionMode };

/** 一个候选的键。 */
function keyOf(scene: string, source: string): string {
  return `${scene}\u0000${source}`;
}

/** 百分比（四舍五入）。 */
function percent(value: number): number {
  return Math.round(value * 100);
}

/** 场景头的一句话：id · 版本 · 下次用谁 · 理由。 */
function headMeta(scene: SceneReport, kit: ReturnType<typeof useInvestKit>): string {
  const parts = [`${scene.id} · v${scene.version}`];
  if (scene.next !== null) parts.push(kit.t('pluginPage.sceneNext', { source: scene.next }));
  const reason = reasonText(scene.reason, kit);
  if (reason !== undefined) parts.push(reason);
  return parts.join(' · ');
}

/** 选择理由 → 可读文案；未知理由原样显示，不把诊断吞掉。 */
function reasonText(reason: string | null, kit: ReturnType<typeof useInvestKit>): string | undefined {
  if (reason === null) return undefined;
  const key = reason === 'max-utility' ? 'pluginPage.sceneReason.maxUtility'
    : reason === 'only-candidate' ? 'pluginPage.sceneReason.onlyCandidate'
      : reason === 'probe-cold' ? 'pluginPage.sceneReason.probeCold'
        : reason === 'probe-refresh' ? 'pluginPage.sceneReason.probeRefresh'
          : reason === 'probe-half-open' ? 'pluginPage.sceneReason.probeHalfOpen'
            : reason === 'all-breaker-open' ? 'pluginPage.sceneReason.allBreakerOpen'
              : reason === 'forward-only' ? 'pluginPage.sceneReason.forwardOnly'
                : reason === 'unconfigured' ? 'pluginPage.sceneReason.unconfigured'
                  : reason === 'pinned' ? 'pluginPage.sceneReason.pinned'
                    : reason === 'pinned-blocked' ? 'pluginPage.sceneReason.pinnedBlocked'
                      : undefined;
  return key === undefined ? reason : kit.t(key);
}

/** 一个候选的表现读数；pin 生效时冷却语义不同，由调用方给标签。 */
function candidateMeta(
  candidate: SceneCandidateReport,
  kit: ReturnType<typeof useInvestKit>,
  pinnedActive: boolean,
): string {
  const samples = candidate.n === 0 || candidate.okRate === null
    ? kit.t('pluginPage.sceneNoSamples')
    : kit.t('pluginPage.sceneSamples', { n: candidate.n, ok: percent(candidate.okRate) });
  const parts = [
    samples,
    candidate.p50Ms === null ? undefined : `p50 ${Math.round(candidate.p50Ms)}ms`,
    candidate.configured === false ? kit.t('pluginPage.sceneUnconfigured') : undefined,
    candidate.blocked
      ? kit.t(pinnedActive ? 'pluginPage.sceneBreakerPinned' : 'pluginPage.sceneBlocked')
      : undefined,
    candidate.excluded ? kit.t('pluginPage.sceneExcluded') : undefined,
    candidate.lastError === null
      ? undefined
      : kit.t('pluginPage.sceneLastError', { code: candidate.lastError.code }),
  ].filter((part): part is string => part !== undefined);
  return parts.join(' · ');
}

/** 场景选择段。 */
export function SceneSelection(props: {
  readonly localeSource: LocaleSource;
  readonly api: ScenesApi;
}): ReactElement {
  const kit = useInvestKit(props.localeSource, NAMESPACE);
  const { api } = props;
  const [state, setState] = useState<ReadState>({ kind: 'loading' });
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<string | undefined>(undefined);
  const [pendingPin, setPendingPin] = useState<string | undefined>(undefined);
  const [writeError, setWriteError] = useState<{ readonly kind: 'exclude' | 'pin'; readonly message: string } | undefined>(undefined);
  const [openScenes, setOpenScenes] = useState<ReadonlySet<string>>(() => new Set());
  const [menuScene, setMenuScene] = useState<string | undefined>(undefined);

  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    void (async () => {
      try {
        const next = await api.list();
        if (live) setState({ kind: 'ready', scenes: next.scenes, mode: next.mode });
      } catch (error) {
        if (live) setState({ kind: 'failed', message: describeError(error) });
      }
    })();
    return () => { live = false; };
  }, [api, revision]);

  const reload = useCallback(() => { setRevision((count) => count + 1); }, []);

  /** 写成功后静默重读：不把整段切回 loading，失败也保留当前读数。 */
  const sync = useCallback(async (): Promise<void> => {
    try {
      const next = await api.list();
      setState({ kind: 'ready', scenes: next.scenes, mode: next.mode });
    } catch {
      /* 写已经成功；读数下一次刷新会纠正 */
    }
  }, [api]);

  const patchScene = useCallback((id: string, patch: (scene: SceneReport) => SceneReport): void => {
    setState((current) => current.kind !== 'ready'
      ? current
      : { ...current, scenes: current.scenes.map((one) => (one.id === id ? patch(one) : one)) });
  }, []);

  const toggleOpen = useCallback((id: string): void => {
    setOpenScenes((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  /** 切换一个候选的参与状态；失败只提示，不把整段判成读失败。 */
  const toggle = async (scene: SceneReport, candidate: SceneCandidateReport, participate: boolean): Promise<void> => {
    const key = keyOf(scene.id, candidate.source);
    setPending(key);
    setWriteError(undefined);
    try {
      await api.setExcluded(scene.id, candidate.source, !participate);
      patchScene(scene.id, (one) => ({
        ...one,
        candidates: one.candidates.map((item) => item.source !== candidate.source
          ? item
          : { ...item, excluded: !participate }),
      }));
    } catch (error) {
      setWriteError({ kind: 'exclude', message: describeError(error) });
    } finally {
      setPending(undefined);
    }
  };

  /** 手动指定；先乐观回显，失败回滚。 */
  const pin = async (scene: SceneReport, source: string | null): Promise<void> => {
    const previous = scene.pinned ?? null;
    setPendingPin(scene.id);
    setWriteError(undefined);
    patchScene(scene.id, (one) => ({ ...one, pinned: source }));
    try {
      await api.setPinned(scene.id, source);
      await sync();
    } catch (error) {
      patchScene(scene.id, (one) => ({ ...one, pinned: previous }));
      setWriteError({ kind: 'pin', message: describeError(error) });
    } finally {
      setPendingPin(undefined);
    }
  };

  /** 一个场景的头部：折叠开关在左，手动指定菜单在右。 */
  const sceneHead = (scene: SceneReport, open: boolean, declared: boolean): ReactElement => {
    const pinned = scene.pinned ?? null;
    const attention = scene.candidates.some((candidate) =>
      candidate.blocked || candidate.configured === false || candidate.excluded);
    const triggerLabel = pinned ?? kit.t('pluginPage.sceneAuto');
    const panelId = `dsh-invest-scene-panel-${scene.id}`;
    const items = [
      { id: AUTO_ID, label: kit.t('pluginPage.sceneAuto') },
      ...scene.candidates.map((candidate) => ({
        id: candidate.source,
        label: candidate.configured === false
          ? `${candidate.source} · ${kit.t('pluginPage.sceneUnconfigured')}`
          : candidate.excluded
            ? `${candidate.source} · ${kit.t('pluginPage.sceneExcluded')}`
            : candidate.source,
        disabled: candidate.configured === false || candidate.excluded,
      })),
    ];
    const anchor = createElement(Button, {
      type: 'button',
      variant: 'outline',
      size: 'sm',
      disabled: declared || pendingPin === scene.id,
      icon: createElement(ChevronDown, { size: 12, 'aria-hidden': true }),
      onClick: () => { setMenuScene((current) => (current === scene.id ? undefined : scene.id)); },
    }, triggerLabel);
    return createElement('div', { className: 'dsh-invest-scene-head' },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-scene-toggle',
        'aria-expanded': open ? 'true' : 'false',
        'aria-controls': panelId,
        onClick: () => { toggleOpen(scene.id); },
      },
      createElement(open ? ChevronDown : ChevronRight, { size: 14, 'aria-hidden': true }),
      createElement('span', { className: 'dsh-invest-scene-title' }, kit.text(scene.title)),
      createElement('span', { className: 'dsh-invest-scene-meta' }, headMeta(scene, kit))),
      createElement('div', { className: 'dsh-invest-scene-side' },
        attention
          ? createElement('span', {
            className: 'dsh-invest-scene-alert',
            'aria-label': kit.t('pluginPage.sceneAttention'),
            'data-testid': 'plugin-scene-attention',
          })
          : null,
        createElement('span', { className: 'dsh-invest-scene-count' },
          kit.t('pluginPage.sceneCandidateCount', { count: scene.candidates.length })),
        pinned === null
          ? null
          : createElement('span', { className: 'dsh-invest-scene-pin' }, kit.t('pluginPage.scenePinned')),
        declared
          ? createElement(Button, {
            type: 'button',
            variant: 'outline',
            size: 'sm',
            disabled: true,
            icon: createElement(ChevronDown, { size: 12, 'aria-hidden': true }),
          }, triggerLabel)
          : createElement(Menu, {
            open: menuScene === scene.id,
            onClose: () => { setMenuScene(undefined); },
            align: 'end',
            // 插件页在滚动容器里：in-place 弹层会被裁掉。
            portal: true,
            items,
            selectedId: pinned ?? AUTO_ID,
            onSelect: (id) => {
              setMenuScene(undefined);
              const next = id === AUTO_ID ? null : id;
              if (next !== pinned) void pin(scene, next);
            },
            anchor,
          })));
  };

  /** 一个场景的正文：pin 的提示 + 候选单行。 */
  const sceneBody = (scene: SceneReport, declared: boolean, panelId: string): ReactElement => {
    const pinned = scene.pinned ?? null;
    const pinnedActive = pinned !== null && scene.candidates.some((candidate) => candidate.source === pinned);
    const pinnedMissing = pinned !== null && !pinnedActive;
    const maxWeight = scene.candidates.reduce((max, candidate) => Math.max(max, candidate.weight), 0);
    // 只有唯一最大值才强调：冷启动时多个候选并列，全加粗等于没强调。
    const maxCount = scene.candidates.filter((candidate) => candidate.weight === maxWeight).length;
    return createElement('div', { className: 'dsh-invest-scene-body', id: panelId },
      pinnedMissing
        ? createElement('p', { className: 'dsh-invest-scene-note dsh-invest-scene-note-warn' },
          kit.t('pluginPage.scenePinnedMissing', { source: pinned }))
        : null,
      pinnedActive
        ? createElement('p', { className: 'dsh-invest-scene-note' }, kit.t('pluginPage.scenePinActive'))
        : null,
      ...scene.candidates.map((candidate) => {
        const emphasize = pinnedActive
          ? candidate.source === pinned
          : scene.candidates.length >= 2 && maxCount === 1 && candidate.weight === maxWeight;
        return createElement('div', {
          key: candidate.source,
          className: 'dsh-invest-scene-candidate',
          'data-candidate': candidate.source,
          'data-excluded': candidate.excluded ? 'true' : 'false',
          'data-pinned': pinnedActive && candidate.source === pinned ? 'true' : 'false',
        },
        createElement('div', { className: 'dsh-invest-scene-candidate-text' },
          createElement('span', { className: 'dsh-invest-scene-candidate-source' }, candidate.source),
          createElement('span', { className: 'dsh-invest-scene-candidate-meta' },
            candidateMeta(candidate, kit, pinnedActive))),
        createElement('div', { className: 'dsh-invest-scene-candidate-side' },
          createElement('span', {
            className: 'dsh-invest-scene-weight',
            'data-max': emphasize ? 'true' : 'false',
          }, `${percent(candidate.weight)}%`),
          createElement(Switch, {
            checked: !candidate.excluded,
            label: `${kit.t('pluginPage.sceneParticipate')} ${candidate.source}`,
            disabled: declared || pinnedActive || pending === keyOf(scene.id, candidate.source),
            onChange: (next: boolean) => { if (!declared && !pinnedActive) void toggle(scene, candidate, next); },
          })));
      }));
  };

  const sceneCard = (scene: SceneReport, declared: boolean): ReactElement => {
    const open = openScenes.has(scene.id);
    const panelId = `dsh-invest-scene-panel-${scene.id}`;
    return createElement('div', {
      key: scene.id,
      className: 'dsh-invest-scene',
      'data-scene': scene.id,
      'data-open': open ? 'true' : 'false',
      'data-pinned': scene.pinned === null || scene.pinned === undefined ? 'false' : 'true',
    },
    sceneHead(scene, open, declared),
    open ? sceneBody(scene, declared, panelId) : null);
  };

  return createElement('section', {
    className: 'dsh-invest-board-section',
    'data-testid': 'plugin-scenes',
  },
  createElement('div', { className: 'dsh-invest-board-section-head' },
    createElement('h3', { className: 'dsh-invest-board-section-title' }, kit.t('pluginPage.scenesSection')),
    createElement('span', { className: 'dsh-invest-board-section-meta' },
      state.kind === 'ready'
        ? kit.t('pluginPage.groupCount', { count: state.scenes.length })
        : '—')),
  createElement('p', { className: 'dsh-invest-scene-desc' }, kit.t('pluginPage.scenesDescription')),
  state.kind === 'loading'
    ? createElement('p', { className: 'dsh-invest-board-row-desc' }, kit.t('pluginPage.readingState'))
    : state.kind === 'failed'
      ? createElement('div', { className: 'dsh-invest-board-row' },
        createElement('div', { className: 'dsh-invest-board-row-text' },
          createElement('span', { className: 'dsh-invest-board-row-desc' },
            kit.t('pluginPage.scenesFailed', { message: state.message }))),
        createElement('div', { className: 'dsh-invest-board-row-side' },
          createElement(Button, {
            variant: 'ghost',
            size: 'sm',
            icon: createElement(RefreshCw, { size: 13, 'aria-hidden': true }),
            onClick: reload,
          }, kit.t('pluginPage.retry'))))
      : state.scenes.length === 0
        ? createElement('p', { className: 'dsh-invest-board-row-desc' }, kit.t('pluginPage.scenesEmpty'))
        : createElement('div', null,
          state.mode === 'declared'
            ? createElement('p', { className: 'dsh-invest-scene-desc' }, kit.t('pluginPage.scenesDeclared'))
            : null,
          state.scenes.map((scene) => sceneCard(scene, state.mode === 'declared'))),
  writeError === undefined
    ? null
    : createElement('p', {
      className: 'dsh-invest-board-row-desc dsh-invest-dialog-error',
      'data-testid': 'plugin-scenes-write-error',
    }, kit.t(writeError.kind === 'pin' ? 'pluginPage.scenePinFailed' : 'pluginPage.sceneToggleFailed', { message: writeError.message })));
}
