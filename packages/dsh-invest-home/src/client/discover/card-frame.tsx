/**
 * 卡片外框:标题、状态点、缓存/实时状态、拖拽把手与「整卡点击」。
 *
 * 卡片组件只画 body(见 `HomeCardProps`);外框负责所有交互与可达性,这样每张卡
 * 打开详情的入口、状态点与键盘行为只有一份实现。
 *
 * 三个细节是刻意的:
 *
 *  · 标题是**按钮**(可打开时),不是标题里再塞按钮 —— 嵌套按钮在 HTML 里非法,
 *    读屏器也会把它读成两个控件;不可打开时退回 `<h3>`。
 *  · 整卡点击靠事件冒泡,但内部的可交互元素一律不触发打开:既包括原生控件
 *    (`button` / `a` / `input` / `select` / `textarea`)与 `role="button"`,也包括
 *    显式的 `[data-card-interactive]`。卡片作者给「看起来不是控件、但有自己动作」
 *    的元素(例如可点的行、标签)加上这个属性即可;否则点一下行内动作会同时打开
 *    详情。
 *  · **加载中也要把 body 挂上。** 数据在 300ms 防抖 + WS 往返之后才到,但卡片组件
 *    (以及它的错误态、标记属性)不能因此消失;「先有卡片、再等数据」比「数据到了
 *    才长出卡片」稳定,详情栈与 e2e 都依赖这一点。状态由头部章说明,body 自己画
 *    它的加载态。
 *
 * @module dsh-invest-home/client/discover/card-frame
 */

