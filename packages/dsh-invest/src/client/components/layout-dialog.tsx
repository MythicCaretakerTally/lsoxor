// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * openmarket 风格的分割与同步菜单。
 *
 * 只负责投影 `layout-presets` 并调用控制器;不复制 Vela 的 cell 生命周期。
 *
 * @module dsh-invest/client/components/layout-dialog
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import type { LayoutDefinition } from '@luxalgo/vela/workspace';
import type { Translate } from '../i18n.ts';
import type { WorkspaceInfo, WorkspaceSyncKind } from '../chart/controller.ts';
import {
  LAYOUT_SECTIONS,
  customLayout,
  type LayoutPreset,
} from '../chart/layout-presets.ts';

/** 同步开关。 */
const SYNC_KINDS: readonly { kind: WorkspaceSyncKind; label: string }[] = [
  { kind: 'symbol', label: 'layout.sync.symbol' },
  { kind: 'timeframe', label: 'layout.sync.timeframe' },
  { kind: 'crosshair', label: 'layout.sync.crosshair' },
  { kind: 'style', label: 'layout.sync.time' },
];

/** 从 area 文本里按出现顺序收集 area 名。 */
function areaNames(areas: readonly string[]): string[] {
  const names: string[] = [];
  for (const row of areas) {
    for (const name of row.split(/\s+/)) {
      if (name !== '' && name !== '.' && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

/** 一个预设的缩略图。 */
function Preview({ preset }: { preset: LayoutPreset }): ReactElement {
  const style = {
    gridTemplateColumns: `repeat(${preset.cols}, 1fr)`,
    gridTemplateRows: `repeat(${preset.rows}, 1fr)`,
    gridTemplateAreas: preset.areas.map((row) => `"${row}"`).join(' '),
  } as CSSProperties;
  return (
    <span className="dsh-invest-layout-preview" style={style}>
      {areaNames(preset.areas).map((area) => (
        <span key={area} className="dsh-invest-layout-cell" style={{ gridArea: area }} />
      ))}
    </span>
  );
}

/** 入参。 */
export interface LayoutDialogProps {
  readonly t: Translate;
  readonly layout: WorkspaceInfo;
  readonly position?: { left: number; top: number };
  readonly onSelect: (id: string) => void;
  readonly onCustom: (definition: LayoutDefinition) => void;
  readonly onSync: (kind: WorkspaceSyncKind, enabled: boolean) => void;
  readonly onClose: () => void;
}

/** 布局 + 同步的 popover。 */
export function LayoutDialog(props: LayoutDialogProps): ReactElement {
  const { t, layout, position, onSelect, onCustom, onSync, onClose } = props;
  const [custom, setCustom] = useState<readonly string[]>(['0-0']);
  const popoverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target) === true) return;
      // 触发按钮自己的 click 会 toggle;这里不能先关,否则永远打不开。
      // 只忽略布局按钮:回放等其他 action 点击时仍应关掉菜单。手机上的布局入口
      // 在 Vela 底栏(.vela-mb-item),不是 topbar 那颗按钮 —— 漏掉它会让再点一次
      // 先关后开,弹层关不上。
      if (target instanceof Element) {
        const trigger = target.closest('button.vela-widget-action-left, .vela-mobilebar button');
        if (trigger !== null && trigger.getAttribute('aria-label') === t('layout.title')) return;
      }
      onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose]);

  const toggleCustom = (key: string): void => {
    const next = custom.includes(key)
      ? custom.filter((item) => item !== key)
      : [...custom, key];
    setCustom(next);
  };

  const applyCustom = (): void => {
    if (custom.length === 0) return;
    onCustom(customLayout(custom));
    onClose();
  };

  return (
    <div
      ref={popoverRef}
      className="dsh-invest-layout-popover"
      role="dialog"
      aria-label={t('layout.title')}
      style={position === undefined ? undefined : { left: position.left, top: position.top, right: 'auto' }}
    >

      <span className="dsh-invest-layout-subtitle">{t('layout.splits')}</span>
      <div className="dsh-invest-layout-sections">
        {LAYOUT_SECTIONS.map((section) => (
          <div className="dsh-invest-layout-row" key={section.label}>
            <span className="dsh-invest-layout-count">{section.label}</span>
            <div className="dsh-invest-layout-variants">
              {section.presets.map((preset) => (
                <button
                  type="button"
                  key={preset.id}
                  className="dsh-invest-layout-preset"
                  data-active={layout.id === preset.id ? 'true' : 'false'}
                  data-layout={preset.id}
                  onClick={() => { onSelect(preset.id); }}
                  aria-label={t('layout.preset', { count: preset.label })}
                >
                  <Preview preset={preset} />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <span className="dsh-invest-layout-subtitle">{t('layout.custom')}</span>
      <div className="dsh-invest-layout-custom" aria-label={t('layout.custom')}>
        {Array.from({ length: 16 }, (_value, index) => {
          const key = `${Math.floor(index / 4)}-${index % 4}`;
          return (
            <button
              type="button"
              key={key}
              className="dsh-invest-layout-custom-cell"
              data-selected={custom.includes(key) ? 'true' : 'false'}
              onClick={() => { toggleCustom(key); }}
              aria-label={t('layout.customCell', { row: Math.floor(index / 4) + 1, col: (index % 4) + 1 })}
            />
          );
        })}
      </div>
      <div className="dsh-invest-layout-custom-actions">
        <span className="dsh-invest-layout-custom-count">{t('layout.selected', { count: custom.length })}</span>
        <button
          type="button"
          className="dsh-invest-layout-custom-button"
          onClick={() => { setCustom([]); }}
          disabled={custom.length === 0}
        >
          {t('layout.clear')}
        </button>
        <button
          type="button"
          className="dsh-invest-layout-custom-button"
          data-primary="true"
          onClick={applyCustom}
          disabled={custom.length === 0}
        >
          {t('layout.apply')}
        </button>
      </div>

      <div className="dsh-invest-layout-sync">
        <span className="dsh-invest-layout-subtitle">{t('layout.sync')}</span>
        <div className="dsh-invest-layout-sync-grid">
          {SYNC_KINDS.map(({ kind, label }) => {
            const on = layout.sync[kind] === true;
            return (
              <div key={kind} className="dsh-invest-layout-sync-row">
                <span>{t(label)}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  className="dsh-invest-layout-switch"
                  data-on={on ? 'true' : 'false'}
                  onClick={() => { onSync(kind, !on); }}
                >
                  {on ? t('layout.on') : t('layout.off')}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
