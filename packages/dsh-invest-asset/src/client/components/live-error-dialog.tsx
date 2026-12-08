/**
 * 「打开实盘」失败的宿主弹窗。
 *
 * 打开失败是用户**刚做的那一下**的结果：它不能只落在页头下面的一行批注里 ——
 * 状态行会被紧随其后的状态重读刷新、也会被滚出视口，用户看到的就是「点了没反应」。
 * 弹窗是这条失败唯一稳定、且带下一步（重试 / 关闭）的落点。
 *
 * 读状态失败仍走页内批注：它不是用户动作的结果，不该打断账页的阅读。
 *
 * @module dsh-invest-asset/client/components/live-error-dialog
 */

import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ReactElement } from 'react';
import type { Translate } from '../i18n.ts';

/** 弹窗入参。 */
export interface LiveErrorDialogProps {
  /** 弹窗标题；缺省是通用的「打开实盘失败」。 */
  readonly title?: string;
  /** 情况说明（谁占着、进程是多少）；`undefined` 时整只弹窗不渲染。 */
  readonly message?: string;
  /** 强制接管会做什么；只在可接管时出现，排在情况说明之后。 */
  readonly forceHint?: string;
  /**
   * 锁被另一个本机 DSH 实例持有。为真时给「强制接管」而不是「重试」：
   * 重试只会撞同一把锁，接管才会请对方先放手。
   */
  readonly forceable?: boolean;
  readonly t: Translate;
  /** 关闭 / Esc / 点遮罩：收起这次失败的说明。 */
  readonly onClose: () => void;
  /** 重试：再发一次打开请求（会先收起旧说明）。 */
  readonly onRetry: () => void;
  /** 强制接管：请持有写锁的实例断开，再由本进程拿锁。 */
  readonly onForce?: () => void;
}

/**
 * 打开实盘失败的弹窗。
 * @param props - 见 {@link LiveErrorDialogProps}。
 * @returns 弹窗；没有失败时为 null。
 */
export function LiveErrorDialog({
  title,
  message,
  forceHint,
  forceable = false,
  t,
  onClose,
  onRetry,
  onForce,
}: LiveErrorDialogProps): ReactElement | null {
  if (message === undefined) return null;
  const canForce = forceable && onForce !== undefined;
  return (
    <Modal
      open
      onClose={onClose}
      title={title ?? t('asset.live.failed')}
      closeLabel={t('asset.live.dismiss')}
      footer={(
        <>
          <Button variant="outline" size="md" onClick={onClose}>{t('asset.live.dismiss')}</Button>
          {canForce
            ? <Button variant="primary" size="md" onClick={onForce}>{t('asset.live.force')}</Button>
            : <Button variant="primary" size="md" onClick={onRetry}>{t('asset.retry')}</Button>}
        </>
      )}
    >
      <p className="dsh-invest-asset-live-error-text">{message}</p>
      {canForce && forceHint !== undefined ? (
        <p className="dsh-invest-asset-live-hint">{forceHint}</p>
      ) : null}
    </Modal>
  );
}
