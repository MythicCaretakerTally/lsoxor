// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 右侧栏 tab 的正文根:把环境能力组装进受错误边界保护的面板。
 *
 * 分成「tab 根」与「面板」两层的原因是**依赖方向**:面板只认识
 * {@link InvestPageProps} 那两个东西(翻译、双语读取),它完全不知道
 * 宿主服务长什么样。宿主契约的知情面因此收窄到这一个文件。
 *
 * ## 有壳 / 没壳 / 固定页面
 *
 * 页面级 `apply` 会挂一个 {@link Shell};有壳时正文画当前路径的页面（一级导航组
 * 在左侧或底部），并且只有**真的页面组件**挂载后才回报 ready。没有壳(apply 没跑、
 * 或壳已卸载)时保持旧行为:直接画静态 `InvestPage` —— 这是 fail open:连接问题
 * 不该让整个 tab 变成空白。
 * 传了 `page` 时只画那一个页面、不参与壳的路径路由（测试/嵌入用的接缝；生产路径
 * 已经是「一个投资 tab + 导航组切页」）。
 *
 * @module dsh-invest/client/components/invest-tab
 */

import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactElement,
} from 'react';
import { NAMESPACE } from '../constants.ts';
import type { LocaleId } from '../../shared/locale.ts';
import type { Translate } from '../i18n.ts';
import type { InvestNavPageProps } from '../invest/nav.ts';
import type { RenderSlot } from '../types.ts';
import type { LocaleSource } from '../locale-source.ts';
import { rememberSessionWorkspace, setRequestWorkspace, setSessionId, workspaceOfSession } from '../session.ts';
import { reportToHost } from '../diagnostics.ts';
import { getShell, type Shell } from '../shell.ts';
import type {
  SessionSelectorLike,
  SessionSnapshotLike,
  SessionsSelectorLike,
  SessionsSnapshotLike,
  TabSessionProps,
} from '../types.ts';
import { useInvestKit } from '../viewkit.ts';
import { InvestErrorBoundary } from './error-boundary.tsx';
import { InvestApp } from './invest-nav.tsx';
import { InvestPage } from './invest-page.tsx';
import { PageStackView } from '../pages/page-stack-view.tsx';
import type { PageSeat } from '../../shared/pages.ts';
import type { InvestPagesApi } from '../invest/pages.ts';
import {
  NAV_GEOMETRY_NONE,
  sameNavGeometry,
  type NavGeometry,
} from '../invest/nav-geometry.ts';
import { OnboardingHost } from '../onboarding-host.tsx';
import { PreferencesHost } from './preferences-host.tsx';

/**
 * tab 正文根的入参。
 *
 * 除本插件自己的两样依赖外,其余是 `sidebar.right.pane.tab` 的标准会话面:
 * 宿主给 `sessionId`(直接值)、`useSession`(单个会话)与 `useSessions`(会话
 * 列表)。全缺也能渲染 —— 只是请求不带会话头,Host 会回退到环境变量/cwd。
 */
export interface InvestTabProps extends TabSessionProps {
  /** 宿主 renderSlot（Body 声明了 cards 子席位时才有）。 */
  readonly renderSlot?: RenderSlot;
  /** 语言面持有者(语言服务可能晚到)。 */
  localeSource: LocaleSource;
  /**
   * 固定页面:给了就不走壳的路径路由。
   *
   * 这是**测试/嵌入**用的接缝：生产里图表/自选/策略都由 `ctx.invest.nav` 注册成
   * 同一 tab 内的一级页面。页面只拿 `t` / `locale`，与 `ShellBody` 传给路径页面
   * 的入参同形。
   */
  page?: ComponentType<{ t: Translate; locale?: LocaleId }>;
  /**
   * 画在哪个席位:`tab` = 右侧栏 tab(默认);`panel` = 左侧栏入口的整页全局面板。
   *
   * 两者只差两处:全局面板没有会话 prop(它借「最后在屏的会话」,见
   * `shell.lastScreenSession`),并且页面间导航只切路径、不去开右侧栏 tab ——
   * 那一刻主列是面板自己,右侧栏没有会话面。
   */
  surface?: 'tab' | 'panel';
  /** 页面栈；缺省时旧行为（没有整页页面）。 */
  pages?: InvestPagesApi;
}

