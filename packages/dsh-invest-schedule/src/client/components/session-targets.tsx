// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 投递目标（agent 会话）多选与只读展示。
 *
 * 在线/归档状态来自宿主 `/agent-sessions`；标题来自 `ctx.sessions.list`。
 * 离线与已归档会话只标注，不触发激活；子 agent 会话只在活着时投递。
 *
 * @module dsh-invest-schedule/client/components/session-targets
 */

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from 'react';
import type { AgentSessionInfo } from '../../shared/session-targets.ts';
import type { Translate } from '../i18n.ts';
import { listAgentSessions } from '../api.ts';
import {
  sessionTitleOf,
  type SessionCatalog,
  type SessionCatalogSnapshot,
} from '../session-catalog.ts';

/** 会话在界面上的状态。 */
export type TargetState = 'online' | 'offline' | 'archived' | 'unknown';

/** 一个可选项。 */
export interface TargetOption {
  readonly id: string;
  readonly title: string;
  readonly state: TargetState;
  readonly subagent: boolean;
}

/** 组件 props。 */
export interface SessionTargetsProps {
  readonly ids: readonly string[];
  readonly catalog: SessionCatalog;
  readonly t: Translate;
  readonly readOnly?: boolean;
  /** 只要目标 chips（放在已有的字段行里时用）。 */
  readonly compact?: boolean;
  onChange?(ids: readonly string[]): void;
}

function stateOf(info: AgentSessionInfo | undefined): TargetState {
  if (info === undefined) return 'unknown';
  if (info.archived) return 'archived';
  return info.live ? 'online' : 'offline';
}

function optionOf(
  id: string,
  info: AgentSessionInfo | undefined,
  catalog: SessionCatalogSnapshot,
): TargetOption {
  return {
    id,
    title: sessionTitleOf(catalog, id),
    state: stateOf(info),
    subagent: info?.subagent === true,
  };
}

/** 状态标签；在线不额外标注。 */
export function targetStateLabel(state: TargetState, t: Translate): string | undefined {
  if (state === 'archived') return t('sessionTargets.archived');
  if (state === 'offline') return t('sessionTargets.offline');
  if (state === 'unknown') return t('sessionTargets.unknown');
  return undefined;
}

/**
 * 读一次宿主会话清单并订阅目录标题。
 * @param catalog - 标题目录。
 * @returns 当前选项与刷新函数。
 */
function useTargetOptions(
  ids: readonly string[],
  catalog: SessionCatalog,
): { options: readonly TargetOption[]; refresh: () => void; loaded: boolean } {
  const snapshot = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot, catalog.getSnapshot);
  const [roster, setRoster] = useState<readonly AgentSessionInfo[] | undefined>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const bump = (): void => { setTick((value) => value + 1); };
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') bump();
    };
    window.addEventListener('focus', bump);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', bump);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    let live = true;
    void listAgentSessions().then((result) => {
      if (!live) return;
      setRoster(result.ok ? result.value.sessions : []);
    }, () => {
      if (live) setRoster([]);
    });
    return () => { live = false; };
  }, [tick]);

  const options = useMemo(() => {
    const byId = new Map<string, AgentSessionInfo>();
    for (const one of roster ?? []) byId.set(one.id, one);
    const all = new Set<string>([...Object.keys(snapshot.byId), ...byId.keys(), ...ids]);
    return [...all]
      .map((id) => optionOf(id, byId.get(id), snapshot))
      .sort((left, right) => {
        const rank = (state: TargetState): number => (state === 'online' ? 0 : state === 'offline' ? 1 : state === 'unknown' ? 2 : 3);
        return rank(left.state) - rank(right.state) || left.title.localeCompare(right.title);
      });
  }, [ids, roster, snapshot]);

  return {
    options,
    refresh: () => { setTick((value) => value + 1); },
    loaded: roster !== undefined,
  };
}

/** 状态徽章。 */
function StateBadge(props: {
  readonly option: TargetOption;
  readonly t: Translate;
  readonly loaded: boolean;
}): ReactElement | null {
  const { option, t, loaded } = props;
  const label = loaded ? targetStateLabel(option.state, t) : undefined;
  return (
    <>
      {option.subagent && <span className="dsh-invest-schedule-target-tag" data-tone="muted">{t('sessionTargets.subagent')}</span>}
      {label !== undefined && (
        <span className="dsh-invest-schedule-target-tag" data-tone={option.state === 'archived' ? 'warn' : 'muted'}>{label}</span>
      )}
    </>
  );
}

/**
 * 多选/只读组件。
 * @param props - 目标、目录与回调。
 * @returns 组件。
 */
export function SessionTargets(props: SessionTargetsProps): ReactElement {
  const { ids, catalog, t, readOnly = false, compact = false, onChange } = props;
  const { options, refresh, loaded } = useTargetOptions(ids, catalog);
  const [open, setOpen] = useState(false);
  const selected = useMemo(() => {
    const byId = new Map(options.map((one) => [one.id, one]));
    return ids.map((id) => byId.get(id) ?? optionOf(id, undefined, catalog.getSnapshot()));
  }, [catalog, ids, options]);

  const toggle = (id: string): void => {
    if (onChange === undefined) return;
    onChange(ids.includes(id) ? ids.filter((one) => one !== id) : [...ids, id]);
  };

  return (
    <div className="dsh-invest-schedule-targets" data-testid="session-targets">
      {!compact && (
        <>
          <div className="dsh-invest-schedule-targets-head">
            <span className="dsh-invest-schedule-form-label">{t('sessionTargets.title')}</span>
            {!readOnly && (
              <button
                type="button"
                className="dsh-invest-schedule-link"
                data-testid="session-targets-add"
                onClick={() => { setOpen((value) => !value); refresh(); }}
              >{open ? t('sessionTargets.done') : t('sessionTargets.pick')}</button>
            )}
          </div>
        </>
      )}
      {selected.length === 0 ? (
        <span className="dsh-invest-schedule-muted" data-testid="session-targets-empty">{t('sessionTargets.empty')}</span>
      ) : (
        <div className="dsh-invest-schedule-target-chips">
          {selected.map((option) => (
            <span key={option.id} className="dsh-invest-schedule-target-chip" data-state={option.state} data-testid={`session-target-${option.id}`}>
              <span className="dsh-invest-schedule-target-title">{option.title}</span>
              <StateBadge option={option} t={t} loaded={loaded} />
              {!readOnly && onChange !== undefined && (
                <button
                  type="button"
                  className="dsh-invest-schedule-target-remove"
                  aria-label={t('sessionTargets.remove')}
                  onClick={() => { toggle(option.id); }}
                >×</button>
              )}
            </span>
          ))}
        </div>
      )}
      {!readOnly && open && (
        <div className="dsh-invest-schedule-target-picker" role="group" aria-label={t('sessionTargets.pick')}>
          {options.length === 0 ? (
            <span className="dsh-invest-schedule-muted">{t('sessionTargets.none')}</span>
          ) : options.map((option) => (
            <button
              key={option.id}
              type="button"
              className="dsh-invest-schedule-target-option"
              data-state={option.state}
              data-testid={`session-option-${option.id}`}
              aria-pressed={ids.includes(option.id)}
              onClick={() => { toggle(option.id); }}
            >
              <span className="dsh-invest-schedule-target-title">{option.title}</span>
              <span className="dsh-invest-schedule-target-id">{option.id}</span>
              <StateBadge option={option} t={t} loaded={loaded} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
