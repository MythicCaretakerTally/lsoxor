// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { createContext, useContext } from 'react';
export interface ChatDockActions {
  onFocusApproval?(): void;
  /** 打开底部 dock 的某个页签并把焦点送进去（决策卡里的「去下单页…」）。 */
  onOpenDock?(tab: 'order' | 'positions' | 'orders'): void;
}

const ChatDockActionsContext = createContext<ChatDockActions>({});

export const ChatDockActionsProvider = ChatDockActionsContext.Provider;

export function useChatDockActions(): ChatDockActions {
  return useContext(ChatDockActionsContext);
}
