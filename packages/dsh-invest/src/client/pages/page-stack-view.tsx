// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面栈的整页层（D-18 的 A2）。
 *
 * 栈非空且当前席位活跃时，它以 `position:absolute; inset:0` 盖住整个
 * workbench（`ShellBody` 的根），nav 让位。宿主**不**画默认 header：页面自己画
 * （可复用 `PageHeader`）。焦点/滚动/Esc 归这里。
 *
 * 不用 `fixed`：工作台有 `container-type`（AGENTS「样式」），fixed 的包含块
 * 会被改成容器，页面会被裁成面板。共享元素的 `layoutId` 在 Task 5 接。
 *
 * @module dsh-invest/client/pages/page-stack-view
 */

import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import type { PageSeat } from '../../shared/pages.ts';
import type { LocaleId } from '../../shared/locale.ts';
import type { InvestPagesApi } from '../invest/pages.ts';
import type { HTMLMotionProps, Variants } from 'motion/react';
import { AnimatePresence, motion, useReducedMotion } from './motion.ts';
import { useBackSwipe } from './back-swipe.ts';
import { leavePageStackToHome } from './leave-home.ts';
import { PageExitContext } from './page-exit.ts';
import { InvestErrorBoundary } from '../components/error-boundary.tsx';
import type { Translate } from '../i18n.ts';

/** 整页层的入参。 */
export interface PageStackViewProps {
  readonly pages: InvestPagesApi;
  readonly t: Translate;
  readonly seat: PageSeat;
  readonly locale?: LocaleId;
  readonly sessionId?: string;
  readonly workspace?: string;
}

const EMPTY_STACK: readonly never[] = [];

/**
 * 画栈顶页面。
 * @param props - 见 {@link PageStackViewProps}。
 * @returns 整页或 null（栈空 / 非活动席位 / 注册已撤）。
 */
export function PageStackView({ pages, t, seat, locale, sessionId, workspace }: PageStackViewProps): ReactElement | null {
  const stack = useSyncExternalStore(pages.subscribe, pages.stack);
  const activeSeat = useSyncExternalStore(pages.subscribe, pages.seat);
  const reduceMotion = useReducedMotion() === true;
  const open = stack.length > 0 && activeSeat === seat;
  const top = stack[stack.length - 1];
  const registration = top === undefined ? undefined : pages.registration(top.kind);
  const back = useCallback(() => { pages.back(); }, [pages]);
  const home = useCallback(() => { leavePageStackToHome(pages); }, [pages]);
  const exit = useMemo(() => ({ back, home }), [back, home]);
  const sectionRef = useRef<HTMLElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  /*
   * 退场期间 AnimatePresence 会同时保留旧页与新页，两者共用同一个 ref 对象；
   * 旧节点卸载时会把 ref 置空。回调 ref 只认非空赋值，ref 始终指向最新的一页。
   */
  const retainSection = useCallback((node: HTMLElement | null) => {
    if (node !== null) sectionRef.current = node;
  }, []);
  const retainSheet = useCallback((node: HTMLElement | null) => {
    if (node !== null) sheetRef.current = node;
  }, []);
  const previousFocus = useRef<HTMLElement | null>(null);
  /** 栈长度变化的方向：前进 +1，返回 -1；只用于页面滑入/滑出的方向。 */
  const previousLength = useRef(stack.length);
  const direction = useRef(1);
  if (stack.length !== previousLength.current) {
    direction.current = stack.length > previousLength.current ? 1 : -1;
    previousLength.current = stack.length;
  }

  useEffect(() => {
    if (!open) return undefined;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sectionRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      /*
       * 菜单与 Modal 的 Esc 在 capture 阶段先跑，并用 `preventDefault()` 表示
       * 「这一下归我」。页面里几乎每一页都有菜单（标的详情、执行会话的面包屑），
       * 不挡这一下就会「关菜单的同时把整页也退了」。
       */
      if (event.defaultPrevented) return;
      event.preventDefault();
      pages.back();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      // 下一帧再还焦点：父层刚在本帧清掉 inert，立刻 focus 会被拒。
      const previous = previousFocus.current;
      requestAnimationFrame(() => { previous?.focus(); });
    };
  }, [open, pages]);

  const dragging = useBackSwipe({
    sectionRef,
    sheetRef,
    pageId: open ? top?.id : undefined,
    enabled: open && top !== undefined && registration !== undefined,
    reduceMotion,
    onBack: back,
  });

  // 进入快、退出慢：入场 120ms 让压栈跟手，退场 180ms 让层级关系看得清。
  const at = (duration: number) => ({ duration: reduceMotion ? 0 : duration, ease: 'easeOut' as const });
  const variants: Variants = reduceMotion
    ? { enter: { opacity: 1, transition: at(0) }, center: { opacity: 1, transition: at(0) }, exit: { opacity: 0, transition: at(0) } }
    : {
        enter: (value: number) => ({ opacity: 0, x: value * 24, transition: at(0.12) }),
        center: { opacity: 1, x: 0, transition: at(0.12) },
        exit: (value: number) => ({ opacity: 0, x: value * -24, transition: at(0.18) }),
      };

  let page: ReactElement | null = null;
  if (open && top !== undefined && registration !== undefined) {
    // 必须用 createElement 渲染页面组件：直接调用会把页面自己的 hooks 记到本组件名下
    // （React #310：页面一打开就多出十几个 hook）。
    const body = createElement(registration.component, {
      params: top.params,
      back,
      t,
      ...(locale === undefined ? {} : { locale }),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(workspace === undefined ? {} : { workspace }),
      ...(top.sharedId === undefined ? {} : { sharedId: top.sharedId }),
    });
    // 页面自己画的返回键只在正常渲染时存在；崩了要由这一层给同一组出口。
    const guarded = createElement(InvestErrorBoundary, {
      t,
      title: t('page.renderFailedTitle'),
      body: null,
      onBack: back,
      onHome: home,
    }, body);
    const withExit = createElement(PageExitContext.Provider, { value: exit }, guarded);
    page = createElement(
      motion.section,
      {
        key: top.id,
        ref: retainSection,
        tabIndex: -1,
        className: 'dsh-invest-page-stack',
        'data-dsh-invest-page-stack': '',
        'data-page-direction': direction.current,
        'data-dragging': dragging ? 'true' : 'false',
        role: 'region',
        'aria-label': top.title,
        custom: direction.current,
        variants,
        initial: 'enter',
        animate: 'center',
        exit: 'exit',
      } as unknown as HTMLMotionProps<'section'>,
      createElement(
        'div',
        { ref: retainSheet, className: 'dsh-invest-page-stack-sheet' },
        createElement('div', { className: 'dsh-invest-page-stack-body' }, withExit),
      ),
    );
  }

  return createElement(
    AnimatePresence,
    { custom: direction.current },
    page,
  );
}
