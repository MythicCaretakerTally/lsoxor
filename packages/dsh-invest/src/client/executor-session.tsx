// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActionCall, ExecutorSessionView, InstrumentRef, OrderForm, OrderFormPreview, OrderFormPreviewRequest } from 'dsh-invest-executor-api';
import { ensureActionUiStyles } from 'dsh-invest-executor-action-ui';
import { ensureSessionUiStyles, SessionShell, type AgentSessionLink, type ApprovalDecisionError, type OrderChartSubject, type SessionFootIcons, type SessionUiAction, type SessionUiState, type TradeAccountStat } from 'dsh-invest-executor-session-ui';
import { ensureTicketStyles, type OrderBookLevel } from 'dsh-invest-executor-ticket';
import type { MarketFactFundingRate, MarketFactMarkPrice, MarketFactTicker } from './executor-depth.ts';
import type { ReactElement, ReactNode } from 'react';
import type { Translate } from './i18n.ts';
import { ExecutorSessionBoundary } from './executor-session-boundary.tsx';

export interface ExecutorSessionSurfaceProps {
  /** 当前语言的翻译函数；正文的字典由核心命名空间统一注册。 */
  readonly t?: Translate;
  readonly view: ExecutorSessionView;
  readonly ui: SessionUiState;
  readonly chatHistory?: import('dsh-invest-executor-session-ui').ChatHistoryView;
  readonly chatConversation?: import('dsh-invest-executor-session-ui').ExecutorConversationSnapshot;
  onUi(action: SessionUiAction): void;
  onDecideApproval?(actionId: string, outcome: 'approved' | 'rejected'): void;
  onStop?(): void;
  onApprovalPolicy?(actionId: string, policy: 'auto-reject' | 'auto-accept' | 'agent'): void | Promise<void>;
  /** 页面栈里的返回键；局部视图（底页/面板）不传。 */
  onBack?(): void;
  /** 渲染失败时回首页（清页面栈 + 切导航首页）；局部视图不传。 */
  onHome?(): void;
  onSubmitTicket?(call: ActionCall): void;
  readonly busy?: boolean;
  readonly now?: () => number;
  /** 交易详情的账户汇总（旧详情页统计卡口径）。 */
  readonly tradeStats?: Readonly<Record<string, TradeAccountStat>>;
  /** composer 统计行的第三方图标（核心注入，展示包不绑定图标库）。 */
  readonly footIcons?: SessionFootIcons;
  /** 审批决定/策略更新的失败；只在当前审批卡里内联显示。 */
  readonly approvalError?: ApprovalDecisionError;
  /** composer 折叠图标的第三方图标组件(核心用 lucide 注入)。 */
  readonly foldIcon?: import('react').ComponentType<{ readonly size?: number }>;
  /** 交易详情里的账户市值曲线卡；Vela 留在 core，会话 UI 只提供位置。 */
  readonly equityCard?: ReactNode;
  onDownloadTransactions?(): void;
  onDownloadPositions?(): void;
  /** 仍连着的 agent session 的补充信息（标题/运行状态/最近活动）。 */
  readonly agentSessions?: readonly AgentSessionLink[];
  /** 当前页面所属的 agent session。 */
  readonly currentSessionId?: string;
  onOpenAgentSession?(sessionId: string): void;
  /** 当前会话还没连上时，标题末尾的「加入」。 */
  onJoinAgentSession?(): void;
  /** 加入请求在途。 */
  readonly joining?: boolean;
  loadOrderForm?: (accountId: string, ticker: string) => Promise<OrderForm | null>;
  loadOrderPreview?: (request: OrderFormPreviewRequest) => Promise<OrderFormPreview | null>;
  loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
  subscribeTicker?: (venue: string, instrument: string, market: string, onTick: (tick: MarketFactTicker) => void) => () => void;
  subscribeMarkPrice?: (venue: string, instrument: string, market: string, onPrice: (price: MarketFactMarkPrice) => void) => () => void;
  subscribeFundingRate?: (venue: string, instrument: string, market: string, onRate: (rate: MarketFactFundingRate) => void) => () => void;
  pickSymbol?(venue: string, current: string, kind: string): Promise<string | undefined>;
  onBrowsePlugins?(): void;
  onCreatePlugin?(): void;
  /** 下单 dock 左侧的走势图；Vela 留在 core。 */
  renderOrderChart?(subject: OrderChartSubject): ReactNode;
  /** 打开标的详情（宿主页面栈）。 */
  onOpenInstrument?(subject: OrderChartSubject): void;
  /** 选中执行器的标的清单还在读取。 */
  readonly instrumentsLoading?: boolean;
  /** 票据当前标的变了；页面按 agent session 记住它。 */
  onOrderInstrumentChange?(next: { readonly executorId: string; readonly instrument: string; readonly instrumentRef?: InstrumentRef }): void;
}

let stylesReady = false;

export function ExecutorSessionSurface(props: ExecutorSessionSurfaceProps): ReactElement {
  if (!stylesReady) {
    stylesReady = true;
    ensureSessionUiStyles();
    ensureTicketStyles();
    ensureActionUiStyles();
  }
  return (
    <ExecutorSessionBoundary
      t={props.t}
      {...(props.onBack === undefined ? {} : { onLeave: props.onBack })}
      {...(props.onHome === undefined ? {} : { onHome: props.onHome })}
    >
      <SessionShell {...props} />
    </ExecutorSessionBoundary>
  );
}
