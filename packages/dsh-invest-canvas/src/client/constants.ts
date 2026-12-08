// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 本包的命名空间与契约名(打断循环 import)。
 *
 * 席位名是**契约**:下游按字面量注册,类型由 `client/service` 的 `typeof` 推导。
 * 改这里等于换接口,所以每个名字只有这一份。
 *
 * @module dsh-invest-canvas/client/constants
 */

/** 语言字典与日志的命名空间。 */
export const NAMESPACE = 'dsh-invest-canvas';

/** 一级导航页面 id(同时是路径)。 */
export const CANVAS_NAV_ID = 'canvas';

/** 卡片类型席位(list):`id = 类型 id`,组件上的 `.cardType` 是描述符。 */
export const CANVAS_TYPES_SLOT = 'dsh-invest-canvas.types';

/** agent 自定义卡的渲染器席位(list):`id = renderer id`。 */
export const CANVAS_AGENTS_SLOT = 'dsh-invest-canvas.agents';

/** 宿主唯一保证存在的全屏浮层席位:用来声明上面两张子席位。 */
export const OVERLAY_SLOT = 'shell.overlay';

/** 声明子席位的空条目 id。 */
export const CANVAS_SLOT_OWNER_ID = 'dsh-invest-canvas.slots';

/** HTTP 前缀(与 host 的 `CANVAS_ROUTE_PREFIX` 同值)。 */
export const CANVAS_ROUTE = '/dsh-invest-canvas';

/** 工作区请求头(与核心同名)。 */
export const WORKSPACE_HEADER = 'x-dsh-invest-workspace';

/** 悬挂指针的事件阈值(px):小于它算点击,不算拖动。 */
export const DRAG_THRESHOLD = 3;

/** 对齐辅助线的吸附阈值(屏幕 px)。 */
export const GUIDE_THRESHOLD = 6;

/** 保存防抖(ms);拖动期间不写,停手后再写。 */
export const SAVE_DEBOUNCE_MS = 600;

/** 外部改动轮询间隔(ms):只为把 agent 在后台改的画布带回来。 */
export const REFRESH_INTERVAL_MS = 5000;

/** 窄屏断点(容器 px):编辑留桌面,窄屏只读浏览。 */
export const NARROW_BREAKPOINT = 720;
