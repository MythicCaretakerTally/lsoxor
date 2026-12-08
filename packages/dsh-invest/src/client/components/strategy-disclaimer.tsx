// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 创建交易策略前的免责风险提示。
 *
 * 它是一道**流程门**,不是向导里的一步(输入 35):点「新建策略」先出它,确认之后
 * 才打开第 1 步;取消则整个创建流程结束,不留下草稿。同一会话不再重复问 —— 记录
 * 在 sessionStorage(刷新仍在,重新登录/换会话再问),而不是 localStorage 的永久静音。
 *
 * @module dsh-invest/client/components/strategy-disclaimer
 */

import { useEffect, useState, type ReactElement } from 'react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { Translate } from '../i18n.ts';

/** 免责确认的会话级记录键。 */
const ACK_KEY = 'dsh-invest:trading-disclaimer-ack';

/** 五条风险,顺序即阅读顺序。 */
const RISK_KEYS = [
  'trading.disclaimer.risk1',
  'trading.disclaimer.risk2',
  'trading.disclaimer.risk3',
  'trading.disclaimer.risk4',
  'trading.disclaimer.risk5',
] as const;

/** 本会话是否已经确认过;存储不可用时按「没确认」处理(宁可多问一次)。 */
export function disclaimerAcknowledged(): boolean {
  try {
    return sessionStorage.getItem(ACK_KEY) === '1';
  } catch {
    return false;
  }
}

/** 记住本会话已确认;存储不可用只影响「会不会再问」,不阻断创建。 */
export function rememberDisclaimer(): void {
  try {
    sessionStorage.setItem(ACK_KEY, '1');
  } catch {
    // 隐私模式等场景下 sessionStorage 会抛;下一次再问一遍即可。
  }
}

/** 入参。 */
export interface StrategyDisclaimerProps {
  readonly t: Translate;
  readonly open: boolean;
  /** 取消:整个创建流程结束,不打开向导。 */
  readonly onCancel: () => void;
  /** 已勾选确认:打开向导第 1 步。 */
  readonly onConfirm: () => void;
}

/**
 * 免责风险提示。
 * @param props - 见 {@link StrategyDisclaimerProps}。
 * @returns 由宿主 `Modal` 承载的对话框;关闭时渲染空。
 */
export function StrategyDisclaimer({ t, open, onCancel, onConfirm }: StrategyDisclaimerProps): ReactElement | null {
  const [agreed, setAgreed] = useState(false);
  // 每次打开重新勾选:上一次的勾不是这一次的确认。
  useEffect(() => { if (open) setAgreed(false); }, [open]);

  return (
    <Modal
      open={open}
      headless
      title={t('trading.disclaimer.title')}
      onClose={onCancel}
      className="dsh-invest-disclaimer"
    >
        <h2>{t('trading.disclaimer.title')}</h2>
        <p className="dsh-invest-disclaimer-intro">{t('trading.disclaimer.intro')}</p>
        <ol className="dsh-invest-disclaimer-list">
          {RISK_KEYS.map((key) => <li key={key}>{t(key)}</li>)}
        </ol>
        <label className="dsh-invest-disclaimer-check">
          <input type="checkbox" data-testid="disclaimer-ack" checked={agreed} onChange={(event) => { setAgreed(event.target.checked); }} />
          {t('trading.disclaimer.ack')}
        </label>
        <footer className="dsh-invest-disclaimer-actions">
          <button type="button" onClick={onCancel}>{t('trading.disclaimer.cancel')}</button>
          <button type="button" data-testid="disclaimer-confirm" disabled={!agreed} onClick={onConfirm}>{t('trading.disclaimer.confirm')}</button>
        </footer>
    </Modal>
  );
}
