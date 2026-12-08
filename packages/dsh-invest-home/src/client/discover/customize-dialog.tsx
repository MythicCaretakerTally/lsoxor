// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「自定义首页」弹窗:目录顺序 + 每行启停/跨度/上移/下移 + 恢复默认 + 保存。
 *
 * 草稿**只在这里**:弹窗打开时从快照复制一份,关掉即丢;保存成功才关,409 之类的
 * 失败保留草稿并把原因说在弹窗里(用户不该因为一次冲突重排一遍)。
 *
 * 保存发的是**完整 order**(目录/默认 id 各一次,含禁用的;已卸载插件的残留行不列,
 * 宿主会按原相对顺序补在末尾)+ 用户真的改过的 per-card 补丁 + `baseRevision`。
 * `baseRevision` 取**保存那一刻**的快照 revision,不是打开时那一份 —— 别处保存后
 * 控制 dataset 推来的新快照会自动成为下一次保存的基准。
 *
 * 读不到快照(还没首帧 / 同步不可用)时整份界面只读:把默认值画成「当前布局」是在
 * 告诉用户一个还没读到的答案。
 *
 * @module dsh-invest-home/client/discover/customize-dialog
 */

import { createElement, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { Button, Modal, Switch } from '@deepseek-ai/dsh-client-ui-primitives';
import type { HomeCardView } from '../../shared/cards.ts';
import type { HomeLayoutPatch, HomeLayoutSnapshot } from '../../host/registry.ts';
import { interpolate } from '../i18n.ts';
import { DICT_EN } from '../i18nEn.ts';
import { DICT_ZH, type DictKey } from '../i18nZh.ts';

/** 弹窗 props。 */
export interface CustomizeDialogProps {
  readonly open: boolean;
  /** 当前布局;`undefined` 表示还没收到首帧(只读)。 */
  readonly snapshot: HomeLayoutSnapshot | undefined;
  /** 标题;缺省用字典里的「自定义首页」。 */
  readonly title?: string;
  readonly locale?: string;
  onClose(): void;
  /** 一次 `PUT /layout`;失败按 `code` 显示,409 不清草稿。 */
  onSave(patch: HomeLayoutPatch): Promise<HomeLayoutSnapshot>;
  /** 恢复默认(`POST /reset`);缺席时不画这个按钮。 */
  onReset?(baseRevision?: number): Promise<HomeLayoutSnapshot>;
}

/** 草稿里的一行。 */
interface DraftRow {
  readonly id: string;
  readonly name: HomeCardView['name'];
  readonly enabled: boolean;
  readonly span: 1 | 2;
}

/** 草稿:行(顺序即保存的 order)与用户动过启停/跨度的 id。 */
interface DraftState {
  readonly rows: readonly DraftRow[];
  readonly touched: ReadonlySet<string>;
}

/** 按语言取字典(与容器同一套缺省:缺语言时中文)。 */
function dictionaryFor(locale: string | undefined): Readonly<Record<DictKey, string>> {
  return locale !== undefined && locale.toLowerCase().startsWith('en') ? DICT_EN : DICT_ZH;
}

/** 一行的标题。 */
function titleOf(row: DraftRow, locale: string | undefined): string {
  const zh = row.name.zh;
  return locale !== undefined && locale.toLowerCase().startsWith('en') ? row.name.en : zh;
}

/** 把目录视图折成草稿行。 */
function rowOf(view: HomeCardView): DraftRow {
  return { id: view.local, name: view.name, enabled: view.enabled, span: view.span };
}

/**
 * 把最新快照并进草稿。
 *
 * 用户动过的行保留他的启停/跨度(否则别人保存一次就把草稿冲掉);没动过的行跟随
 * 新快照。新增的目录卡追加在末尾,目录里没有的残留行不进来 —— 弹窗只列目录。
 * @param current - 当前草稿;第一次打开时为 undefined。
 * @param snapshot - 最新快照。
 * @returns 合并后的草稿。
 */
function mergeDraft(current: DraftState | undefined, snapshot: HomeLayoutSnapshot): DraftState {
  const views = new Map(snapshot.catalog.map((view) => [view.local, view]));
  if (current === undefined) {
    return { rows: snapshot.catalog.map(rowOf), touched: new Set() };
  }
  const rows: DraftRow[] = [];
  const seen = new Set<string>();
  for (const row of current.rows) {
    const view = views.get(row.id);
    if (view === undefined || seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(current.touched.has(row.id) ? { ...row, name: view.name } : rowOf(view));
  }
  for (const view of snapshot.catalog) {
    if (seen.has(view.local)) continue;
    seen.add(view.local);
    rows.push(rowOf(view));
  }
  return {
    rows,
    touched: new Set([...current.touched].filter((id) => seen.has(id))),
  };
}

/** 异常里的结构化 code(与 `HomeLayoutError` 同形)。 */
function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** 异常的一句可读文本。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 自定义首页弹窗。
 * @param props - 开关、快照、保存/重置回调。
 * @returns 宿主 `Modal` 里的布局编辑器。
 */
export function CustomizeDialog(props: CustomizeDialogProps): ReactElement {
  const { open, snapshot, locale, onClose, onSave, onReset } = props;
  const t = (key: DictKey): string => dictionaryFor(locale)[key];
  const [draft, setDraft] = useState<DraftState | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  // 每次开关都清掉上一轮的失败原因与进行中标记;关掉时连草稿一起丢。
  useEffect(() => {
    setError(undefined);
    setBusy(false);
    if (!open) setDraft(undefined);
  }, [open]);

  // 首帧到位/布局被别处改过时把新快照并进草稿,但不清用户动过的行。
  useEffect(() => {
    if (!open || snapshot === undefined) return;
    setDraft((current) => mergeDraft(current, snapshot));
  }, [open, snapshot]);

  const unavailable = snapshot === undefined || snapshot.status === 'unavailable';
  const readOnly = unavailable || busy;

  /** 改一行的启停(记进 touched,保存时只发改过的卡)。 */
  const setEnabled = (id: string, enabled: boolean): void => {
    setDraft((current) => {
      if (current === undefined) return current;
      return {
        rows: current.rows.map((row) => (row.id === id ? { ...row, enabled } : row)),
        touched: new Set(current.touched).add(id),
      };
    });
  };

  /** 在 1 / 2 列之间切。 */
  const toggleSpan = (id: string): void => {
    setDraft((current) => {
      if (current === undefined) return current;
      return {
        rows: current.rows.map((row) => (row.id === id ? { ...row, span: row.span === 2 ? 1 : 2 } : row)),
        touched: new Set(current.touched).add(id),
      };
    });
  };

  /** 与相邻行交换位置(只改顺序,不记 touched)。 */
  const move = (id: string, delta: -1 | 1): void => {
    setDraft((current) => {
      if (current === undefined) return current;
      const index = current.rows.findIndex((row) => row.id === id);
      const next = index + delta;
      if (index < 0 || next < 0 || next >= current.rows.length) return current;
      const rows = [...current.rows];
      const moved = rows[index];
      const other = rows[next];
      if (moved === undefined || other === undefined) return current;
      rows[index] = other;
      rows[next] = moved;
      return { rows, touched: current.touched };
    });
  };

  /** 把草稿折成 wire 补丁。 */
  function patchOf(current: DraftState, base: HomeLayoutSnapshot): HomeLayoutPatch {
    const cards: Record<string, { enabled?: boolean; span?: 1 | 2 }> = {};
    for (const row of current.rows) {
      if (!current.touched.has(row.id)) continue;
      const view = base.catalog.find((one) => one.local === row.id);
      if (view === undefined) continue;
      const change: { enabled?: boolean; span?: 1 | 2 } = {};
      if (row.enabled !== view.enabled) change.enabled = row.enabled;
      if (row.span !== view.span) change.span = row.span;
      if (change.enabled !== undefined || change.span !== undefined) cards[row.id] = change;
    }
    return {
      baseRevision: base.revision,
      order: current.rows.map((row) => row.id),
      ...(Object.keys(cards).length === 0 ? {} : { cards }),
    };
  }

  /** 失败原因:409 用「等布局同步」的固定句子,其余带上服务给的消息。 */
  function errorTextOf(caught: unknown, key: 'cards.customize.saveFailed' | 'cards.customize.resetFailed'): string {
    return codeOf(caught) === 'stale-revision'
      ? t('cards.customize.stale')
      : interpolate(t(key), { message: messageOf(caught) });
  }

  /** 保存:成功即关;失败保留草稿与开关状态。 */
  async function submit(): Promise<void> {
    if (readOnly || draft === undefined || snapshot === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSave(patchOf(draft, snapshot));
      onClose();
    } catch (caught) {
      setBusy(false);
      setError(errorTextOf(caught, 'cards.customize.saveFailed'));
    }
  }

  /** 恢复默认:把 revision 一起交给宿主做冲突检查。 */
  async function restore(): Promise<void> {
    if (onReset === undefined || readOnly || snapshot === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      await onReset(snapshot.revision);
      onClose();
    } catch (caught) {
      setBusy(false);
      setError(errorTextOf(caught, 'cards.customize.resetFailed'));
    }
  }

  const statusText = snapshot === undefined
    ? t('cards.customize.syncing')
    : snapshot.status === 'unavailable' ? t('cards.customize.unavailable') : undefined;

  const rows: ReactNode = draft === undefined || statusText !== undefined
    ? createElement('p', { className: 'dsh-invest-home-customize-status', role: 'status' }, statusText ?? t('cards.customize.syncing'))
    : createElement('div', { className: 'dsh-invest-home-customize-list' },
      draft.rows.map((row, index) => {
        const title = titleOf(row, locale);
        return createElement('div', {
          key: row.id,
          className: 'dsh-invest-home-customize-row',
          'data-card-id': row.id,
        },
        createElement('span', { className: 'dsh-invest-home-customize-row-title' }, title),
        createElement(Switch, {
          checked: row.enabled,
          onChange: (next: boolean) => { setEnabled(row.id, next); },
          label: title,
          disabled: readOnly,
        }),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-home-customize-row-action',
          'aria-label': interpolate(t('cards.customize.up'), { title }),
          disabled: readOnly || index === 0,
          onClick: () => { move(row.id, -1); },
        }, '↑'),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-home-customize-row-action',
          'aria-label': interpolate(t('cards.customize.down'), { title }),
          disabled: readOnly || index === draft.rows.length - 1,
          onClick: () => { move(row.id, 1); },
        }, '↓'),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-home-customize-row-span',
          'aria-label': interpolate(t('cards.customize.span'), { title }),
          disabled: readOnly,
          onClick: () => { toggleSpan(row.id); },
        }, row.span === 2 ? t('cards.customize.spanTwo') : t('cards.customize.spanOne')));
      }));

  const footer = createElement('div', { className: 'dsh-invest-home-customize-actions' },
    onReset === undefined
      ? null
      : createElement(Button, {
        variant: 'ghost',
        disabled: readOnly,
        onClick: () => { void restore(); },
      }, t('cards.customize.reset')),
    createElement(Button, {
      variant: 'ghost',
      disabled: busy,
      onClick: onClose,
    }, t('cards.customize.cancel')),
    createElement(Button, {
      variant: 'primary',
      disabled: readOnly,
      onClick: () => { void submit(); },
    }, busy ? t('cards.customize.saving') : t('cards.customize.save')));

  return createElement(Modal, {
    open,
    onClose,
    title: props.title ?? t('cards.customize.title'),
    closeLabel: t('cards.customize.close'),
    className: 'dsh-invest-home-customize-dialog',
    footer,
  }, createElement('div', { className: 'dsh-invest-home-customize' },
    rows,
    error === undefined
      ? null
      : createElement('p', { className: 'dsh-invest-home-customize-error', role: 'alert' }, error),
    readOnly && !unavailable
      ? createElement('p', { className: 'dsh-invest-home-customize-hint', role: 'status' },
        t('cards.customize.saving'))
      : null));
}
