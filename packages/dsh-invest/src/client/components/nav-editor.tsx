/**
 * 自定义导航的弹层：列出全部页面卡片（图标 / 标题 / 说明 / 勾选 / 拖拽手柄）。
 *
 * 形态跟着导航组走：宽面板从**左侧**滑出，窄/矮面板从**底部**滑出。两份布局共用
 * 同一份 DOM，动画只由 `.dsh-invest-app[data-layout]` 选 `@keyframes` —— 不按宽度
 * 分支渲染，也不 remount，所以拖动中的列表不会因为窗口临界点被重置。
 *
 * 拖拽用手柄上的 pointer 事件（触摸与鼠标同一套），并用 `elementFromPoint` 找目标
 * 行；键盘用户可以在手柄上用 ArrowUp / ArrowDown 调整。纯排序函数
 * {@link moveRow} 单独导出，方便在没有布局的 jsdom 里钉住语义。
 *
 * @module dsh-invest/client/components/nav-editor
 */

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import { GripVertical, X } from 'lucide-react';
import type { InvestNavEntry } from '../invest/nav.ts';
import type { Translate } from '../i18n.ts';
import type { NavPreferenceInput } from '../../shared/nav.ts';

/** 编辑器里的一行。 */
export interface NavEditorRow {
  readonly entry: InvestNavEntry;
  readonly visible: boolean;
}

/** 入参。 */
export interface NavEditorProps {
  /** 初始行（完整列表，含隐藏项，按当前顺序）。只在挂载时读取一次。 */
  readonly rows: readonly NavEditorRow[];
  readonly t: Translate;
  /** 这个浏览器不能保存（隐私模式/被禁用）。 */
  readonly unavailable: boolean;
  /** 正在保存（按钮禁用 + 文案）。 */
  readonly saving: boolean;
  /** 保存失败的一句人话。 */
  readonly error?: string;
  readonly onCancel: () => void;
  /** 确认；父层负责保存与关闭。 */
  readonly onConfirm: (pages: readonly NavPreferenceInput[]) => void | Promise<void>;
}

/** 手柄点击后的拖动状态。 */
interface DragState {
  readonly id: string;
  readonly pointerId: number;
}

/**
 * 把 `fromId` 移到「插入位置 `toIndex`」。
 *
 * `toIndex` 是**移除之前**数组里的插入点（0..length），语义与拖放插入线一致：
 * 往下拖时目标索引用它后半段算 `index + 1`，往上拖时用前半段算 `index`。
 * 移除后如果插入点在原位置之后，要减一才不会跳过一格。
 * @param rows - 当前顺序。
 * @param fromId - 被拖动的页面 id。
 * @param toIndex - 移除前的插入下标。
 * @returns 新数组（不改原数组）。
 */
export function moveRowTo(
  rows: readonly NavEditorRow[],
  fromId: string,
  toIndex: number,
): NavEditorRow[] {
  const from = rows.findIndex((row) => row.entry.id === fromId);
  if (from < 0) return [...rows];
  const clamped = Math.max(0, Math.min(toIndex, rows.length));
  if (clamped === from || clamped === from + 1) return [...rows];
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return [...rows];
  const insert = from < clamped ? clamped - 1 : clamped;
  next.splice(insert, 0, moved);
  return next;
}

/** 取标题的当前字符串。 */
function titleOf(entry: InvestNavEntry): string {
  return typeof entry.title === 'function' ? entry.title() : entry.title;
}

/** 取说明的当前字符串。 */
function descriptionOf(entry: InvestNavEntry): string | undefined {
  if (entry.description === undefined) return undefined;
  return typeof entry.description === 'function' ? entry.description() : entry.description;
}

/**
 * 自定义导航弹层。
 * @param props - 见 {@link NavEditorProps}。
 * @returns 遮罩 + 侧/底弹层。
 */
