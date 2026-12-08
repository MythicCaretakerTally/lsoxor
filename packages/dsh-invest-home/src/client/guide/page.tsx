// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「引导」页：用 DSH 创造模式给投资面板加页面。
 *
 * 三块内容：三步操作、四条可整段复制的示例提示词、页尾说明。示例里的位置、内容、
 * 数据与验收都对齐本仓库已经有的扩展点（一级导航 / 首页标签页 / 发现页卡片 /
 * 标的详情页签），所以照着改一句就能交给创造模式。
 *
 * 「在创造模式里打开」走核心的 `startCreatorSession`：宿主新建空白会话、选创造
 * 模式并把提示词预填进输入框。部署没有这个能力时退回「复制提示词」，并在原地
 * 说明原因，不把按钮做成永远点不动的假入口。
 *
 * @module dsh-invest-home/client/guide/page
 */

import {
  createElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives';
import type { LocalizedText } from 'dsh-invest';
import { ArrowUpRight, Copy, Check, Sparkles } from 'lucide-react';
import { dictTranslate } from '../dict.ts';
import {
  GUIDE_BASE_PROMPT,
  GUIDE_EXAMPLES,
  GUIDE_INTRO,
  GUIDE_NOTE,
  GUIDE_STEPS,
  GUIDE_TITLE,
  type GuideExample,
} from './content.ts';

/** 页面 props。 */
export interface GuidePageProps {
  readonly locale?: string;
  /** 新建创造模式任务；返回 false 表示这个部署没有该能力。 */
  readonly startCreator?: (prompt: string) => boolean;
  /** 复制一段提示词；默认走宿主剪贴板。测试可注入。 */
  readonly copy?: (text: string) => Promise<boolean>;
  /** 上报一条行为（核心的 `ctx.invest.report`）；缺席时只是不报。 */
  readonly report?: (event: string, fields: Record<string, string | number | boolean>) => void;
}

/** 复制成功后的提示停留时间。 */
const FEEDBACK_MS = 2400;

type FeedbackKind = 'copied' | 'copyFailed' | 'startUnavailable';

/** 一条原地反馈：属于哪个按钮/示例，以及反馈种类。 */
interface Feedback {
  readonly kind: FeedbackKind;
  readonly id: string;
}

/** 双语文案取当前语言。 */
function textOf(locale: string | undefined, value: LocalizedText): string {
  return locale?.toLowerCase().startsWith('en') === true ? value.en : value.zh;
}

/** 引导页。 */
export function GuidePage(props: GuidePageProps): ReactElement {
  const t = dictTranslate(props.locale);
  const locale = props.locale;
  // 首页可能同时挂在左栏面板与右侧 tab 两席上,标题 id 不能写死。
  const base = useId().replace(/:/g, '');
  const [feedback, setFeedback] = useState<Feedback>();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => {
    if (timer.current !== undefined) clearTimeout(timer.current);
  }, []);

  const flash = useCallback((next: Feedback): void => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    setFeedback(next);
    timer.current = setTimeout(() => { setFeedback(undefined); }, FEEDBACK_MS);
  }, []);

  const copyPrompt = useCallback((example: GuideExample): void => {
    const copy = props.copy ?? writeClipboard;
    void copy(textOf(locale, example.prompt)).then((ok) => {
      flash({ kind: ok ? 'copied' : 'copyFailed', id: example.id });
      if (ok) props.report?.('ui.home.guide.copy', { example: example.id });
    }).catch(() => {
      flash({ kind: 'copyFailed', id: example.id });
    });
  }, [flash, locale, props.copy, props.report]);

  const openInCreator = useCallback((prompt: LocalizedText, source: string): void => {
    const start = props.startCreator;
    let started = false;
    if (start !== undefined) {
      try {
        started = start(textOf(locale, prompt)) === true;
      } catch {
        started = false;
      }
    }
    if (!started) {
      flash({ kind: 'startUnavailable', id: source });
      return;
    }
    props.report?.('ui.home.guide.start', { source });
  }, [flash, locale, props.report, props.startCreator]);

  /** 一处原地反馈；没有匹配的那条时返回 null。 */
  const notice = (id: string): ReactElement | null => {
    if (feedback === undefined || feedback.id !== id) return null;
    if (feedback.kind === 'copied') {
      return createElement('span', {
        className: 'dsh-invest-home-guide-status',
        role: 'status',
      }, t('guide.copied'));
    }
    if (feedback.kind === 'copyFailed') {
      return createElement('span', {
        className: 'dsh-invest-home-guide-status is-failed',
        role: 'alert',
      }, t('guide.copyFailed'));
    }
    if (feedback.kind === 'startUnavailable') {
      return createElement('span', {
        className: 'dsh-invest-home-guide-status is-failed',
        role: 'alert',
      }, t('guide.unavailable'));
    }
    return null;
  };

  return createElement('div', {
    className: 'dsh-invest-home-guide',
    'data-testid': 'guide-page',
    role: 'group',
    'aria-label': t('guide.aria'),
  },
  createElement('header', { className: 'dsh-invest-home-guide-hero' },
    createElement('h2', { className: 'dsh-invest-home-guide-title' }, textOf(locale, GUIDE_TITLE)),
    createElement('p', { className: 'dsh-invest-home-guide-intro' }, textOf(locale, GUIDE_INTRO)),
    createElement('div', { className: 'dsh-invest-home-guide-actions' },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-button is-primary dsh-invest-home-guide-action',
        'aria-label': t('guide.cta'),
        onClick: () => { openInCreator(GUIDE_BASE_PROMPT, 'cta'); },
      },
      createElement(Sparkles, { size: 14, 'aria-hidden': true }),
      createElement('span', null, t('guide.cta'))),
      createElement('span', { className: 'dsh-invest-home-guide-hint' }, t('guide.ctaHint'))),
    notice('cta')),

  createElement('section', {
    className: 'dsh-invest-home-guide-section',
    'aria-label': t('guide.steps'),
  },
  createElement('h3', { className: 'dsh-invest-home-guide-section-title' }, t('guide.steps')),
  createElement('ol', { className: 'dsh-invest-home-guide-steps' },
    GUIDE_STEPS.map((step, index) => createElement('li', {
      key: step.id,
      className: 'dsh-invest-home-guide-step',
    },
    createElement('span', {
      className: 'dsh-invest-home-guide-step-index',
      'aria-hidden': true,
    }, String(index + 1)),
    createElement('div', { className: 'dsh-invest-home-guide-step-copy' },
      createElement('div', { className: 'dsh-invest-home-guide-step-title' }, textOf(locale, step.title)),
      createElement('div', { className: 'dsh-invest-home-guide-step-detail' }, textOf(locale, step.detail))))))),

  createElement('section', {
    className: 'dsh-invest-home-guide-section',
    'aria-label': t('guide.examples'),
  },
  createElement('div', { className: 'dsh-invest-home-guide-section-head' },
    createElement('h3', { className: 'dsh-invest-home-guide-section-title' }, t('guide.examples')),
    createElement('span', { className: 'dsh-invest-home-guide-hint' }, t('guide.examplesHint'))),
  createElement('ul', { className: 'dsh-invest-home-guide-examples' },
    GUIDE_EXAMPLES.map((example) => {
      const title = textOf(locale, example.title);
      return createElement('li', { key: example.id },
        createElement('article', {
          className: 'dsh-invest-home-guide-example',
          'aria-labelledby': `${base}-${example.id}`,
        },
        createElement('header', { className: 'dsh-invest-home-guide-example-head' },
          createElement('h4', {
            id: `${base}-${example.id}`,
            className: 'dsh-invest-home-guide-example-title',
          }, title),
          createElement('span', { className: 'dsh-invest-home-guide-where' },
            `${t('guide.where')} · ${textOf(locale, example.where)}`)),
        createElement('p', { className: 'dsh-invest-home-guide-example-summary' },
          textOf(locale, example.summary)),
        createElement('pre', { className: 'dsh-invest-home-guide-prompt' },
          textOf(locale, example.prompt)),
        createElement('footer', { className: 'dsh-invest-home-guide-example-foot' },
          createElement('div', { className: 'dsh-invest-home-guide-actions' },
            createElement('button', {
              type: 'button',
              className: 'dsh-invest-home-button dsh-invest-home-guide-action',
              'aria-label': t('guide.ariaOf', { action: t('guide.copy'), title }),
              onClick: () => { copyPrompt(example); },
            },
            feedback?.id === example.id && feedback.kind === 'copied'
              ? createElement(Check, { size: 14, 'aria-hidden': true })
              : createElement(Copy, { size: 14, 'aria-hidden': true }),
            t('guide.copy')),
            createElement('button', {
              type: 'button',
              className: 'dsh-invest-home-button dsh-invest-home-guide-action',
              'aria-label': t('guide.ariaOf', { action: t('guide.open'), title }),
              onClick: () => { openInCreator(example.prompt, example.id); },
            },
            createElement(ArrowUpRight, { size: 14, 'aria-hidden': true }),
            t('guide.open'))),
          notice(example.id))));
    }))),

  createElement('p', { className: 'dsh-invest-home-guide-note' }, textOf(locale, GUIDE_NOTE)));
}