/** 非空字符串收窄:空串/非字符串一律视为「没有」。 */
function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/*
 * 选择器定义在模块级,而不是渲染期现造的箭头函数:useSession 的选择器身份参与
 * 宿主的订阅比较,每次渲染换一个新函数会让它每次都判定「变了」。
 */
const selectSessionId = (snapshot: SessionSnapshotLike): unknown => snapshot.sessionId;
const selectWorkspace = (snapshot: SessionSnapshotLike): unknown => snapshot.session?.header?.cwd;

/** 会话列表里的 cwd。选择器要 stable,所以由 {@link sessionWorkspace} 按会话 id 记忆。 */
function cwdOfSession(
  snapshot: SessionsSnapshotLike,
  sessionId: string | undefined,
): unknown {
  return sessionId === undefined ? undefined : snapshot.byId?.[sessionId]?.cwd;
}

/**
 * 从 `useSessions` 读当前会话的工作区。
 *
 * 这是**唯一**在真实宿主上能读到 cwd 的路:`useSession` 的 snapshot 是客户端
 * 会话对象,没有 `session.header`。老宿主可能不给 `useSessions`,那就只能退回
 * 空值(其余线索在调用点继续兜底)。
 *
 * 选择器闭包按 sessionId 缓存 identity:宿主把它当订阅键,每次渲染新建函数
 * 会让它反复判定「变了」。
 * @param useSessions - 宿主给的会话列表选择器 hook。
 * @param sessionId - 当前会话 id。
 * @returns 工作区绝对路径;拿不到就是 undefined。
 */
function sessionWorkspace(
  useSessions: SessionsSelectorLike | undefined,
  sessionId: string | undefined,
): string | undefined {
  const selector = useMemo(
    () => (snapshot: SessionsSnapshotLike) => cwdOfSession(snapshot, sessionId),
    [sessionId],
  );
  // 旧宿主可能没有这个 hook;给了个非函数的值时也按「没有」处理,别让它把整页带走。
  if (typeof useSessions !== 'function') return undefined;
  return nonEmpty(useSessions(selector));
}

/** 选择器读到的会话面。 */
interface SelectedSession {
  readonly sessionId?: string;
  readonly workspace?: string;
}

/**
 * 从选择器 hook 读会话 id 与工作区。
 *
 * 只在 tab 正文组件里调用:它是宿主的**标准 prop**,不是普通函数 —— 必须遵守 hook
 * 的调用秩序,所以调用点固定在组件函数体内、且不随渲染变化。两次调用用的是两个
 * **稳定的原始值选择器**(不是每次渲染新建的对象),否则宿主会不断重渲染。
 * @param useSession - 宿主给的会话选择器 hook。
 * @returns 会话 id 与工作区;拿不到就是缺席。
 */
function selectedSession(useSession: SessionSelectorLike | undefined): SelectedSession {
  if (useSession === undefined) return {};
  const sessionId = nonEmpty(useSession(selectSessionId));
  const workspace = nonEmpty(useSession(selectWorkspace));
  return {
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(workspace === undefined ? {} : { workspace }),
  };
}

/**
 * tab 正文根。
 * @param props - 见 {@link InvestTabProps}。
 * @returns 受保护的面板。
 */