export function NavEditor({
  rows: initialRows,
  t,
  saving,
  error,
  unavailable,
  onCancel,
  onConfirm,
}: NavEditorProps): ReactElement {
  /*
   * 只在首次挂载时把父层的顺序拷进草稿。编辑期间父层可能因为保存状态/语言变化
   * 重渲染 —— 每次都覆盖草稿会把用户刚拖的位置弹回去。
   */
  const [rows, setRows] = useState<NavEditorRow[]>(() => initialRows.map((row) => ({ ...row })));
  const [dragging, setDragging] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const titleId = useId();
  const hintId = useId();

  const visibleCount = rows.filter((row) => row.visible).length;
  const canSave = !saving && !unavailable && visibleCount > 0;

  // 打开时把焦点送到标题：读屏会念出对话框名字，鼠标/触摸用户也不会先撞上滚动区。
  useEffect(() => {
    /*
     * 弹层从屏幕外滑入；在动画第一帧聚焦标题会触发浏览器的「把焦点滚进视口」，
     * 整页会在动画开始前跳一下。preventScroll 把滚动从聚焦里摘掉 —— 弹层自己
     * 会滑进来，页面不该为它让位。
     */
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  // Esc 关闭。遮罩点击也关闭；两处都只取消本次草稿，不写盘。
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [onCancel]);

  const toggle = (id: string): void => {
    setRows((current) => current.map((row) => (
      row.entry.id === id ? { ...row, visible: !row.visible } : row
    )));
  };

  const onHandleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const from = rows[index];
    if (from === undefined) return;
    // 上移 = 插到前一项之前；下移 = 插到后一项之后（移除前的下标）。
    const toIndex = index + (event.key === 'ArrowUp' ? -1 : 2);
    setRows((current) => moveRowTo(current, from.entry.id, toIndex));
    // 焦点跟着页面走：手柄是同一个按钮（key=id），但列表重排后它在 DOM 里的位置变了。
    const node = sheetRef.current?.querySelector<HTMLButtonElement>(
      `[data-nav-handle="${from.entry.id}"]`,
    );
    node?.focus();
  };

  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>, id: string): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // 触摸/鼠标共用 pointer 捕获；手柄上 touch-action: none，拖动期间不滚列表。
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { id, pointerId: event.pointerId };
    setDragging(id);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    // jsdom 没有布局，elementFromPoint 不存在；真实浏览器里才做命中测试。
    const point = typeof document.elementFromPoint === 'function'
      ? document.elementFromPoint(event.clientX, event.clientY)
      : null;
    const target = point?.closest?.('[data-nav-row]') as HTMLElement | null;
    const targetId = target?.dataset['navId'];
    if (targetId === undefined || targetId === drag.id) return;
    const box = target?.getBoundingClientRect();
    const after = box !== undefined && event.clientY > box.top + box.height / 2;
    setRows((current) => {
      const to = current.findIndex((row) => row.entry.id === targetId);
      if (to < 0) return current;
      return moveRowTo(current, drag.id, to + (after ? 1 : 0));
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const current = dragRef.current;
    if (current === null) return;
    if (event.pointerId === current.pointerId) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    dragRef.current = null;
    setDragging(null);
  };

  const submit = (): void => {
    if (!canSave) return;
    void onConfirm(rows.map((row) => ({ id: row.entry.id, visible: row.visible })));
  };

  return (
    /*
     * 外层是「视口裁剪层」：sheet 从屏幕外滑入时，transform 会把它的盒子伸到
     * app 外面；绝对定位元素仍会计入**祖先的 scrollable overflow**，滚动容器
     * 会因此冒出一条滚动条（表现为弹层出现时整页横移几个像素）。这一层
     * overflow:hidden 把溢出关在自己里面，祖先的滚动高度不变。
     */
    <div className="dsh-invest-nav-editor-layer">
      <div className="dsh-invest-nav-editor-scrim" aria-hidden="true" onClick={onCancel} />
      <div
        ref={sheetRef}
        className="dsh-invest-nav-editor-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={hintId}
        data-dragging={dragging === null ? 'false' : 'true'}
      >
        <header className="dsh-invest-nav-editor-head">
          <h2
            id={titleId}
            ref={titleRef}
            className="dsh-invest-nav-editor-title"
            tabIndex={-1}
          >
            {t('nav.editor.title')}
          </h2>
          <button
            type="button"
            className="dsh-invest-nav-editor-close"
            aria-label={t('nav.editor.close')}
            title={t('nav.editor.close')}
            onClick={onCancel}
          >
            <X size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </header>
        <p id={hintId} className="dsh-invest-nav-editor-hint">{t('nav.editor.hint')}</p>
        <ul className="dsh-invest-nav-editor-list">
          {rows.map((row, index) => {
            const name = titleOf(row.entry);
            const description = descriptionOf(row.entry);
            return (
              <li
                key={row.entry.id}
                className="dsh-invest-nav-editor-row"
                data-nav-row="true"
                data-nav-id={row.entry.id}
                data-visible={row.visible ? 'true' : 'false'}
              >
                <button
                  type="button"
                  className="dsh-invest-nav-editor-handle"
                  data-nav-handle={row.entry.id}
                  aria-label={t('nav.editor.move', { name })}
                  aria-describedby={hintId}
                  title={t('nav.editor.moveHint')}
                  onPointerDown={(event) => { startDrag(event, row.entry.id); }}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onKeyDown={(event) => { onHandleKeyDown(event, index); }}
                >
                  <GripVertical size={16} strokeWidth={1.8} aria-hidden="true" />
                </button>
                <div className="dsh-invest-nav-editor-card">
                  <span className="dsh-invest-nav-editor-icon" aria-hidden="true">
                    {row.entry.icon?.(20, false)}
                  </span>
                  <div className="dsh-invest-nav-editor-text">
                    <span className="dsh-invest-nav-editor-name">{name}</span>
                    {description === undefined ? null : (
                      <span className="dsh-invest-nav-editor-description">{description}</span>
                    )}
                  </div>
                  <input
                    type="checkbox"
                    className="dsh-invest-nav-editor-toggle"
                    checked={row.visible}
                    aria-label={t('nav.editor.show', { name })}
                    onChange={() => { toggle(row.entry.id); }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
        {visibleCount > 0 ? null : (
          <p className="dsh-invest-nav-editor-alert" role="alert">{t('nav.editor.atLeastOne')}</p>
        )}
        {unavailable ? (
          <p className="dsh-invest-nav-editor-alert" role="alert">{t('nav.editor.unavailable')}</p>
        ) : null}
        {error === undefined ? null : (
          <p className="dsh-invest-nav-editor-alert" role="alert">
            {t('nav.editor.saveFailed', { message: error })}
          </p>
        )}
        <footer className="dsh-invest-nav-editor-foot">
          <button type="button" className="dsh-invest-nav-editor-action dsh-invest-nav-editor-cancel" onClick={onCancel}>
            {t('nav.editor.cancel')}
          </button>
          <button
            type="button"
            className="dsh-invest-nav-editor-action dsh-invest-nav-editor-save"
            disabled={!canSave}
            onClick={submit}
          >
            {saving ? t('nav.editor.saving') : t('nav.editor.confirm')}
          </button>
        </footer>
      </div>
    </div>
  );
}
