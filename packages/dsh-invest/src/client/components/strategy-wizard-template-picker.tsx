// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 创建策略向导里的模板下拉框。
 *
 * 策略数量可以很多,而这一步只需要「选一个」——所以列表按页渲染:打开时先画一页,
 * 滚到接近底部再自动补一页。搜索与「加载更多」是同一份过滤结果上的两个入口:
 * 搜索改变结果集时必须把页码重置,否则用户会看到上一次搜索的第 N 页。
 *
 * 面板放在文档流里而不是浮层:向导正文自己有 `overflow-y: auto`,
 * 绝对定位的下拉会被它裁掉;展开在触发按钮下面虽然会把后面的字段往下推,
 * 但滚到哪都能看见,也不需要在 portal 里再维护一套定位。
 *
 * @module dsh-invest/client/components/strategy-wizard-template-picker
 */

import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { Translate } from '../i18n.ts';
import type { StrategyView } from '../trading-workspace.ts';

/** 每页条数。 */
const PAGE_SIZE = 12;

/** 入参。 */
export interface TemplatePickerProps {
  readonly t: Translate;
  /** 可复制的已有策略;顺序就是 `StrategyView` 列表的顺序。 */
  readonly templates: readonly StrategyView[];
  /** 当前选中的模板 id。 */
  readonly selectedId?: string | undefined;
  /** 选中一个模板。 */
  readonly onPick: (item: StrategyView) => void;
}

/** 搜索用的字段:名称、slug、描述与标签。 */
function matches(item: StrategyView, query: string): boolean {
  if (query === '') return true;
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  const tags = item.strategy.tags ?? [];
  return [item.name, item.slug, item.strategy.description ?? '', ...tags]
    .some((field) => field.toLowerCase().includes(needle));
}

/**
 * 模板下拉框。
 * @param props - 见 {@link TemplatePickerProps}。
 * @returns 触发按钮与展开后的列表。
 */
export function TemplatePicker({ t, templates, selectedId, onPick }: TemplatePickerProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listId = useId();
  const selected = templates.find((item) => item.id === selectedId);

  const filtered = useMemo(
    () => templates.filter((item) => matches(item, query)),
    [templates, query],
  );
  const visible = filtered.slice(0, limit);

  // 换搜索词或重新打开都从第一页开始:沿用上一次的页码会跳过结果。
  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [query, open]);

  /*
   * 点面板外面收起。向导正文里还有别的控件,不收起会让模板列表盖住它们。
   * 用 pointerdown 而不是 click:点在选项上的 click 会先被这里判成「外面」而收起。
   */
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && wrapperRef.current?.contains(event.target) === true) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => { document.removeEventListener('pointerdown', onPointerDown); };
  }, [open]);

  /*
   * Esc 先收起下拉,不把整个向导的「放弃创建?」叫出来。捕获阶段拦下,
   * 宿主的 Modal 是冒泡监听(宿主注释:菜单在自己的捕获阶段处理 Esc)。
   */
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => { document.removeEventListener('keydown', onKeyDown, true); };
  }, [open]);

  const loadMore = (): void => {
    setLimit((current) => (current >= filtered.length ? current : Math.min(current + PAGE_SIZE, filtered.length)));
  };

  const choose = (item: StrategyView): void => {
    onPick(item);
    setOpen(false);
    setQuery('');
    // 选项按钮选完就卸载了;焦点回到触发按钮,键盘用户不会掉到 body。
    triggerRef.current?.focus();
  };

  return (
    <div className="dsh-invest-wizard-template-picker" ref={wrapperRef} data-testid="wizard-template-picker">
      <button
        ref={triggerRef}
        type="button"
        className="dsh-invest-wizard-template-trigger"
        data-testid="wizard-template-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => { setOpen((current) => !current); }}
      >
        <span className="dsh-invest-wizard-template-trigger-copy">
          <strong>{selected?.name ?? t('trading.wizard.template.pick')}</strong>
          {selected === undefined ? null : <small>{selected.slug}</small>}
        </span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>

      {open ? (
        <div className="dsh-invest-wizard-template-panel" data-testid="wizard-template-panel">
          <label className="dsh-invest-wizard-search dsh-invest-wizard-search-inset">
            <Search size={12} aria-hidden="true" />
            <input
              data-testid="wizard-template-search"
              autoComplete="off"
              autoFocus
              aria-label={t('trading.wizard.template.search')}
              placeholder={t('trading.wizard.template.search')}
              value={query}
              onChange={(event) => { setQuery(event.target.value); }}
            />
          </label>
          {templates.length === 0 ? (
            <p className="dsh-invest-wizard-empty" data-testid="wizard-template-empty">{t('trading.wizard.template.empty')}</p>
          ) : (
            <div
              id={listId}
              className="dsh-invest-wizard-template-list"
              data-testid="wizard-template-list"
              role="listbox"
              aria-label={t('trading.wizard.template.title')}
              onScroll={(event) => {
                const list = event.currentTarget;
                // 离底 24px 就取下一页:滚动是「自动分页」的唯一触发点,不再要求用户点按钮。
                if (list.scrollTop + list.clientHeight >= list.scrollHeight - 24) loadMore();
              }}
            >
              {visible.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={item.id === selectedId}
                  className="dsh-invest-wizard-template-option"
                  data-testid={`wizard-template-${item.id}`}
                  onClick={() => { choose(item); }}
                >
                  <strong>{item.name}</strong>
                  <small>{t('trading.wizard.template.copyHint', { slug: item.slug, executorSessions: item.executorSessions.length })}</small>
                </button>
              ))}
              {filtered.length === 0 ? (
                <p className="dsh-invest-wizard-empty" data-testid="wizard-template-no-match">{t('trading.wizard.template.noMatch')}</p>
              ) : null}
              {limit < filtered.length ? (
                <button type="button" className="dsh-invest-wizard-template-more" data-testid="wizard-template-more" onClick={loadMore}>
                  {t('trading.wizard.template.loadMore', { remaining: filtered.length - limit })}
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