export function InvestTab({
  localeSource,
  page,
  pages,
  sessionId,
  useSession,
  useSessions,
  renderSlot,
  surface = 'tab',
}: InvestTabProps): ReactElement {
  const seat: PageSeat = surface === 'panel' ? 'main' : 'tab';
  /*
   * 会话 id 在**渲染期**写进持有者,不能等 useEffect:子组件的 effect(图表页读
   * 文档、行情适配器取 bars)先于父组件运行,放晚了第一次请求就没有会话头。
   * `sessionId` 优先;选择器只作兜底(某些部署只给 hook)。
   */
  const direct = nonEmpty(sessionId);
  // 选择器每次渲染都调(只要宿主给了它):hook 的调用秩序不能随 `sessionId`
  // 有没有值而变。
  const selected = selectedSession(useSession);
  const currentSessionId = direct ?? selected.sessionId;
  setSessionId(currentSessionId);
  const kit = useInvestKit(localeSource, NAMESPACE);
  /*
   * 工作台宽窄：由 InvestApp 量页面+导航父元素后回报。undefined = 还没量到，
   * 引导在这之前不决定弹窗/整页，免得桌面先闪一下整页。
   */
  const [narrow, setNarrow] = useState<boolean | undefined>(undefined);
  const handleNarrow = useCallback((next: boolean) => { setNarrow(next); }, []);
  const shell = getShell();
  const binding = shell?.getBinding();
  /*
   * 工作区要读**会话列表**(`useSessions`),不是 `useSession` 的 snapshot ——
   * 后者没有 `header`,`selectWorkspace` 在真实宿主上永远是 undefined。读不到
   * 工作区的后果不只是 ready 帧少一个字段:请求不会带 workspace 头,Host 只能
   * 退回 `process.cwd()`(桌面端是 home),图表侧栏的自选面板于是读到 home 下
   * 那份通常为空的自选 —— 表现就是「打开面板,数据没加载」。
   */
  const listedWorkspace = sessionWorkspace(useSessions, currentSessionId);
  /*
   * 宿主切 session 时,props 的 sessionId 可能先到,而选择器的 workspace
   * 还停在上一个 session。不要把 B 的目录拿去请求 A:只接受与当前 session 对得
   * 上的 workspace,否则读该 session 自己的缓存(上一次打开时记下的)。
   */
  const selectedWorkspace = selected.sessionId === currentSessionId ? selected.workspace : undefined;
  const boundWorkspace = currentSessionId === undefined || binding?.sessionId === currentSessionId
    ? binding?.workspace
    : undefined;
  const workspace = listedWorkspace ?? selectedWorkspace ?? workspaceOfSession(currentSessionId) ?? boundWorkspace;
  const freshWorkspace = listedWorkspace ?? selectedWorkspace;
  if (currentSessionId !== undefined && freshWorkspace !== undefined) {
    rememberSessionWorkspace(currentSessionId, freshWorkspace);
  }
  setRequestWorkspace(workspace);
  /*
   * 壳在**渲染期**绑定会话,早于 ShellBody 的 effect —— 页面组件第一次 ready 就
   * 带着 sessionId/workspace。一个页面只有一个壳:同页出现第二个会话时后绑定者
   * 胜出(限制见 shell.ts 文件头)。
   */
  const bound = { sessionId: currentSessionId, workspace };
  shell?.bindSession(bound);
  /*
   * 渲染期绑定之后**再绑一次**,因为两个席位会在同一个提交里交接:左侧栏全局面板
   * 顶掉会话时 tab 正文卸载、反向时全局面板卸载。卸载方的 `releaseSession` 在
   * 提交阶段跑,晚于接手方渲染期的 `bindSession` —— 不补这一次,刚绑上的身份会
   * 被别人的清理带走(表现是面板开着,但 ready 帧里没有会话)。值没变时是 no-op。
   */
  useEffect(() => {
    if (shell === undefined) return;
    shell.bindSession({ sessionId: currentSessionId, workspace });
  }, [shell, currentSessionId, workspace]);
  /*
   * 全局面板记账:`ui.ensure` 靠它知道自己该「直接成功」而不是去开右侧栏 tab。
   * 只有真的挂载才算(没被选中的 `main` 席位根本不渲染)。
   */
  const globalPanel = surface === 'panel';
  useEffect(() => {
    if (!globalPanel || shell === undefined) return undefined;
    return shell.retainGlobalSurface();
  }, [globalPanel, shell]);
  /*
   * 身份跟着**实例**活着:这个 tab 正文没了,本页就不该再自称是它的会话。
   * 撤销必须由实例自己发起 —— 只有它知道刚才登记的是谁,而且壳在卸载之后再也
   * 收不到任何关于这次登记的消息。留在页面上的后果不是洁癖问题:宿主会把这条
   * ws 算成「别的会话的页面」,于是一个还没开面板的会话连 `ui.ensure` 都发不过来。
   */
  useEffect(() => {
    if (shell === undefined) return undefined;
    return () => shell.releaseSession(bound);
    // bound 每次渲染都是新对象;身份由这两个值决定,不能拿对象身份当依赖。
  }, [shell, currentSessionId, workspace]);
  return (
    <InvestErrorBoundary t={kit.t}>
      {page !== undefined
        ? createElement(page, { t: kit.t, locale: kit.locale })
        : shell === undefined
          ? <InvestPage t={kit.t} text={kit.text} />
          : (
            <>
              <ShellBody
                shell={shell}
                t={kit.t}
                locale={kit.locale}
                seat={seat}
                {...(currentSessionId === undefined ? {} : { sessionId: currentSessionId })}
                {...(workspace === undefined ? {} : { workspace })}
                {...(pages === undefined ? {} : { pages })}
                {...(renderSlot === undefined ? {} : { renderSlot })}
                onNarrowChange={handleNarrow}
                {...globalPanel ? { navigate: (path: string) => { shell.setPath(path); } } : {}}
              />
              <OnboardingHost
                t={kit.t}
                {...(workspace === undefined ? {} : { workspace })}
                {...(pages === undefined ? {} : { pages })}
                narrow={narrow}
              />
              <PreferencesHost t={kit.t} seat={seat} />
            </>
          )}
    </InvestErrorBoundary>
  );
}

