// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 提供商选择器：一个可搜索的分组列表，替代原生 `<select>`。
 *
 * CCXT 有几百个交易所，原生 select 既不能搜索，也不能把「已配置」与其余分开；
 * 而配置页的默认动作是「找到我那一项」。所以触发器只显示当前项，弹层里先搜索、
 * 再按「已配置 / 全部」分组。
 *
 * 弹层 portal 到 `body`：对话框正文是滚动容器，留在里面会被 `overflow` 裁掉。
 * Esc 交给宿主的 `useModalLayer`（只关最上层），因此打开它不会把整个设置关掉。
 *
 * @module dsh-invest/client/components/provider-picker
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives';
import { Check, ChevronDown, Search } from 'lucide-react';
import type { ProviderConfigView } from '../../shared/provider-config.ts';
import { resolveText, type LocalizedText } from '../../shared/locale.ts';
import type { Translate } from '../i18n.ts';

/** 弹层至少这么宽（触发器更宽时跟触发器同宽）。 */
const POPUP_MIN_WIDTH = 320;
/** 弹层高度上限；空间不够时收缩。 */
const POPUP_MAX_HEIGHT = 340;
/** 离视口边缘的最小距离。 */
const EDGE = 8;

/** 字段文案：`LocalizedText` 跟当前语言。 */
function textOf(value: LocalizedText, t: Translate): string {
  return resolveText(value, t.locale ?? 'zh');
}

/** 搜索匹配：名称、id、插件包名。 */
function matches(view: ProviderConfigView, needle: string): boolean {
  if (needle === '') return true;
  return view.id.toLowerCase().includes(needle)
    || view.label.zh.toLowerCase().includes(needle)
    || view.label.en.toLowerCase().includes(needle)
    || (view.plugin ?? '').toLowerCase().includes(needle);
}

/** 弹层的位置；`bottom` 与 `top` 二选一（向上翻时用 bottom）。 */
interface PopupPosition {
  readonly left: number;
  readonly width: number;
  readonly maxHeight: number;
  readonly top?: number;
  readonly bottom?: number;
}

/** 选择器入参。 */
export interface ProviderPickerProps {
  readonly t: Translate;
  /** 全部 provider（已按「已配置优先」排序）。 */
  readonly views: readonly ProviderConfigView[];
  /** 当前选中项；缺省取第一个。 */
  readonly selectedId: string | undefined;
  readonly onSelect: (id: string) => void;
}

/**
 * 提供商选择器。
 * @param props - 见 {@link ProviderPickerProps}。
 * @returns 触发器 + 按需挂载的弹层。
 */
