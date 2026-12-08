// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 一个 tab 面板收到的环境。
 *
 * 与登录面板同一条纪律:**不传首页的 `t`**。tab 的文案属于提供方自己的字典
 * (`ctx.locale.bind(...)`),首页只传环境。这样切换首页的语言不会把 provider 的
 * 中文标题翻成英文,而 provider 也能独立发版。
 *
 * @module dsh-invest-home/client/tab
 */

/** 一个 tab 面板的 props。 */
import type { RenderSlot } from 'dsh-invest/client/service';

export interface InvestHomeTabProps {
  /** 当前语言 id(本地化日期/数字时用,不要读 navigator)。 */
  readonly locale?: string;
  /** 这个 tab 现在是不是可见的那一个。轮询/定时器应当按它停表。 */
  readonly active: boolean;
  /**
   * 预热信号:这一页是相邻页(左右各一格),用户很可能马上滑到。
   *
   * 只表达「可以准备了」,不是「现在就去请求」—— 取数仍由 `active` 独占,
   * 否则首帧会同时发好几页的请求。旧 tab 不读它,行为与今天完全一致。
   */
  readonly warm?: boolean;
  /** 本页所属会话(宿主没给时缺席)。 */
  readonly sessionId?: string;
  /** 本页所属工作区的绝对路径(宿主没给时缺席)。 */
  readonly workspace?: string;
  /** 宿主 renderSlot；卡片槽由宿主 renderer 注入 standard props。 */
  readonly renderSlot?: RenderSlot;
  /**
   * 首页搜索框里的当前词。
   *
   * 契约是「输入即过滤当前标签」:tab 可以据此过滤已加载的内容,也可以忽略它。
   * 空串表示没有搜索。切换标签时搜索词保留。
   */
  readonly search: string;
  /**
   * 打开登录入口(首页的账号弹窗)。
   *
   * tab 自己决定要不要用:未登录的关注流可以放一颗「登录」按钮,而不是把用户
   * 引到左上角的头像上。
   */
  readonly onSignIn?: () => void;
}
