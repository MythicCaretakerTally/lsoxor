// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分组分享图片：用 canvas 画一张长卡片。
 *
 * 管理页与页签右键菜单共用。行情不在组件里请求：调用方给现有行情，需要补拉时
 * 传 `loadQuotes`，组件拉到后重画。
 *
 * @module dsh-invest-watchlist/client/components/group-share-image
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Image as ImageIcon, X } from 'lucide-react';
import type {
  WatchlistGroup,
  WatchlistItem,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import type { Translate } from '../i18n.ts';
import { GROUP_COLOR_HEX } from '../group-colors.ts';
import { groupChangeOf } from '../group-share.ts';
import { groupItemsOf } from '../group-ops.ts';
import { displayNameOf, quoteKeyOf } from '../query.ts';
import { formatPrice, formatSigned } from '../grid.ts';

/** 在 canvas 里按宽度换行。 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const char of text) {
    const next = line + char;
    if (ctx.measureText(next).width > maxWidth && line !== '') {
      lines.push(line);
      line = char;
    } else {
      line = next;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/** 分享图片的渲染浮层。 */
export interface GroupShareImageProps {
  readonly group: WatchlistGroup;
  readonly groups: readonly WatchlistGroup[];
  readonly items: readonly WatchlistItem[];
  readonly quotes: ReadonlyMap<string, WatchlistQuote>;
  readonly t: Translate;
  readonly locale: string;
  readonly now: number;
  /** 组内行情没进 `quotes` 时补拉；拉不到就显示 —。 */
  readonly loadQuotes?: (keys: readonly string[]) => Promise<readonly WatchlistQuote[]>;
  /** 从菜单打开时把焦点交给关闭按钮（管理页里由弹层自己承接）。 */
  readonly takeFocus?: boolean;
  readonly onClose: () => void;
}

export function GroupShareImage(props: GroupShareImageProps): ReactElement {
  const { group, groups, items, quotes, t, now, loadQuotes, takeFocus, onClose } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, WatchlistQuote>>(new Map());
  const members = useMemo(() => groupItemsOf(groups, items, group.id), [groups, items, group.id]);
  const allQuotes = useMemo(() => new Map([...quotes, ...loaded]), [quotes, loaded]);
  const change = groupChangeOf(group.id, groups, items, allQuotes);

  useEffect(() => {
    if (takeFocus === true) closeRef.current?.focus();
  }, [takeFocus]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [onClose]);

  useEffect(() => {
    if (loadQuotes === undefined) return undefined;
    const keys = [...new Set(members.map((item) => quoteKeyOf(item)))];
    if (keys.length === 0) return undefined;
    let alive = true;
    void loadQuotes(keys).then((list) => {
      if (alive) setLoaded(new Map(list.map((quote) => [quote.key, quote])));
    }).catch(() => { /* 没有行情就显示 — */ });
    return () => { alive = false; };
  }, [loadQuotes, members]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext('2d');
    if (ctx === null) { setFailed(true); return; }
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const width = 720;
    const header = 190;
    const rowHeight = 46;
    const footer = 54;
    const height = header + Math.max(1, members.length) * rowHeight + footer;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const host = document.querySelector('.dsh-invest-watchlist-root') ?? document.body;
    const style = getComputedStyle(host);
    const text = style.getPropertyValue('--wl-text').trim() || '#e6e8eb';
    const muted = style.getPropertyValue('--wl-text-mute').trim() || '#8a8f98';
    const border = style.getPropertyValue('--wl-border').trim() || 'rgba(128,128,128,.25)';
    const up = style.getPropertyValue('--wl-up').trim() || '#f6465d';
    const down = style.getPropertyValue('--wl-down').trim() || '#0ecb81';
    const accent = GROUP_COLOR_HEX[group.color ?? 'accent'] ?? GROUP_COLOR_HEX.accent;
    const grad = ctx.createLinearGradient(0, 0, width, header);
    grad.addColorStop(0, '#0b1220');
    grad.addColorStop(0.62, '#111a2d');
    grad.addColorStop(1, accent);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, header);
    ctx.fillStyle = 'rgba(255,255,255,.68)';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillText('WATCHLIST · 自选组合', 34, 42);
    ctx.fillStyle = '#fff';
    ctx.font = '700 34px system-ui, sans-serif';
    ctx.fillText(group.name, 34, 92);
    if (group.description !== undefined && group.description !== '') {
      ctx.fillStyle = 'rgba(255,255,255,.78)';
      ctx.font = '400 14px system-ui, sans-serif';
      const lines = wrapText(ctx, group.description, width - 68);
      lines.slice(0, 2).forEach((line, index) => ctx.fillText(line, 34, 120 + index * 20));
    }
    ctx.fillStyle = 'rgba(255,255,255,.66)';
    ctx.font = '500 12px system-ui, sans-serif';
    ctx.fillText(t('group.count', { n: members.length }), 34, 168);
    if (change !== undefined) {
      ctx.fillStyle = change >= 0 ? up : down;
      ctx.font = '650 13px system-ui, sans-serif';
      ctx.fillText(`${t('group.todayChange')} ${formatSigned(change, undefined, '%')}`, width - 170, 168);
    }
    ctx.fillStyle = text;
    ctx.fillRect(0, header, width, height - header);
    members.forEach((item, index) => {
      const y = header + index * rowHeight;
      if (index % 2 === 1) {
        ctx.fillStyle = 'rgba(128,128,128,.06)';
        ctx.fillRect(0, y, width, rowHeight);
      }
      ctx.strokeStyle = border;
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      ctx.moveTo(24, y + rowHeight);
      ctx.lineTo(width - 24, y + rowHeight);
      ctx.stroke();
      ctx.globalAlpha = 1;
      const quote = allQuotes.get(quoteKeyOf(item));
      const display = displayNameOf(item, quote);
      const name = display.name !== '' ? display.name : display.code;
      ctx.fillStyle = text;
      ctx.font = '600 14px system-ui, sans-serif';
      ctx.fillText(name, 34, y + 21);
      ctx.fillStyle = muted;
      ctx.font = '500 11px system-ui, sans-serif';
      ctx.fillText(display.code, 34, y + 36);
      ctx.fillStyle = text;
      ctx.font = '600 14px system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(formatPrice(quote?.price, props.locale), width - 150, y + 28);
      ctx.fillStyle = (quote?.pct ?? 0) >= 0 ? up : down;
      ctx.font = '650 13px system-ui, sans-serif';
      ctx.fillText(formatSigned(quote?.pct, props.locale, '%'), width - 34, y + 28);
      ctx.textAlign = 'left';
    });
    if (members.length === 0) {
      ctx.fillStyle = muted;
      ctx.font = '500 14px system-ui, sans-serif';
      ctx.fillText(t('group.empty'), 34, header + 32);
    }
    ctx.fillStyle = muted;
    ctx.font = '500 11px system-ui, sans-serif';
    ctx.fillText(`${new Date(now).toLocaleDateString()} · DeepSeek Harness`, 34, height - 22);
  }, [group, groups, items, members, props.locale, allQuotes, t, now]);

  const download = (): void => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const link = document.createElement('a');
    link.download = `${group.name.replace(/[\\/:*?"<>|]+/g, '-') || 'watchlist'}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  return createPortal(
    <div className="dsh-invest-watchlist-manager-backdrop is-image" role="presentation">
      <div className="dsh-invest-watchlist-share-image" data-testid="group-share-image" role="dialog" aria-modal="true" aria-label={t('group.groupShareTitle')}>
        <div className="dsh-invest-watchlist-manager-head">
          <div>
            <h2>{t('group.groupShareTitle')}</h2>
            <p>{group.name}</p>
          </div>
          <div className="dsh-invest-watchlist-manager-head-actions">
            <button type="button" className="dsh-invest-watchlist-icon-button" data-testid="group-share-download" onClick={download} title={t('group.downloadImage')} aria-label={t('group.downloadImage')}>
              <ImageIcon size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
            <button ref={closeRef} type="button" className="dsh-invest-watchlist-icon-button" data-testid="group-share-close" onClick={onClose} aria-label={t('group.close')} title={t('group.close')}>
              <X size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
        </div>
        {failed
          ? <div className="dsh-invest-watchlist-detail-empty">{t('group.copyFailed')}</div>
          : <div className="dsh-invest-watchlist-share-image-body"><canvas ref={canvasRef} /></div>}
        <div className="dsh-invest-watchlist-share-image-foot">
          <span>{t('group.manageHint')}</span>
          <button type="button" className="dsh-invest-watchlist-manager-primary" onClick={download}>{t('group.downloadImage')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
