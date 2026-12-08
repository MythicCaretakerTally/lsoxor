// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「后台会话要面板」的批准框。
 *
 * 它出现在**帧级浮层**里(`shell.overlay`),所以无论用户在看哪个会话都能看到 ——
 * 这正是它存在的意义:请求方在后台,而批准必须落在人眼前的那一屏。
 *
 * 三条约束写在这里,因为它们都不在签名里:
 *  · **portal 到 `document.body`**:根节点带 `container-type`,而尺寸 containment
 *    会让 `position: fixed` 的包含块变成那个容器 —— 不 portal 的话这个"全屏遮罩"
 *    只覆盖面板,弹窗看起来被裁过(AGENTS「样式」一节)。
 *  · **批准不是"打开"**:它先把窗口切到请求方会话,等切换真的生效,再开 tab。
 *    顺序反了会把 tab 开进旧会话,也就是这个功能要修的那个 bug。
 *  · **失败要说出来**:没有切会话的能力、或切了没生效,都留在框里显示一句人话,
 *    而不是关掉装作成功。
 * @module dsh-invest/client/components/session-approval-dialog
 */

import { useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives';
import type { Translate } from '../i18n.ts';
import {
  approveRequest,
  declineRequest,
  getApproval,
  subscribeApproval,
} from '../invest/approval.ts';
import { getShell } from '../shell.ts';

/** 批准框真正用到的那两面:切会话、开 tab。 */
export interface ApprovalShellFace {
  /** 这个部署有没有「切会话」这条路。 */
  canSwitch(): boolean;
  /** 把窗口切到某个会话,并等它真的翻过去。 */
  switchOnScreen(sessionId: string): Promise<boolean>;
  /** 打开一个右侧栏 tab 类型。 */
  openTab(kind: string): void;
}

/** 批准框的入参。 */
export interface SessionApprovalDialogProps {
  /** 翻译函数(界面装饰词)。 */
  readonly t: Translate;
  /**
   * 取壳;省略时读 {@link getShell}。
   *
   * 只把它做成入参,是为了让「先切会话、再开 tab」的顺序能被单独断言 —— 那条顺序
   * 一旦反过来,这个功能就退化成本来要修的那个 bug。
   */
  readonly shell?: () => ApprovalShellFace | undefined;
}

/** 批准之后的结果提示 key;`null` = 还没试过。 */
type OutcomeKey = 'approval.failed' | 'approval.noCapability' | null;

/**
 * 批准框。
 *
 * 没有待批准请求时渲染 `null`(但 hook 照常调用):它常驻在浮层里,只在需要时出现。
 * @param props - 见 {@link SessionApprovalDialogProps}。
 * @returns 弹窗节点或 null。
 */
export function SessionApprovalDialog({ t, shell = getShell }: SessionApprovalDialogProps): ReactElement | null {
  const pending = useSyncExternalStore(subscribeApproval, getApproval, getApproval);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [outcome, setOutcome] = useState<OutcomeKey>(null);
  const open = pending !== undefined;
  /*
   * 遮罩与布局在这里,键盘层与焦点归还交给宿主的 `useModalLayer` —— 它保证只有
   * 最上层吃 Esc、关闭后把焦点还给打开它的控件。
   */
  useModalLayer(dialogRef, open, () => { declineRequest(); setOutcome(null); });
  if (pending === undefined) return null;

  const approve = async (): Promise<void> => {
    const target = pending;
    const face = shell();
    if (face === undefined) {
      setOutcome('approval.noCapability');
      return;
    }
    /*
     * 先切、后清:失败时这条请求必须**还留着** —— 清掉它等于把框关了,而
     * 「切换没生效」这句话就没地方可说了(用户只会看到框闪一下消失)。
     */
    if (!face.canSwitch()) {
      setOutcome('approval.noCapability');
      return;
    }
    const switched = await face.switchOnScreen(target.caller);
    if (!switched) {
      setOutcome('approval.failed');
      return;
    }
    approveRequest();
    face.openTab(target.kind);
    setOutcome(null);
  };

  return createPortal(
    (
      <div className="dsh-invest-approval-backdrop">
        <div
          ref={dialogRef}
          className="dsh-invest-approval-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t('approval.title')}
        >
          <h3 className="dsh-invest-approval-title">{t('approval.title')}</h3>
          <p className="dsh-invest-approval-body">
            {t('approval.body', { caller: pending.caller, onScreen: pending.onScreen ?? '' })}
          </p>
          {outcome === null ? null : (
            <p className="dsh-invest-approval-note" role="alert">{t(outcome)}</p>
          )}
          <div className="dsh-invest-approval-actions">
            <button
              type="button"
              className="dsh-invest-approval-dismiss"
              onClick={() => { declineRequest(); setOutcome(null); }}
            >
              {t('approval.dismiss')}
            </button>
            <button
              type="button"
              className="dsh-invest-approval-approve"
              onClick={() => { void approve(); }}
            >
              {t('approval.approve')}
            </button>
          </div>
        </div>
      </div>
    ),
    document.body,
  );
}
