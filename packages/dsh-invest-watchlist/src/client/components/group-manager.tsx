// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选分组管理 + 分享。
 *
 * 这个文件只处理「分组」这一层：排序/颜色/描述/删除/分享。行情与文档写入由
 * 自选表面传入（`onPatch` / `loadQuotes`），所以管理页不会自己再开一条读取链。
 *
 * 分享图片是画出来的，不是 html2canvas：宿主里没有截图库，而这里的内容是一张
 * 可预测的长卡片（标题 + 行），用 canvas 画能保证字体/颜色/长图在导出时一致。
 *
 * @module dsh-invest-watchlist/client/components/group-manager
 */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Image as ImageIcon,
  Pencil,
  Share2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  WatchlistDocument,
  WatchlistGroup,
  WatchlistItem,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import type { Translate } from '../i18n.ts';
import { quoteKeyOf } from '../query.ts';
import { formatSigned } from '../grid.ts';
import { GROUP_COLORS, GROUP_COLOR_HEX } from '../group-colors.ts';
import { groupChangeOf, copyText, markdownOf } from '../group-share.ts';
import { deleteGroupTree, groupItemsOf, groupSiblings, moveGroupAmongSiblings } from '../group-ops.ts';
import { GroupShareImage } from './group-share-image.tsx';

