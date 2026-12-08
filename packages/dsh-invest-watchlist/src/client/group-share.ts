/**
 * 分组分享：Markdown 与平均涨跌的计算。
 *
 * 管理页与页签右键菜单共用；行情由调用方给（这里不发请求）。
 *
 * @module dsh-invest-watchlist/client/group-share
 */

import type {
  WatchlistGroup,
  WatchlistItem,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import type { Translate } from './i18n.ts';
import { groupItemsOf } from './group-ops.ts';
import { displayNameOf, quoteKeyOf } from './query.ts';
import { formatPrice, formatSigned } from './grid.ts';

/** 今天的平均涨跌幅（只算有行情的）。 */
export function groupChangeOf(
  groupId: string,
  groups: readonly WatchlistGroup[],
  items: readonly WatchlistItem[],
  quotes: ReadonlyMap<string, WatchlistQuote>,
): number | undefined {
  let sum = 0;
  let count = 0;
  for (const item of groupItemsOf(groups, items, groupId)) {
    const pct = quotes.get(quoteKeyOf(item))?.pct;
    if (typeof pct === 'number' && Number.isFinite(pct)) {
      sum += pct;
      count += 1;
    }
  }
  return count === 0 ? undefined : sum / count;
}

/** 复制文本；剪贴板不可用时退回 textarea。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** 一组标的的 Markdown（agent 可读）。 */
export function markdownOf(
  group: WatchlistGroup,
  groups: readonly WatchlistGroup[],
  items: readonly WatchlistItem[],
  quotes: ReadonlyMap<string, WatchlistQuote>,
  t: Translate,
  locale: string,
  now: number,
): string {
  const members = groupItemsOf(groups, items, group.id);
  const rows = members.map((item) => {
    const display = displayNameOf(item, quotes.get(quoteKeyOf(item)));
    const quote = quotes.get(quoteKeyOf(item));
    return `| ${display.name || display.code} | ${display.code} | ${formatPrice(quote?.price, locale)} | ${formatSigned(quote?.pct, locale, '%')} |`;
  });
  return [
    `# ${group.name}`,
    group.description === undefined || group.description === '' ? '' : `> ${group.description}`,
    `_${new Date(now).toISOString().slice(0, 10)} · ${t('group.manageTitle')}_`,
    '',
    `| ${t('column.name')} | ${t('column.price')} | ${t('group.todayChange')} |`,
    '| --- | ---: | ---: |',
    ...rows,
    '',
    t('group.count', { n: members.length }),
  ].filter((line) => line !== '').join('\n');
}