/** 正文里画壳的那一半。 */
interface ShellBodyProps {
  shell: Shell;
  t: Translate;
  /** DSH 当前语言;Vela 贡献的面板文案跟着它,而不是浏览器 navigator。 */
  locale: LocaleId;
  /** 本页所在席位：右栏 tab / 左栏 main 全局面板。 */
  seat: PageSeat;
  /** 页面栈；缺省时没有整页页面。 */
  pages?: InvestPagesApi;
  /** 本页所属会话;一级页面（自选）请求时要带同一个会话头。 */
  sessionId?: string;
  /** 本页所属工作区的绝对路径;一级页面（自选）靠它选中工作区。 */
  workspace?: string;
  /**
   * 导航组的落点;缺省是 {@link Shell.navigate}(切路径 + 保证 tab 在前台)。
   * 全局面板传 {@link Shell.setPath}:主列就是那块面板,不该再去开右侧栏。
   */
  navigate?: (path: string) => void;
  /** 工作台翻到窄档时回报；引导据此走页面栈整页。 */
  onNarrowChange?: (narrow: boolean) => void;
  readonly renderSlot?: RenderSlot;
}

/** 没有页面栈时的稳定空快照（useSyncExternalStore 要求同一引用）。 */
const EMPTY_STACK: readonly never[] = [];

/**
 * 订阅壳的路径 store,画当前页面。
 *
 * ready/not-ready 必须跟着**页面组件的挂载**走,所以它放在 effect 里:
 * 占位不算就绪(宿主据此回 ui-not-ready),组件替换/卸载时清理旧页面。
 * @param props - 壳与翻译函数。
 * @returns 当前页面(或占位)。
 */
/**
 * 一个保活页面的外壳:隐藏时从布局里拿掉,并且不可聚焦/点击。
 * @param props - 是否当前页与页面本体。
 * @returns 包一层 `display: contents` 的容器。
 */
function KeepAlivePane(props: { readonly active: boolean; readonly children: ReactElement }): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (element !== null) element.inert = !props.active;
  }, [props.active]);
  return createElement(
    'div',
    { ref, className: 'dsh-invest-keepalive', hidden: !props.active },
    props.children,
  );
}

