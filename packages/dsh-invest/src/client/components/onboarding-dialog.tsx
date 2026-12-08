// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首跑引导弹窗。
 *
 * 只负责**问卷与视觉**：两个问题、工作区一行、主/次按钮。开新会话、预填 prompt、
 * 写状态由容器（`index.ts` 里的接线）通过 `onStart` 发起；这里不碰宿主服务，
 * 因此可以在 jsdom 里整块渲染。
 *
 * 视觉规则见设计 §5.2.2 的 2026-11-25 修订：**不再有插画/导轨**，宽档单列表单；
 * 窄档把同一份 DOM 拆成三步分页（市场 → 目标 → 开始），正文区上下滚动，
 * 底部主操作固定。宽窄由容器查询分档，不用 JS 量宽度。
 *
 * @module dsh-invest/client/components/onboarding-dialog
 */

import {
  createElement, Fragment, useEffect, useId, useRef, useState, type ReactElement, type ReactNode,
} from 'react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  ArrowRight, Bitcoin, Building2, CandlestickChart, Check, Compass, Eye, FlaskConical,
  Folder, Landmark, Lock, Search, Sparkles,
} from 'lucide-react';
import {
  ONBOARDING_GOALS,
  ONBOARDING_MARKETS,
  ONBOARDING_TEMPLATES,
  type OnboardingGoal,
  type OnboardingMarket,
  type OnboardingTemplate,
} from '../../shared/onboarding.ts';
import type { Translate } from '../i18n.ts';

/** 引导表单的入参（弹窗与整页共用）。 */
export interface OnboardingFormProps {
  readonly t: Translate;
  /** 正在开新会话 / 写状态：期间按钮禁用。 */
  readonly busy: boolean;
  /** 上一次失败的原因（可重试）。 */
  readonly error?: string;
  readonly workspaceLabel: string;
  readonly workspacePath?: string;
  readonly onStart: (input: {
    markets: OnboardingMarket[];
    goal: OnboardingGoal;
    template: OnboardingTemplate;
  }) => void;
  /** 已经跑过的模板卡（`onboarding.json` 的 templates）；只用于标记。 */
  readonly completedTemplates?: readonly OnboardingTemplate[];
  /** 上一次的选择（dismissed 后重开 / 重新引导时恢复）。 */
  readonly initialMarkets?: OnboardingMarket[];
  readonly initialGoal?: OnboardingGoal;
  /** 预填能力或 skill 的降级说明（点之前就告知）。 */
  readonly hint?: string;
  readonly onPickWorkspace: () => void;
  /** 会话打开了但 prompt 没落进输入框时的兜底内容。 */
  readonly fallbackPrompt?: string;
  readonly fallbackCopied?: boolean;
  readonly onCopyFallback?: () => void;
  readonly onFinishFallback?: () => void;
  /** 表单把当前选择报给宿主（页面 header 的关闭要用它写 dismissed）。 */
  readonly onAnswers?: (input: { markets: OnboardingMarket[]; goal: OnboardingGoal }) => void;
  /** `dialog` = Modal 卡片里；`page` = 页面栈整页。 */
  readonly variant?: 'dialog' | 'page';
}

/** 弹窗入参。 */
export interface OnboardingDialogProps extends OnboardingFormProps {
  readonly onClose: (input: { markets: OnboardingMarket[]; goal: OnboardingGoal }) => void;
}

/** 市场 → 图标。 */
const MARKET_ICON: Record<OnboardingMarket, typeof Landmark> = {
  cn: Landmark,
  us: CandlestickChart,
  crypto: Bitcoin,
  hk: Building2,
  prediction: Sparkles,
};

/** 目标 → 图标。 */
const GOAL_ICON: Record<OnboardingGoal, typeof Eye> = {
  watch: Eye,
  research: Search,
  'paper-trade': FlaskConical,
  browse: Compass,
};

