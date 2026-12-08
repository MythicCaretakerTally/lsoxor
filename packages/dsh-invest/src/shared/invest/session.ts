/** 执行会话两条 dataset 的稳定 id。 */
export const SESSION_VIEW_DATASET_ID = 'dsh-invest:session-view';
export const SESSION_JOURNAL_DATASET_ID = 'dsh-invest:session-journal';
export const SESSION_EXECUTION_EVENTS_DATASET_ID = 'dsh-invest:session-execution-events';
/**
 * agent 的信号通道：只承载宿主主动推的事件（trigger/fired），没有上游、没有回放。
 * 订阅面就是「要不要接这条会话的信号」，不订阅 = 不推。
 */
export const SESSION_SIGNALS_DATASET_ID = 'dsh-invest:session-signals';
/** 执行会话列表；会话变化时宿主推送，页面不再自己轮询。 */
export const SESSION_LIST_DATASET_ID = 'dsh-invest:executor-sessions';