/** 今天（本地日历）的键。 */
function todayKey(now: number): string {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 浏览过的天数。 */
function browseDaysOf(group: WatchlistGroup): number {
  return Object.keys(group.views ?? {}).length;
}

/** 今天在这个分组里被选中的次数。 */
function todayViewsOf(group: WatchlistGroup, now: number): number {
  return group.views?.[todayKey(now)] ?? 0;
}

/** 截到 60 个词（按空白切词；中文句子通常算一个词）。 */
function clampWords(text: string, max = 60): string {
  const words = text.trim().split(/\s+/).filter((one) => one !== '');
  return words.slice(0, max).join(' ');
}

/** 管理分组浮层。 */
export interface GroupManagerProps {
  readonly groups: readonly WatchlistGroup[];
  readonly items: readonly WatchlistItem[];
  readonly quotes: ReadonlyMap<string, WatchlistQuote>;
  readonly t: Translate;
  readonly locale: string;
  readonly now?: number;
  readonly loadQuotes?: (ids: readonly string[]) => Promise<readonly WatchlistQuote[]>;
  /**
   * 写分组/成员的变化。
   *
   * 入参用**当前文档**算:管理页打开时手上那份可能比服务端旧,直接提交算好的
   * 数组会把另一个窗口刚加的组盖掉。
   */
  readonly onPatch: (build: (document: WatchlistDocument) => {
    readonly groups?: readonly WatchlistGroup[];
    readonly items?: readonly WatchlistItem[];
  } | undefined) => void;
  readonly onDeleted?: (groupId: string) => void;
  readonly onNotify: (message: string) => void;
  readonly onClose: () => void;
}

export function GroupManager(props: GroupManagerProps): ReactElement {
  const { groups, items, quotes, t, locale, onPatch, onNotify, onClose } = props;
  const now = props.now ?? Date.now();
  const [sortMode, setSortMode] = useState<'manual' | 'auto'>('manual');
  const [editing, setEditing] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [shareId, setShareId] = useState<string | null>(null);
  const [imageId, setImageId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, WatchlistQuote>>(new Map());
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const loadQuotesRef = useRef(props.loadQuotes);
  loadQuotesRef.current = props.loadQuotes;

  const allQuotes = useMemo(() => new Map([...quotes, ...loaded]), [quotes, loaded]);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [onClose]);

  useEffect(() => {
    const load = loadQuotesRef.current;
    if (load === undefined) return;
    const ids = [...new Set(items.map((item) => quoteKeyOf(item)))];
    if (ids.length === 0) return;
    let alive = true;
    void load(ids).then((list) => {
      if (alive) setLoaded(new Map(list.map((quote) => [quote.key, quote])));
    }).catch(() => { /* 没有行情就显示 — */ });
    return () => { alive = false; };
  }, [items]);

  const siblingsOf = (group: WatchlistGroup): readonly WatchlistGroup[] =>
    groupSiblings(groups, group);

  const move = (group: WatchlistGroup, delta: -1 | 1): void => {
    onPatch((document) => {
      const next = moveGroupAmongSiblings(document.groups, group.id, delta);
      return next === undefined ? undefined : { groups: next };
    });
  };

  const autoSort = (): void => {
    onPatch((document) => {
      const next = [...document.groups]
        .sort((a, b) => browseDaysOf(b) - browseDaysOf(a) || a.order - b.order || a.name.localeCompare(b.name));
      const orders = new Map(next.map((one, index) => [one.id, index]));
      return {
        groups: document.groups.map((one) => (orders.has(one.id) ? { ...one, order: orders.get(one.id)! } : one)),
      };
    });
    setSortMode('auto');
  };

  const update = (groupId: string, patch: Partial<WatchlistGroup>): void => {
    onPatch((document) => ({
      groups: document.groups.map((one) => (one.id === groupId ? { ...one, ...patch } : one)),
    }));
  };

  const startEdit = (group: WatchlistGroup): void => {
    setEditing(group.id);
    setDescriptionDraft(group.description ?? '');
  };

  const saveEdit = (group: WatchlistGroup): void => {
    update(group.id, { description: clampWords(descriptionDraft) || undefined });
    setEditing(null);
  };

  const confirmDelete = (group: WatchlistGroup): void => {
    onPatch((document) => {
      const next = deleteGroupTree(document.groups, document.items, group.id);
      return next === undefined ? undefined : { groups: next.groups, items: next.items };
    });
    setDeleteId(null);
    props.onDeleted?.(group.id);
  };

  const shareMarkdown = async (group: WatchlistGroup): Promise<void> => {
    const ok = await copyText(markdownOf(group, groups, items, allQuotes, t, locale, now));
    onNotify(ok ? t('group.copied') : t('group.copyFailed'));
    setShareId(null);
  };

  const imageGroup = imageId === null ? undefined : groups.find((one) => one.id === imageId);
  const ordered = [...groups].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

  return createPortal(
    <div className="dsh-invest-watchlist-manager-backdrop" role="presentation">
      <div className="dsh-invest-watchlist-manager" role="dialog" aria-modal="true" aria-label={t('group.manageTitle')} data-testid="group-manager">
        <div className="dsh-invest-watchlist-manager-head">
          <div>
            <h2>{t('group.manageTitle')}</h2>
            <p>{t('group.manageSubtitle', { n: groups.length, m: items.length })}</p>
          </div>
          <button ref={closeRef} type="button" className="dsh-invest-watchlist-icon-button" data-testid="group-manager-close" onClick={onClose} aria-label={t('group.close')} title={t('group.close')}>
            <X size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
        <div className="dsh-invest-watchlist-manager-tools">
          <button type="button" className={`dsh-invest-watchlist-manager-sort${sortMode === 'manual' ? ' is-active' : ''}`} onClick={() => setSortMode('manual')}>
            <SlidersHorizontal size={14} aria-hidden="true" />{t('group.sortManual')}
          </button>
          <button type="button" className={`dsh-invest-watchlist-manager-sort${sortMode === 'auto' ? ' is-active' : ''}`} onClick={autoSort} title={t('group.sortAutoHint')}>
            <ArrowDown size={14} aria-hidden="true" />{t('group.sortAuto')}
          </button>
        </div>
        <div className="dsh-invest-watchlist-manager-list">
          {ordered.length === 0 ? <div className="dsh-invest-watchlist-detail-empty">{t('group.empty')}</div> : null}
          {ordered.map((group) => {
            const days = browseDaysOf(group);
            const today = todayViewsOf(group, now);
            const change = groupChangeOf(group.id, groups, items, allQuotes);
            const siblings = siblingsOf(group);
            const at = siblings.findIndex((one) => one.id === group.id);
            const depth = group.parentId === null ? 0 : 1;
            return (
              <div className="dsh-invest-watchlist-manager-row" key={group.id} data-testid={`group-manager-row-${group.id}`} style={{ paddingLeft: 16 + depth * 18 }}>
                <div className="dsh-invest-watchlist-manager-main">
                  <div className="dsh-invest-watchlist-manager-title">
                    <span className="dsh-invest-watchlist-manager-dot" style={{ background: GROUP_COLOR_HEX[group.color ?? 'accent'] }} />
                    <strong>{group.name}</strong>
                    {group.dynamic === undefined ? null : <span className="dsh-invest-watchlist-manager-tag">{t('group.dynamicTag')}</span>}
                    <span className={`dsh-invest-watchlist-manager-change ${change === undefined ? '' : change >= 0 ? 'is-up' : 'is-down'}`}>
                      {t('group.todayChange')} {change === undefined ? '—' : formatSigned(change, locale, '%')}
                    </span>
                  </div>
                  <div className="dsh-invest-watchlist-manager-meta">
                    <span>{t('group.views', { n: days })}</span>
                    <span>{t('group.todayViews', { n: today })}</span>
                    {group.description === undefined || group.description === ''
                      ? <span className="is-mute">{t('group.noDescription')}</span>
                      : <span className="dsh-invest-watchlist-manager-desc">{group.description}</span>}
                  </div>
                  {editing === group.id ? (
                    <div className="dsh-invest-watchlist-manager-edit">
                      <input
                        autoFocus
                        value={descriptionDraft}
                        placeholder={t('group.descriptionPlaceholder')}
                        aria-label={t('group.description')}
                        onChange={(event) => setDescriptionDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') saveEdit(group);
                          if (event.key === 'Escape') setEditing(null);
                        }}
                      />
                      <span>{t('group.words', { n: Math.min(60, descriptionDraft.split(/\s+/).filter(Boolean).length) })}</span>
                      <button type="button" className="dsh-invest-watchlist-manager-primary" onClick={() => saveEdit(group)}>{t('group.save')}</button>
                    </div>
                  ) : null}
                  <div className="dsh-invest-watchlist-manager-colors" aria-label={t('group.color')}>
                    {GROUP_COLORS.map((color) => (
                      <button
                        key={color.id}
                        type="button"
                        className={`dsh-invest-watchlist-manager-color${(group.color ?? 'accent') === color.id ? ' is-active' : ''}`}
                        style={{ background: GROUP_COLOR_HEX[color.id] }}
                        title={locale === 'en' ? color.en : color.zh}
                        aria-label={locale === 'en' ? color.en : color.zh}
                        onClick={() => update(group.id, { color: color.id })}
                      >
                        {(group.color ?? 'accent') === color.id ? <Check size={10} aria-hidden="true" /> : null}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="dsh-invest-watchlist-manager-actions">
                  {sortMode === 'manual' ? (
                    <>
                      <button type="button" className="dsh-invest-watchlist-icon-button" disabled={at <= 0} onClick={() => move(group, -1)} aria-label={t('group.moveUp')} title={t('group.moveUp')}><ArrowUp size={14} aria-hidden="true" /></button>
                      <button type="button" className="dsh-invest-watchlist-icon-button" disabled={at < 0 || at >= siblings.length - 1} onClick={() => move(group, 1)} aria-label={t('group.moveDown')} title={t('group.moveDown')}><ArrowDown size={14} aria-hidden="true" /></button>
                    </>
                  ) : null}
                  <button type="button" className="dsh-invest-watchlist-icon-button" onClick={() => (editing === group.id ? setEditing(null) : startEdit(group))} aria-label={t('group.description')} title={t('group.description')}><Pencil size={13} aria-hidden="true" /></button>
                  <div className="dsh-invest-watchlist-manager-share">
                    <Menu
                      open={shareId === group.id}
                      portal
                      align="end"
                      anchor={<button type="button" className="dsh-invest-watchlist-icon-button" data-share-trigger data-testid={`group-share-${group.id}`} aria-label={t('group.share')} title={t('group.share')} aria-haspopup="menu" aria-expanded={shareId === group.id} onClick={() => setShareId((current) => (current === group.id ? null : group.id))}><Share2 size={14} aria-hidden="true" /></button>}
                      items={[
                        { id: 'markdown', label: t('group.copyMarkdown'), icon: <Copy size={14} aria-hidden="true" /> },
                        { id: 'image', label: t('group.shareImage'), icon: <ImageIcon size={14} aria-hidden="true" /> },
                      ]}
                      listClassName="dsh-invest-watchlist-sharemenu"
                      onSelect={(id: string) => {
                        setShareId(null);
                        if (id === 'markdown') { void shareMarkdown(group); return; }
                        setImageId(group.id);
                      }}
                      onClose={() => setShareId(null)}
                    />
                  </div>
                  {deleteId === group.id ? (
                    <div className="dsh-invest-watchlist-manager-confirm">
                      <span>{t('group.deleteConfirm', { name: group.name, n: groupItemsOf(groups, items, group.id).length })}</span>
                      <button type="button" onClick={() => confirmDelete(group)}>{t('group.deleteAction')}</button>
                      <button type="button" onClick={() => setDeleteId(null)}>{t('group.cancel')}</button>
                    </div>
                  ) : (
                    <button type="button" className="dsh-invest-watchlist-icon-button is-danger" onClick={() => setDeleteId(group.id)} aria-label={t('group.delete')} title={t('group.delete')}><Trash2 size={14} aria-hidden="true" /></button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {imageGroup === undefined ? null : (
        <GroupShareImage
          group={imageGroup}
          groups={groups}
          items={items}
          quotes={allQuotes}
          t={t}
          locale={locale}
          now={now}
          onClose={() => setImageId(null)}
        />
      )}
    </div>,
    document.body,
  );
}
