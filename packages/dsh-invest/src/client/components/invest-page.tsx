// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 右侧栏「dsh-invest」tab 的正文。
 *
 * 这一版**不读任何数据**(不发请求、不订阅会话状态),所以渲染是纯函数:
 *  · host 侧的 /dsh-invest/* 路由挂了/没注册,这里照样出完整界面;
 *  · 没有 loading / error 分支要维护,预览阶段不会因为后端未就绪而白屏。
 *
 * 它订阅的只有两样:语言(切语言立刻重渲染)与用户偏好(显示开关)。
 *
 * 结构与样式的分工:结构只依赖 `src/shared/stages.ts` 的阶段表与
 * `src/shared/locale.ts` 的双语读取,类名全部由 `styles.ts` 那份作用域化样式表
 * 负责(见那里的三条硬规矩)。
 * @module dsh-invest/client/components/invest-page
 */

import type { ReactElement } from 'react';
import { PLUGIN_VERSION } from '../../shared/about.ts';
import { INVEST_IDENTITY, LIFECYCLE_STAGES } from '../../shared/stages.ts';
import type { LocalizedText } from '../../shared/locale.ts';
import type { Translate } from '../i18n.ts';
import { currentInvestService } from '../invest/current.ts';

/** 正文面板的入参。 */
export interface InvestPageProps {
  /** 翻译函数(界面装饰词)。 */
  t: Translate;
  /** 当前语言下的双语文本读取器(阶段文案走它)。 */
  text: (value: LocalizedText) => string;
}

/**
 * 投资全生命周期页面。
 * @param props - 见 {@link InvestPageProps}。
 * @returns 右侧栏面板内容。
 */
export function InvestPage({ t, text }: InvestPageProps): ReactElement {
  return (
    <div className="dsh-invest-root">
      <header className="dsh-invest-header">
        <h2 className="dsh-invest-title">{text(INVEST_IDENTITY.tagline)}</h2>
        <span className="dsh-invest-chip">{t('page.chip', { v: PLUGIN_VERSION })}</span>
      </header>

      <p className="dsh-invest-intro">{t('page.intro')}</p>

      <div className="dsh-invest-banner">
        <span className="dsh-invest-banner-dot" aria-hidden="true" />
        <span>{t('page.banner')}</span>
      </div>

      <ol className="dsh-invest-stages">
        {LIFECYCLE_STAGES.map((stage, index) => (
          <li className="dsh-invest-stage" key={stage.id}>
            <div className="dsh-invest-stage-head">
              <span className="dsh-invest-stage-index">{index + 1}</span>
              <span className="dsh-invest-stage-title">{text(stage.title)}</span>
              <span className="dsh-invest-stage-slug">{stage.slug}</span>
            </div>
            <p className="dsh-invest-stage-question">{text(stage.question)}</p>
            <div className="dsh-invest-row">
              <span className="dsh-invest-row-label">{t('page.artifacts')}</span>
              <span className="dsh-invest-tags">
                {stage.artifacts.map((artifact) => (
                  <span className="dsh-invest-tag" key={artifact.en}>{text(artifact)}</span>
                ))}
              </span>
            </div>
            <div className="dsh-invest-row">
              <span className="dsh-invest-row-label">{t('page.pitfalls')}</span>
              <ul className="dsh-invest-pitfalls">
                {stage.pitfalls.map((pitfall) => (
                  <li key={pitfall.en}>{text(pitfall)}</li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>

      <p className="dsh-invest-footer">
        {t('page.footer', { name: INVEST_IDENTITY.name, v: PLUGIN_VERSION })}
      </p>

      <button
        type="button"
        className="dsh-invest-onboarding-restart"
        onClick={() => { currentInvestService()?.onboarding.request(); }}
      >
        {t('onboarding.restart')}
      </button>
    </div>
  );
}
