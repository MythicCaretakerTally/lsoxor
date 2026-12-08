/**
 * 执行会话页的错误弹窗。
 *
 * 执行会话页的失败分两类，含义完全不同：
 *  · **读不到会话** —— 页面没有内容可画，用户在等一个永远画不出来的页面；
 *  · **动作没做成** —— 会话、持仓、票据都还在屏幕上，只是刚才那一步失败了。
 *
 * 两类都用宿主 `Modal`：遮罩、焦点陷阱、Esc 与「只关最上层」由宿主管，这里只
 * 负责文案与「重试 / 返回 / 关闭」。动作失败**不能**走页面级错误态 —— 那会把用户正在
 * 看的会话整页换成一句红字，看起来像会话没了。
 * @module dsh-invest/client/components/executor-session-error-dialog
 */

import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ReactElement } from 'react';
import type { Translate } from '../i18n.ts';

/** 弹窗入参。 */
export interface ExecutorSessionErrorDialogProps {
  /** 翻译函数（标题、按钮与关闭的读屏文案都跟随语言）。 */
  readonly t: Translate;
  /** 弹窗标题。 */
  readonly title: string;
  /** 一句用户能读懂的原因；内部诊断码由调用方先折成可读文本。 */
  readonly message: string;
  /** 关闭：X、Esc 与点遮罩都走它。 */
  readonly onClose: () => void;
  /** 重试；缺省 = 不画重试。 */
  readonly onRetry?: (() => void) | undefined;
  /**
   * 离开这一页（退栈）。
   *
   * 会话已不存在时它是唯一的出路：重试永远读不回一条被删掉的会话，而整页覆盖着
   * 工作台，不推出这一页就连底下的导航都点不到。
   */
  readonly onLeave?: (() => void) | undefined;
  /** 回首页；与 `onLeave` 同时给出时优先，文案换成「返回首页」。 */
  readonly onHome?: (() => void) | undefined;
}

/**
 * 用宿主 `Modal` 报一次执行会话的失败。
 * @param props - 见 {@link ExecutorSessionErrorDialogProps}。
 * @returns 已打开的对话框（调用方按条件渲染，关掉即卸载）。
 */
export function ExecutorSessionErrorDialog({ t, title, message, onClose, onRetry, onLeave, onHome }: ExecutorSessionErrorDialogProps): ReactElement {
  const exit = onHome ?? onLeave;
  const exitLabel = onHome === undefined ? t('back') : t('error.backHome');
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      closeLabel={t('close')}
      className="dsh-invest-executor-session-error-dialog"
      contentClassName="dsh-invest-executor-session-error-dialog-body"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          {exit === undefined ? null : (
            <Button
              variant={onRetry === undefined ? 'primary' : 'ghost'}
              {...(onHome === undefined ? { 'data-executor-session-error-leave': '' } : { 'data-executor-session-error-home': '' })}
              onClick={exit}
            >
              {exitLabel}
            </Button>
          )}
          {onRetry === undefined ? null : (
            <Button variant="primary" data-executor-session-error-retry onClick={onRetry}>{t('retry')}</Button>
          )}
        </>
      )}
    >
      <p className="dsh-invest-executor-session-error-dialog-message" data-executor-session-error-message>
        {message}
      </p>
    </Modal>
  );
}
