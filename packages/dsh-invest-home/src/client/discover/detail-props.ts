/**
 * 卡片详情组件收到的 props（从已删除的 D9 详情栈里搬出来）。
 *
 * 详情现在是宿主页面栈里的一页（`kind: 'home-card'`），内容仍由 provider 注册在
 * `HOME_CARD_DETAILS_SLOT`；这里只保留那份契约，页面层（`pages/card-page.tsx`）
 * 负责把它拼出来。
 *
 * @module dsh-invest-home/client/discover/detail-props
 */

import type { HomeOpenTarget } from '../../shared/cards.ts';
import type { HomeCardData, HomeCardView } from '../../shared/cards.ts';

/** 卡片详情组件收到的 props。 */
export interface HomeCardDetailProps {
  /** 这张卡在布局里的视图(name / description / dataset)。 */
  readonly card: HomeCardView;
  /** 宿主语言;缺省中文(与卡片组件一致)。 */
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 与卡片同一个 dataset 视图;详情不该出现「卡片有数据、详情空白」。 */
  readonly data: HomeCardData;
  /** 退栈(页面 header 的返回也走同一条)。 */
  close(): void;
  /** 打开标的详情(复用核心的详情面)。`name` 是 header 的显示名。 */
  openInstrument(target: HomeOpenTarget, template?: string, name?: string): void;
  /** 切到一级导航页。 */
  openPage(pageId: string): void;
}