import {
  createElement,
  useId,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { HomeCardData, HomeCardVariant, HomeCardView } from '../../shared/cards.ts';
import type { HTMLMotionProps } from 'motion/react';
import { motion } from 'dsh-invest/client';
import { ChevronDown, GripVertical } from 'lucide-react';
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import { DICT_EN } from '../i18nEn.ts';
import { DICT_ZH, type DictKey } from '../i18nZh.ts';
import { StatusChip } from './status-chip.tsx';

/**
 * 卡片 body 里这些元素自己处理点击,整卡打开必须让路。
 *
 * `[data-card-interactive]` 是给非原生控件(自定义行/标签)的显式标记;它写进
 * 卡片组件的契约里(`HomeCardProps` 的 body 约定),不靠类名猜。
 */
const INTERACTIVE_SELECTOR = [
  'button',
  'a',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[data-card-interactive]',
].join(', ');

/** 没有 variant 时的空表(同一引用,避免每帧新数组)。 */
const NO_VARIANTS: readonly HomeCardVariant[] = Object.freeze([]);

/** 卡片外框 props。 */
export interface CardFrameProps {
  /** 布局视图(标题/可用性/跨度)。 */
  readonly card: HomeCardView;
  /** 这张卡有没有可打开的详情;为假时标题不是按钮,整卡点击也不响应。 */
  readonly openable: boolean;
  onOpen(): void;
  /** 把手按下;拖拽实现由容器注入(Task 16)。 */
  onDragStart?(event: ReactPointerEvent<HTMLElement>): void;
  /** 把手的键盘激活:回车/空格打开「自定义首页」(拖拽不要求键盘等价物)。 */
  onHandleActivate?(): void;
  /** 卡片 body(经 createElement 的 children 参数传入,所以可选)。 */
  readonly children?: ReactNode;
  /** 标题语言;缺省中文(外框拿不到翻译函数,语言由容器给)。 */
  readonly locale?: string;
  /** 数据五态;缺席时按「没有数据面」画(旧宿主/测试)。 */
  readonly data?: HomeCardData;
  /** 同 local 有多个 variant 时切换；缺席则不画切换按钮。 */
  readonly onSelectVariant?: (id: string) => void;
}

/** 卡片标题:按语言取双语名,缺语言时用中文名/ id。 */
function titleOf(card: HomeCardView, locale: string | undefined): string {
  const zh = card.name?.zh ?? card.id;
  const en = card.name?.en ?? zh;
  return locale === 'en' ? en : zh;
}

/** 来源标注(例如「同花顺」);没有就返回空串。 */
function sourceOf(card: HomeCardView, locale: string | undefined): string {
  if (card.source === undefined) return '';
  const zh = card.source.zh ?? '';
  return locale === 'en' ? (card.source.en ?? zh) : zh;
}

/** 卡片描述:标题下面那行短说明;缺英文时退回中文。 */
function descriptionOf(card: HomeCardView, locale: string | undefined): string {
  const zh = card.description?.zh ?? '';
  const en = card.description?.en ?? zh;
  return locale === 'en' ? en : zh;
}

/** 状态点的可读说明(视觉上是圆点,读屏器读这句)。 */
function statusLabelOf(available: boolean, locale: string | undefined): string {
  if (locale === 'en') return available ? 'Available' : 'Unavailable';
  return available ? '可用' : '不可用';
}

/** 把手的可访问名字。 */
function handleLabelOf(title: string, locale: string | undefined): string {
  return locale === 'en' ? `Drag ${title}` : `拖动 ${title}`;
}

/** 按语言取字典。与容器同一套判据(只认 `en`)。 */
function dictionaryFor(locale: string | undefined): Readonly<Record<DictKey, string>> {
  return locale === 'en' ? DICT_EN : DICT_ZH;
}

/**
 * 卡片外框。
 * @param props - 卡片视图、打开回调与 body。
 * @returns 一张可点击、可拖动的卡片。
 */
export function CardFrame(props: CardFrameProps): ReactElement {
  const { card, openable, onOpen, onDragStart, onHandleActivate, children, locale, data, onSelectVariant } = props;
  const [variantOpen, setVariantOpen] = useState(false);
  const titleId = useId();
  const title = titleOf(card, locale);
  const description = descriptionOf(card, locale);
  const source = sourceOf(card, locale);
  const available = card.available;
  /*
   * 旧宿主(升级后只刷新了页面、host 半还没重启)的布局帧里没有 `variants`。
   * 按「没有可切换的源」画,而不是让 `undefined.length` 把整个发现面打回占位。
   */
  const variants = card.variants ?? NO_VARIANTS;
  const t = (key: DictKey): string => dictionaryFor(locale)[key];
  const loading = data?.status === 'loading';

  const onCardClick = (event: ReactMouseEvent<HTMLElement>): void => {
    if (!openable) return;
    const target = event.target;
    if (target instanceof Element && target.closest(INTERACTIVE_SELECTOR) !== null) return;
    onOpen();
  };

  const titleNode = openable
    ? createElement(motion.button, {
      id: titleId,
      type: 'button',
      className: 'dsh-invest-home-card-title',
      'data-card-interactive': 'true',
      title: description === '' ? undefined : description,
      layoutId: `card-${card.id}-title`,
      onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        onOpen();
      },
    } as unknown as HTMLMotionProps<'button'>, title)
    : createElement(motion.h3, {
      id: titleId,
      className: 'dsh-invest-home-card-title',
      title: description === '' ? undefined : description,
      layoutId: `card-${card.id}-title`,
    }, title);

  return createElement('article', {
    className: 'dsh-invest-home-card',
    role: 'group',
    'aria-labelledby': titleId,
    'aria-busy': loading ? 'true' : undefined,
    'data-card-id': card.id,
    'data-available': available ? 'true' : 'false',
    'data-card-local': card.local,
    'data-state': data?.status ?? 'none',
    'data-cached': data?.status === 'ready' && data.cached === true ? 'true' : 'false',
    'data-source': data?.status === 'ready' ? data.source : undefined,
    'data-degraded': data?.status === 'ready' && data.degraded === true ? 'true' : undefined,
    'data-via': card.resolved?.via,
    onClick: onCardClick,
  },
  createElement('header', { className: 'dsh-invest-home-card-head' },
    createElement('div', { className: 'dsh-invest-home-card-head-text' },
      titleNode,
      source === ''
        ? null
        : createElement('span', { className: 'dsh-invest-home-card-source' }, source)),
    variants.length > 1 && onSelectVariant !== undefined
      ? createElement(Menu, {
        open: variantOpen,
        align: 'end',
        portal: true,
        selection: 'fill',
        selectedId: card.id,
        items: variants.map((variant) => ({
          id: variant.id,
          label: locale === 'en' ? variant.ownerLabel.en : variant.ownerLabel.zh,
        })),
        onSelect: (id: string) => {
          setVariantOpen(false);
          if (id !== card.id) onSelectVariant(id);
        },
        onClose: () => { setVariantOpen(false); },
        anchor: createElement('button', {
          type: 'button',
          className: 'dsh-invest-home-card-variant',
          'data-card-interactive': 'true',
          'aria-haspopup': 'menu',
          'aria-expanded': variantOpen,
          'aria-label': dictionaryFor(locale)['card.switchVariant'],
          title: dictionaryFor(locale)['card.switchVariant'],
          onClick: () => { setVariantOpen((open) => !open); },
        }, createElement(ChevronDown, { size: 13, 'aria-hidden': 'true' })),
      })
      : null,
    createElement(StatusChip, {
      data,
      ...(locale === undefined ? {} : { locale }),
    }),
    createElement('span', {
      className: 'dsh-invest-home-card-dot',
      'data-status': available ? 'available' : 'unavailable',
      role: 'img',
      'aria-label': statusLabelOf(available, locale),
    }),
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-home-card-handle',
      'data-card-interactive': 'true',
      'aria-label': handleLabelOf(title, locale),
      onPointerDown: onDragStart,
      onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => {
        // 只接管回车/空格;方向键留给滚动,点击仍归把手自己的拖拽。
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onHandleActivate?.();
      },
    }, createElement(GripVertical, { size: 14, strokeWidth: 2, 'aria-hidden': 'true' }))),
  createElement('div', {
    className: 'dsh-invest-home-card-body',
    'data-loading': loading ? 'true' : 'false',
  }, children));
}