/** 窄档分页的页数。 */
const PAGE_COUNT = 3;

/** 带图标的按钮内容。 */
function withIcon(Icon: typeof Landmark, children: ReactNode): ReactElement {
  return createElement('span', { className: 'dsh-invest-onboarding-body' },
    createElement(Icon, { size: 16, strokeWidth: 1.75, 'aria-hidden': 'true' }),
    createElement('span', { className: 'dsh-invest-onboarding-copy' }, children));
}

/**
 * 引导表单本体：问卷、三步分页与页脚；弹窗和页面栈整页共用。
 * @param props - 见 {@link OnboardingFormProps}。
 * @returns 表单元素。
 */
export function OnboardingForm(props: OnboardingFormProps): ReactElement {
  const { t } = props;
  const [markets, setMarkets] = useState<OnboardingMarket[]>(props.initialMarkets ?? []);
  const [goal, setGoal] = useState<OnboardingGoal>(props.initialGoal ?? 'watch');
  /* 窄档当前页；宽档三步同屏可见，这个值不参与布局。 */
  const [page, setPage] = useState(0);
  /* 问完两题后进入模板卡；模板卡不是分页里的一页，宽窄同屏。 */
  const [stage, setStage] = useState<'form' | 'templates'>('form');
  const base = useId().replace(/:/g, '');
  const goalRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const mainRef = useRef<HTMLDivElement | null>(null);
  const stepHeads = useRef<Array<HTMLHeadingElement | null>>([]);
  const firstPageRender = useRef(true);
  const fallbackPrompt = props.fallbackPrompt;
  const fallback = fallbackPrompt !== undefined;
  const canStart = markets.length > 0 && !props.busy;
  const stepNames = [t('onboarding.steps.markets'), t('onboarding.steps.goal'), t('onboarding.steps.start')] as const;

  const toggleMarket = (market: OnboardingMarket): void => {
    setMarkets((current) => {
      const next = current.includes(market)
        ? current.filter((one) => one !== market)
        : [...current, market];
      props.onAnswers?.({ markets: next, goal });
      return next;
    });
  };

  /** 目标卡的 roving tabindex：方向键在 2×2 网格里移动。 */
  const moveGoal = (delta: number): void => {
    const index = ONBOARDING_GOALS.indexOf(goal);
    const next = (index + delta + ONBOARDING_GOALS.length) % ONBOARDING_GOALS.length;
    setGoal(ONBOARDING_GOALS[next] as OnboardingGoal);
    props.onAnswers?.({ markets, goal: ONBOARDING_GOALS[next] as OnboardingGoal });
    goalRefs.current[next]?.focus();
  };

  const goTo = (next: number): void => {
    if (next < 0 || next >= PAGE_COUNT) return;
    setPage(next);
  };

  const nextPage = (): void => {
    if (page === 0 && markets.length === 0) return;
    goTo(page + 1);
  };

  /* 兜底正文出现时自动选中，复制失败也能直接 Cmd/Ctrl+C。 */
  useEffect(() => {
    if (fallbackPrompt === undefined) return;
    const node = fallbackRef.current;
    if (node === null) return;
    node.focus();
    node.select();
  }, [fallbackPrompt]);

  /* 会话已经开了：兜底是收尾页，不再让分页把用户带去空白页。 */
  useEffect(() => {
    if (fallback) {
      setPage(0);
      setStage('form');
    }
  }, [fallback]);

  /*
   * 换页后焦点跟着可见的页走。宽档不会发生换页（翻页按钮 display:none），
   * 所以这条只影响窄档；隐藏页上的 focus 是空操作，不需要用 JS 量宽度。
   */
  useEffect(() => {
    if (firstPageRender.current) {
      firstPageRender.current = false;
      return;
    }
    stepHeads.current[page]?.focus();
    if (mainRef.current !== null) mainRef.current.scrollTop = 0;
  }, [page]);

  const marketGroup = createElement('div', {
    className: 'dsh-invest-onboarding-group',
    role: 'group',
    'aria-labelledby': `${base}-markets`,
  },
  createElement('h3', {
    className: 'dsh-invest-onboarding-label',
    id: `${base}-markets`,
    tabIndex: -1,
    ref: (node: HTMLHeadingElement | null): void => { stepHeads.current[0] = node; },
  }, t('onboarding.markets.label')),
  createElement('div', { className: 'dsh-invest-onboarding-market-grid' },
    ONBOARDING_MARKETS.map((market) => {
      const selected = markets.includes(market);
      return createElement('button', {
        key: market,
        type: 'button',
        className: 'dsh-invest-onboarding-market',
        'aria-pressed': selected,
        'data-market': market,
        onClick: () => { toggleMarket(market); },
      },
      withIcon(MARKET_ICON[market], createElement(Fragment, null,
        createElement('strong', { className: 'dsh-invest-onboarding-name' }, t(`onboarding.market.${market}`)),
        createElement('small', { className: 'dsh-invest-onboarding-hint' }, t(`onboarding.market.${market}.hint`)))),
      selected ? createElement(Check, { size: 14, 'aria-hidden': 'true', className: 'dsh-invest-onboarding-check' }) : null);
    })),
  /*
   * 提示贴着选项：窄档里页脚那行会滚出视口，用户只看到一颗被禁用的
   * 「开始引导」却不知道为什么。两处都留，页脚那行仍负责操作区。
   */
  page === 0 && markets.length === 0
    ? createElement('p', {
      className: 'dsh-invest-onboarding-need dsh-invest-onboarding-need-block',
      role: 'status',
    }, t('onboarding.needMarket'))
    : null);

  const goalGroup = createElement('div', {
    className: 'dsh-invest-onboarding-group',
    role: 'radiogroup',
    'aria-labelledby': `${base}-goals`,
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); moveGoal(1); }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); moveGoal(-1); }
    },
  },
  createElement('h3', {
    className: 'dsh-invest-onboarding-label',
    id: `${base}-goals`,
    tabIndex: -1,
    ref: (node: HTMLHeadingElement | null): void => { stepHeads.current[1] = node; },
  }, t('onboarding.goals.label')),
  createElement('div', { className: 'dsh-invest-onboarding-goal-grid' },
    ONBOARDING_GOALS.map((one) => {
      const checked = goal === one;
      return createElement('button', {
        key: one,
        type: 'button',
        role: 'radio',
        'aria-checked': checked,
        ref: (node: HTMLButtonElement | null): void => { goalRefs.current[ONBOARDING_GOALS.indexOf(one)] = node; },
        tabIndex: checked ? 0 : -1,
        className: 'dsh-invest-onboarding-goal',
        'data-goal': one,
        onClick: () => { setGoal(one); props.onAnswers?.({ markets, goal: one }); },
      },
      withIcon(GOAL_ICON[one], createElement(Fragment, null,
        createElement('strong', { className: 'dsh-invest-onboarding-name' }, t(`onboarding.goal.${one}`)),
        createElement('small', { className: 'dsh-invest-onboarding-hint' }, t(`onboarding.goal.${one}.hint`)))));
    })));

  const workspaceRow = createElement('div', { className: 'dsh-invest-onboarding-workspace' },
    createElement(Folder, { size: 16, 'aria-hidden': 'true' }),
    createElement('div', { className: 'dsh-invest-onboarding-workspace-copy' },
      createElement('strong', null, props.workspaceLabel),
      props.workspacePath === undefined
        ? null
        : createElement('small', { title: props.workspacePath }, props.workspacePath)),
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-onboarding-link',
      onClick: props.onPickWorkspace,
    }, t('onboarding.workspace.pick')));

  const startSummary = createElement('div', { className: 'dsh-invest-onboarding-summary' },
    createElement('h3', {
      className: 'dsh-invest-onboarding-label',
      tabIndex: -1,
      ref: (node: HTMLHeadingElement | null): void => { stepHeads.current[2] = node; },
    }, t('onboarding.startPage.title')),
    createElement('div', { className: 'dsh-invest-onboarding-summary-row' },
      createElement('span', { className: 'dsh-invest-onboarding-summary-key' }, t('onboarding.profile.markets')),
      createElement('span', { className: 'dsh-invest-onboarding-summary-value' },
        markets.length === 0
          ? t('onboarding.market.none')
          : markets.map((one) => t(`onboarding.market.${one}`)).join(' / '))),
    createElement('div', { className: 'dsh-invest-onboarding-summary-row' },
      createElement('span', { className: 'dsh-invest-onboarding-summary-key' }, t('onboarding.profile.goal')),
      createElement('span', { className: 'dsh-invest-onboarding-summary-value' }, t(`onboarding.goal.${goal}`))));

  const fallbackBlock = fallbackPrompt === undefined
    ? null
    : createElement('div', { className: 'dsh-invest-onboarding-fallback' },
      createElement('strong', null, t('onboarding.fallback.title')),
      createElement('p', { className: 'dsh-invest-onboarding-hint' }, t('onboarding.fallback.hint')),
      createElement('textarea', {
        className: 'dsh-invest-onboarding-fallback-text',
        ref: fallbackRef,
        readOnly: true,
        value: fallbackPrompt,
        rows: 4,
        'aria-label': t('onboarding.fallback.title'),
        onFocus: (event: { currentTarget: HTMLTextAreaElement }) => { event.currentTarget.select(); },
      }),
      createElement('div', { className: 'dsh-invest-onboarding-fallback-actions' },
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-onboarding-later',
          onClick: props.onCopyFallback,
        }, props.fallbackCopied === true ? t('onboarding.fallback.copied') : t('onboarding.fallback.copy')),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-onboarding-start',
          onClick: props.onFinishFallback,
        }, t('onboarding.fallback.done'))));

  const pager = createElement('div', { className: 'dsh-invest-onboarding-nav', 'data-testid': 'onboarding-pager' },
    createElement('span', {
      className: 'dsh-invest-onboarding-progress',
      'data-testid': 'onboarding-progress',
    }, t('onboarding.pager.step', {
      current: page + 1,
      total: PAGE_COUNT,
      name: stepNames[page] ?? stepNames[0],
    })),
    page > 0
      ? createElement('button', {
        type: 'button',
        className: 'dsh-invest-onboarding-back',
        'data-testid': 'onboarding-back',
        onClick: () => { goTo(page - 1); },
      }, t('onboarding.pager.back'))
      : null,
    page < PAGE_COUNT - 1
      ? createElement('button', {
        type: 'button',
        className: 'dsh-invest-onboarding-next',
        'data-testid': 'onboarding-next',
        disabled: page === 0 && markets.length === 0,
        onClick: nextPage,
      }, t('onboarding.pager.next'), createElement(ArrowRight, { size: 16, 'aria-hidden': 'true' }))
      : null,
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-onboarding-start',
      'data-testid': 'onboarding-start',
      disabled: !canStart,
      onClick: () => { if (canStart) setStage('templates'); },
    },
    props.busy ? t('onboarding.starting') : t('onboarding.start'),
    createElement(ArrowRight, { size: 16, 'aria-hidden': 'true' })));

  const templatesPane = createElement('section', {
    className: 'dsh-invest-onboarding-templates',
    'data-testid': 'onboarding-templates',
  },
  createElement('h3', { className: 'dsh-invest-onboarding-label' }, t('onboarding.templates.title')),
  createElement('p', { className: 'dsh-invest-onboarding-promise' }, t('onboarding.templates.hint')),
  createElement('div', { className: 'dsh-invest-onboarding-template-grid' },
    ONBOARDING_TEMPLATES.map((template) => {
      const done = props.completedTemplates?.includes(template) === true;
      return createElement('button', {
        key: template,
        type: 'button',
        className: 'dsh-invest-onboarding-template',
        'data-testid': `onboarding-template-${template}`,
        'data-template': template,
        disabled: props.busy,
        onClick: () => { props.onStart({ markets, goal, template }); },
      },
      createElement('strong', { className: 'dsh-invest-onboarding-template-title' }, t(`onboarding.template.${template}.title`)),
      createElement('span', { className: 'dsh-invest-onboarding-template-blurb' }, t(`onboarding.template.${template}.blurb`)),
      createElement('small', { className: 'dsh-invest-onboarding-template-meta' }, t(`onboarding.template.${template}.meta`)),
      done ? createElement('span', { className: 'dsh-invest-onboarding-template-done' }, t('onboarding.templates.done')) : null);
    })),
  createElement('button', {
    type: 'button',
    className: 'dsh-invest-onboarding-later',
    'data-testid': 'onboarding-templates-back',
    onClick: () => { setStage('form'); },
  }, t('onboarding.templates.back')));

  return createElement('div', {
    className: 'dsh-invest-onboarding-form',
    'data-variant': props.variant ?? 'dialog',
    'data-stage': stage,
  },
  createElement('div', {
    className: 'dsh-invest-onboarding-layout',
    'data-page': stage === 'templates' ? 'templates' : String(page),
  },
  createElement('div', { className: 'dsh-invest-onboarding-pane' },
    createElement('div', { className: 'dsh-invest-onboarding-main', ref: mainRef },
      stage === 'templates'
        ? templatesPane
        : createElement(Fragment, null,
          createElement('section', { className: 'dsh-invest-onboarding-step', 'data-step': '0' },
            createElement('p', { className: 'dsh-invest-onboarding-promise' }, t('onboarding.promise')),
            fallback ? fallbackBlock : marketGroup),
          fallback
            ? null
            : createElement('section', { className: 'dsh-invest-onboarding-step', 'data-step': '1' }, goalGroup),
          fallback
            ? null
            : createElement('section', { className: 'dsh-invest-onboarding-step', 'data-step': '2' },
              startSummary,
              workspaceRow,
              props.hint === undefined
                ? null
                : createElement('p', { className: 'dsh-invest-onboarding-hint' }, props.hint)))),
    createElement('footer', { className: 'dsh-invest-onboarding-footer' },
      createElement('span', { className: 'dsh-invest-onboarding-note' },
        createElement(Lock, { size: 12, 'aria-hidden': 'true' }),
        t('onboarding.localOnly')),
      props.error === undefined
        ? null
        : createElement('p', { className: 'dsh-invest-onboarding-error', role: 'alert' }, props.error),
      fallback || stage === 'templates'
        ? null
        : createElement('div', { className: 'dsh-invest-onboarding-actions' },
          markets.length === 0
            ? createElement('span', { className: 'dsh-invest-onboarding-need' }, t('onboarding.needMarket'))
            : null,
          pager)))));
}

/**
 * 弹窗外壳：Modal + 表单。Modal 的关闭（X/Esc/遮罩）也走 dismissed。
 * @param props - 见 {@link OnboardingDialogProps}。
 * @returns 弹窗元素。
 */
export function OnboardingDialog(props: OnboardingDialogProps): ReactElement {
  const answers = useRef({ markets: props.initialMarkets ?? [], goal: props.initialGoal ?? 'watch' });
  return createElement(Modal, {
    open: true,
    onClose: () => { props.onClose(answers.current); },
    title: props.t('onboarding.title'),
    closeLabel: props.t('onboarding.close'),
    className: 'dsh-invest-onboarding',
    contentClassName: 'dsh-invest-onboarding-content',
  },
  createElement(OnboardingForm, {
    ...props,
    onAnswers: (input) => { answers.current = input; props.onAnswers?.(input); },
  }));
}