function ShellBody({ shell, t, locale, seat, pages, sessionId, workspace, navigate, onNarrowChange, renderSlot }: ShellBodyProps): ReactElement {
  const snapshot = useSyncExternalStore(shell.subscribe, shell.getSnapshot, shell.getSnapshot);
  const pagesSubscribe = useCallback((listener: () => void) => pages?.subscribe(listener) ?? (() => {}), [pages]);
  const pagesStack = useCallback(() => pages?.stack() ?? EMPTY_STACK, [pages]);
  const pagesSeat = useCallback(() => pages?.seat() ?? 'tab', [pages]);
  const stack = useSyncExternalStore(pagesSubscribe, pagesStack, pagesStack);
  const activeSeat = useSyncExternalStore(pagesSubscribe, pagesSeat, pagesSeat);
  const pageOpen = pages !== undefined && activeSeat === seat && stack.length > 0;
  const pageShellRef = useRef<HTMLDivElement | null>(null);
  // inert 走 DOM 属性：宿主 React 版本不一定把 inert 作为自家 prop 渲染出来。
  useEffect(() => {
    const element = pageShellRef.current;
    if (element !== null) element.inert = pageOpen;
  }, [pageOpen]);

  /*
   * 席位在场声明：两个席位可能同时挂着（左栏面板 + 右侧栏 tab），而页面只能由
   * 其中一个渲染。最后挂上的那个成为活动席位；它卸载后回到仍在场的席位。
   */
  useEffect(() => {
    if (pages === undefined) return undefined;
    return pages.retainSeat(seat);
  }, [pages, seat]);

  /*
   * 两个席位同时可见时，光靠挂载顺序会把页面压进「另一个」席位。点击/聚焦是
   * 用户表达「我在这一边」的时刻：栈空时先把活动席位带过来，随后的 open 就落在
   * 这边。栈非空时不抢 —— 已经打开的页面不该因为点了别处就搬家。
   */
  const claimSeat = useCallback(() => {
    if (pages === undefined || pages.stack().length > 0) return;
    pages.setSeat(seat);
  }, [pages, seat]);
  const page = shell.resolvePage(snapshot.path);
  /** 点击导航的时刻;下一次路径提交后的两帧内报一次「点到画面」耗时。 */
  const navClickAt = useRef(0);
  /** 保活:访问过的 keepAlive 页面留在树上,切走只是隐藏。 */
  const keepAlive = shell.nav?.get(snapshot.path)?.keepAlive === true;
  const [kept, setKept] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!keepAlive || page === undefined) return;
    setKept((list) => (list.includes(snapshot.path) ? list : [...list, snapshot.path]));
  }, [keepAlive, page, snapshot.path]);
  const alivePaths = useMemo(() => {
    const held = kept.filter((path) => path !== snapshot.path && shell.resolvePage(path) !== undefined);
    return [...held, snapshot.path];
  }, [kept, shell, snapshot.path]);
  /*
   * 已经在 tab 里点导航:只切本页路径。走 `shell.navigate` 会每次请宿主
   * `openTab('dsh-invest')` —— tab 本来就开着,那一步只会让宿主重建/聚焦一遍。
   */
  const go = useMemo(
    () => navigate ?? ((path: string) => { shell.setPath(path); }),
    [navigate, shell],
  );
  /*
   * 导航条几何：InvestApp 量自己的浮层后回报，页面通过 props 拿到同一份值。
   * 只有真的变了才换对象 —— 量尺寸发生在 layout effect 里，每个新对象都会让页面
   * 再渲染一次（图表页尤其贵）。
   */
  const [navGeometry, setNavGeometry] = useState<NavGeometry>(NAV_GEOMETRY_NONE);
  const handleNavGeometry = useCallback((next: NavGeometry): void => {
    setNavGeometry((current) => (sameNavGeometry(current, next) ? current : next));
  }, []);
  /*
   * 页面栈 push/pop 也会让 ShellBody 订阅到新栈，但**底层页面不该跟着重渲染**：
   * 它已经整棵画好了，栈变化只影响盖在上面的那一层。旧写法在每次 push 时重建
   * `content`/`InvestApp` 元素，React 于是把底页（首页卡片、自选表、图表）整棵
   * 重走一遍；4× CPU 降速下这一下占点击处理的一大半。
   *
   * 元素引用不变时 React 会整棵跳过，所以把底页元素 memo 在“页面身份 + 语言 +
   * 席位 + 会话”上；栈不在依赖里是**故意的**。
   */
  /*
   * 保活页面的元素**按路径**缓存:切页只换外面那层 wrapper 的 hidden,页面元素
   * 引用不变,React 整棵跳过。`alivePaths` 每次切页都是新数组,若按它重算元素,
   * 隐藏的图表页会跟着重渲一遍 —— 在真实图表(多指标/多窗格)上这就是切页卡顿的
   * 来源。
   */
  const pageElements = useRef(new Map<string, { readonly deps: readonly unknown[]; readonly element: ReactElement }>());
  const mountedPages = useMemo(() => {
    const props = [t, locale, seat, navGeometry, sessionId, workspace, renderSlot] as const;
    const map = new Map<string, ReactElement>();
    for (const path of alivePaths) {
      const component = shell.resolvePage(path);
      if (component === undefined) continue;
      const cached = pageElements.current.get(path);
      const reusable = cached !== undefined
        && cached.deps[0] === component
        && cached.deps.length === props.length + 1
        && props.every((value, index) => Object.is(value, cached.deps[index + 1]));
      if (reusable) {
        map.set(path, cached.element);
        continue;
      }
      const element = createElement(component as ComponentType<InvestNavPageProps>, {
        t,
        locale,
        seat,
        navGeometry,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(workspace === undefined ? {} : { workspace }),
        ...(renderSlot === undefined ? {} : { renderSlot }),
      });
      pageElements.current.set(path, { deps: [component, ...props], element });
      map.set(path, element);
    }
    for (const path of pageElements.current.keys()) {
      if (!map.has(path)) pageElements.current.delete(path);
    }
    return map;
  }, [alivePaths, shell, page, t, locale, seat, navGeometry, sessionId, workspace, renderSlot]);
  useEffect(() => {
    const clickedAt = navClickAt.current;
    if (clickedAt === 0) return undefined;
    navClickAt.current = 0;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        const ms = Math.round(performance.now() - clickedAt);
        if (ms >= 300) reportToHost('ui.nav.paint', { to: snapshot.path, ms });
      });
    });
    return () => {
      cancelAnimationFrame(first);
      if (second !== 0) cancelAnimationFrame(second);
    };
  }, [snapshot.path]);
  const content = useMemo(
    () => page === undefined
      ? createElement(
          'div',
          { className: 'dsh-invest-root' },
          createElement('p', { className: 'dsh-invest-placeholder' }, t('page.pending')),
        )
      /*
       * 页面拿到 `t`:语言面持有者只在 tab 根手里(它是 tab 注册时建的),而页面组件
       * 是**零入参**注册进路由表的。把翻译函数随渲染传下去,页面就跟界面同一门语言;
       * 不传也不会坏(ChartPage 的 `t` 可选,缺省走默认语言字典)。
       *
       * 会话/工作区也一起传:自选页由子插件注册,它要拿这两个值去选对工作区的那份
       * 自选文档 —— 让页面自己再去读全局持有者会多一条容易漏的时序。
       */
      : alivePaths.map((path) => {
          const element = mountedPages.get(path);
          if (element === undefined) return null;
          return createElement(KeepAlivePane, {
            key: path,
            active: path === snapshot.path,
            children: element,
          });
        }),
    [page, alivePaths, mountedPages, snapshot.path],
  );
  const onSelect = useCallback((id: string) => {
    // 点导航条才算用户行为:页面内的程序化跳转不经过这里。
    if (id !== snapshot.path) {
      navClickAt.current = performance.now();
      reportToHost('ui.nav.switch', { to: id });
    }
    go(id);
  }, [go, snapshot.path]);
  const base = useMemo(
    () => shell.nav === undefined
      ? content
      : createElement(InvestApp, {
          nav: shell.nav,
          active: snapshot.path,
          t,
          onSelect,
          children: content,
          covered: pageOpen,
          onNavGeometry: handleNavGeometry,
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(workspace === undefined ? {} : { workspace }),
          ...(onNarrowChange === undefined ? {} : { onNarrowChange }),
        }),
    [shell, content, snapshot.path, t, onSelect, onNarrowChange, pageOpen, handleNavGeometry, sessionId, workspace],
  );
  /*
   * 页面层也 memo：它自己订阅 `pages`，栈变化时由 store 通知它重画；ShellBody
   * 因其它快照（readonly/ready/语言）重渲染时，不该顺手把已经打开的整页再走一遍。
   */
  const stackView = useMemo(
    () => pages === undefined
      ? null
      : createElement(PageStackView, {
          pages,
          t,
          seat,
          ...(locale === undefined ? {} : { locale }),
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(workspace === undefined ? {} : { workspace }),
        }),
    [pages, t, seat, locale, sessionId, workspace],
  );

  useEffect(() => {
    if (page === undefined) return undefined;
    shell.pageReady(snapshot.path);
    return () => { shell.pageUnmounted(snapshot.path); };
  }, [shell, snapshot.path, page]);

  /*
   * 导航组是**同一份 DOM** 在宽档竖排、窄档底部横排(InvestApp 量自身宽度后写
   * data-layout,理由见 styles.ts):不按宽度分支渲染,切宽度不会 remount 页面、
   * 也不丢焦点。`shell.nav` 缺席(精简部署/单测)时保持旧行为 —— 正文直接占满 tab。
   */
  return createElement(
    'div',
    {
      className: 'dsh-invest-page-root',
      'data-page': snapshot.path,
      onPointerDown: claimSeat,
      onFocusCapture: claimSeat,
    },
    snapshot.readonly
      ? createElement('div', { className: 'dsh-invest-readonly', role: 'status' }, t('page.readonly'))
      : null,
    createElement(
      'div',
      // 底层页面**不 display:none**：它要继续参与布局（nav 的响应式量宽度），
      // 只是被页面栈盖住；inert 禁掉它的交互与焦点。
      {
        ref: pageShellRef,
        className: 'dsh-invest-page-shell',
        ...(pageOpen ? { 'aria-hidden': true } : {}),
      },
      base,
    ),
    stackView,
  );
}