export function ProviderPicker({ t, views, selectedId, onSelect }: ProviderPickerProps): ReactElement {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<PopupPosition | undefined>(undefined);

  const selected = views.find((view) => view.id === selectedId) ?? views[0];
  const needle = query.trim().toLowerCase();
  const filtered = views.filter((view) => matches(view, needle));
  const configured = filtered.filter((view) => view.configured);
  const others = filtered.filter((view) => !view.configured);
  const flat = [...configured, ...others];
  const listboxId = 'dsh-invest-provider-picker-list';

  const close = useCallback((): void => { setOpen(false); }, []);
  useModalLayer(popRef, open, close);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(undefined);
      return;
    }
    const update = (): void => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect === undefined) return;
      const width = Math.min(Math.max(rect.width, POPUP_MIN_WIDTH), Math.max(POPUP_MIN_WIDTH, window.innerWidth - EDGE * 2));
      const left = Math.min(Math.max(EDGE, rect.left), Math.max(EDGE, window.innerWidth - width - EDGE));
      const below = window.innerHeight - rect.bottom - EDGE * 2;
      const above = rect.top - EDGE * 2;
      const flipUp = below < 180 && above > below;
      const maxHeight = Math.max(140, Math.min(POPUP_MAX_HEIGHT, flipUp ? above : below));
      setPosition({
        left,
        width,
        maxHeight,
        ...(flipUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target === null) return;
      if (popRef.current?.contains(target) === true) return;
      if (triggerRef.current?.contains(target) === true) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => { document.removeEventListener('pointerdown', onPointerDown, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActive((current) => Math.min(current, Math.max(0, flat.length - 1)));
  }, [open, flat.length]);

  const openPicker = (): void => {
    // 用未过滤的 views 定位：query 会在同一次点击里被清空，拿 filtered 列表会错位。
    const index = views.findIndex((view) => view.id === selected?.id);
    setQuery('');
    setActive(index < 0 ? 0 : index);
    setOpen(true);
  };

  const choose = (view: ProviderConfigView): void => {
    onSelect(view.id);
    setOpen(false);
  };

  const optionId = (view: ProviderConfigView): string => `provider-picker-option-${view.id}`;

  const group = (label: string, entries: readonly ProviderConfigView[], offset: number): ReactElement | null => {
    if (entries.length === 0) return null;
    return (
      <div className="dsh-invest-provider-picker-group" role="presentation">
        <span className="dsh-invest-provider-picker-group-label">
          {label}
          <span className="dsh-invest-provider-picker-group-count">{entries.length}</span>
        </span>
        {entries.map((view, index) => {
          const order = offset + index;
          return (
            <button
              key={view.id}
              type="button"
              role="option"
              id={optionId(view)}
              data-testid={`provider-config-picker-option-${view.id}`}
              className="dsh-invest-provider-picker-option"
              aria-selected={view.id === selected?.id}
              data-active={order === active}
              data-configured={view.configured}
              onMouseEnter={() => { setActive(order); }}
              onClick={() => { choose(view); }}
            >
              <span className="dsh-invest-provider-picker-dot" data-configured={view.configured} aria-hidden="true" />
              <span className="dsh-invest-provider-picker-option-main">
                <span className="dsh-invest-provider-picker-option-name">{textOf(view.label, t)}</span>
                <code className="dsh-invest-provider-picker-option-id">{view.id}</code>
              </span>
              {view.configured ? <Check className="dsh-invest-provider-picker-check" size={13} aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="dsh-invest-provider-picker"
        data-testid="provider-config-picker-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={views.length === 0}
        onClick={() => { if (open) setOpen(false); else openPicker(); }}
      >
        <span className="dsh-invest-provider-picker-dot" data-configured={selected?.configured === true} aria-hidden="true" />
        <span className="dsh-invest-provider-picker-main">
          <span className="dsh-invest-provider-picker-name">
            {selected === undefined ? t('prefs.providers.noMatch') : textOf(selected.label, t)}
          </span>
          <span className="dsh-invest-provider-picker-sub">
            {selected === undefined ? null : (
              <>
                <code className="dsh-invest-provider-picker-id">{selected.id}</code>
                {selected.plugin === undefined ? null : (
                  <span className="dsh-invest-provider-picker-plugin">{selected.plugin}</span>
                )}
              </>
            )}
          </span>
        </span>
        <ChevronDown className="dsh-invest-provider-picker-chevron" size={15} aria-hidden="true" data-open={open} />
      </button>
      {open && position !== undefined ? createPortal(
        <div
          ref={popRef}
          className="dsh-invest-provider-picker-pop"
          data-testid="provider-config-picker"
          style={{
            left: `${position.left}px`,
            width: `${position.width}px`,
            maxHeight: `${position.maxHeight}px`,
            ...(position.top === undefined ? {} : { top: `${position.top}px` }),
            ...(position.bottom === undefined ? {} : { bottom: `${position.bottom}px` }),
          }}
        >
          <div className="dsh-invest-provider-picker-search">
            <Search size={13} aria-hidden="true" />
            <input
              data-testid="provider-config-search"
              data-modal-autofocus
              value={query}
              placeholder={t('prefs.providers.searchPlaceholder')}
              spellCheck={false}
              aria-label={t('prefs.providers.pickerSearch')}
              aria-controls={listboxId}
              aria-activedescendant={flat[active] === undefined ? undefined : optionId(flat[active])}
              onChange={(event) => { setQuery(event.currentTarget.value); setActive(0); }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setActive((current) => Math.min(current + 1, Math.max(0, flat.length - 1)));
                  return;
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setActive((current) => Math.max(0, current - 1));
                  return;
                }
                if (event.key === 'Enter') {
                  const target = flat[active];
                  if (target === undefined) return;
                  event.preventDefault();
                  choose(target);
                }
              }}
            />
          </div>
          <div className="dsh-invest-provider-picker-list" role="listbox" id={listboxId} aria-label={t('prefs.providers.pickerSearch')}>
            {flat.length === 0 ? (
              <p className="dsh-invest-provider-picker-empty">{t('prefs.providers.noMatch')}</p>
            ) : (
              <>
                {group(t('prefs.providers.groupConfigured'), configured, 0)}
                {group(t('prefs.providers.groupAll'), others, configured.length)}
              </>
            )}
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
