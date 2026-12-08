// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 启动 Executor Session 时引用的规则已不在注册表:让人显式选择降级,而不是静默换规则。
 *
 * @module dsh-invest/client/components/risk-rule-missing
 */

import type { ReactElement } from 'react';
import type { Translate } from '../i18n.ts';

/** 错误对象上是否带着 host 的稳定码。 */
export function isRiskRuleMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'risk-rule-missing';
}

/** 降级确认框。 */
export interface RiskRuleMissingDialogProps {
  readonly t: Translate;
  readonly ruleId: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * 缺规则时的降级确认。
 * @param props - 文案与两个动作。
 * @returns 覆盖层。
 */
export function RiskRuleMissingDialog({ t, ruleId, onConfirm, onCancel }: RiskRuleMissingDialogProps): ReactElement {
  return (
    <div className="dsh-invest-risk-rule-missing" role="alertdialog" aria-modal="true" aria-label={t('trading.session.riskRuleMissing.title')}>
      <div className="dsh-invest-risk-rule-missing-card">
        <p>{t('trading.session.riskRuleMissing.body', { rule: ruleId })}</p>
        <div className="dsh-invest-risk-rule-missing-actions">
          <button type="button" data-testid="risk-rule-fallback" onClick={onConfirm}>{t('trading.session.riskRuleMissing.confirm')}</button>
          <button type="button" data-testid="risk-rule-cancel" onClick={onCancel}>{t('trading.session.riskRuleMissing.cancel')}</button>
        </div>
      </div>
    </div>
  );
}
