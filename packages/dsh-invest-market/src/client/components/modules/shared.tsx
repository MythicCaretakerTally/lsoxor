// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分区外壳与共用状态件。
 *
 * 从 `components/market-surface.tsx` 里抽出来：分类页（全球 / A 股 / 部分覆盖 /
 * 缺口 / 全部分类）与详情 tab 共用同一套「标题 + 数据态 + 空态 + 重试」的壳，
 * 各页面只负责自己的内容。
 *
 * 三层责任：`Section` 是「这一节在说什么」，`Card` 是这一节里并列的一块，
 * `SectionBody` 只回答「这一块现在是什么数据态」。
 *
 * @module dsh-invest-market/client/components/modules/shared
 */

import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { formatClock, type Tone } from '../../format.ts';
import {
  boundTranslate,
  DEFAULT_LOCALE,
  NAMESPACE,
  type LocaleSource,
  type Translate,
} from '../../i18n.ts';
import { isQuietPhase } from '../../market-phase.ts';
import { hiddenByConfiguration, type DatasetState } from '../../use-dataset.ts';
import type { MarketStatus } from '../../market-data.ts';

/** 当前语言 + 翻译函数（语言面晚到时页面自己重渲染）。 */
export function useLocale(source: LocaleSource): { t: Translate; locale: string } {
  const face = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  const active = face?.getSnapshot().active ?? DEFAULT_LOCALE;
  return { t: boundTranslate(face, NAMESPACE), locale: active };
}

/** 把未知值收窄成数组；缓存/旧 provider 的形状不认时按空处理。 */
export function listOf<T>(value: readonly T[] | undefined): readonly T[] {
  return Array.isArray(value) ? value : [];
}

/** 方向 class。 */
export function toneClass(tone: Tone): string {
  return `is-${tone}`;
}

/** 已知错误码的人类说明；未知码才显示原始 message。 */
const ERROR_CODES = new Set([
  'rate-limited', 'not-covered', 'upstream-error', 'timeout', 'down', 'bad-request', 'unknown',
]);

/** 把 dataset 错误码折成一句人话；原始 message 只进 title（诊断用）。 */
export function errorText(t: Translate, code: string, message: string): string {
  return ERROR_CODES.has(code) ? t(`error.${code}`) : message;
}

/** 状态条的色调。 */
export type ChipTone = 'loading' | 'live' | 'cached' | 'stale' | 'empty' | 'closed' | 'error';

/** 一个状态条。 */
export interface ChipSpec {
  readonly tone: ChipTone;
  readonly label: string;
  readonly title?: string;
}

/** 一条状态条。 */
export function Chip({ spec }: { spec: ChipSpec }): ReactNode {
  return (
    <span className={`dsh-invest-market-chip is-${spec.tone}`} title={spec.title}>
      {spec.label}
    </span>
  );
}

/**
 * 数据态条：loading / cached / stale / empty / error。
 *
 * 实时（live）不挂条 —— 页头已经写着「交易中」，每个分区再挂一个「实时」只会把
 * 真正需要被看见的旧数据/休市挤掉。休市同理：它是整个市场的一件事，只在页头
 * 说一次，不在每个分区重复。
 */
export function dataChip<T>(
  t: Translate,
  state: DatasetState<T>,
  locale: string,
): ChipSpec | undefined {
  switch (state.status) {
    case 'loading':
      return { tone: 'loading', label: t('state.loading') };
    case 'error':
      return { tone: 'error', label: t('state.error'), title: state.message };
    case 'empty':
      return { tone: 'empty', label: t('state.empty') };
    case 'ready':
      if (state.cached) {
        return {
          tone: 'cached',
          label: t('state.cached'),
          title: t('state.cachedHint', { time: formatClock(state.asOf, locale) }),
        };
      }
      if (state.stale) return { tone: 'stale', label: t('state.staleChip'), title: t('state.stale') };
      return undefined;
  }
}

/** 非交易时段的阶段条；交易中/集合竞价不占位置。 */
export function phaseChip(t: Translate, phase: MarketStatus): ChipSpec | undefined {
  if (!isQuietPhase(phase)) return undefined;
  if (phase === 'closed') return { tone: 'closed', label: t('state.closed') };
  if (phase === 'break') return { tone: 'closed', label: t('status.break') };
  if (phase === 'preopen') return { tone: 'closed', label: t('status.preopen') };
  return undefined;
}

/** 把可选的数据态条折成数组（Card / Section 都接受空数组）。 */
export function maybeChip(spec: ChipSpec | undefined): readonly ChipSpec[] {
  return spec === undefined ? [] : [spec];
}

/** 一段可重试的失败说明。 */
export function RetryNotice({ t, retry }: { t: Translate; retry: () => void }): ReactNode {
  return (
    <div className="dsh-invest-market-notice" role="alert">
      <span className="dsh-invest-market-notice-text">{t('state.error')}</span>
      <button type="button" className="dsh-invest-market-text-button" onClick={retry}>
        {t('state.retry')}
      </button>
    </div>
  );
}

/** 骨架行。 */
export function SkeletonRows({ rows = 3 }: { rows?: number }): ReactNode {
  return (
    <div className="dsh-invest-market-skeleton-rows" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className="dsh-invest-market-skeleton-row" />
      ))}
    </div>
  );
}

/** 空态：可读的标题 + 一句解释（休市时解释换掉，标题仍是「暂无数据」）。 */
export function EmptyState({ t, closed }: { t: Translate; closed: boolean }): ReactNode {
  return (
    <div className="dsh-invest-market-empty" role="status">
      <strong className="dsh-invest-market-empty-title">{t('state.empty')}</strong>
      <span className="dsh-invest-market-empty-detail">
        {closed ? t('state.emptyClosed') : t('state.emptyHint')}
      </span>
    </div>
  );
}

/** 整页都没有数据时的一张卡：说清缺什么，并给一个可重试的入口。 */
export function EmptyCard(props: {
  readonly title: string;
  readonly body: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}): ReactNode {
  return (
    <div className="dsh-invest-market-empty-card" role="status">
      <strong>{props.title}</strong>
      <p>{props.body}</p>
      {props.onAction === undefined || props.actionLabel === undefined ? null : (
        <button type="button" className="dsh-invest-market-empty-card-action" onClick={props.onAction}>
          {props.actionLabel}
        </button>
      )}
    </div>
  );
}

/**
 * 只在至少一个数据态 ready 时画卡片。
 *
 * 可选增强（估值这类）不能用 loading 当「会出现」的信号：候选全缺 Token 时
 * 先画骨架再收到 unconfigured 会闪一下。loading / empty / error / unconfigured
 * 全部先不画，数据到了再出现。
 */
export function ConfiguredGate(props: {
  readonly states: readonly DatasetState<unknown>[];
  readonly children: ReactNode;
}): ReactNode {
  return props.states.some((state) => state.status === 'ready') ? props.children : null;
}

/** 一个分区的数据态外壳。 */
export function SectionBody<T>(props: {
  readonly state: DatasetState<T>;
  readonly t: Translate;
  readonly closed: boolean;
  readonly skeleton?: ReactNode;
  readonly children: (value: T) => ReactNode;
}): ReactNode {
  const { state, t, closed, skeleton, children } = props;
  // 全未配置 / 一个可用 provider 都没装：不给一张永远点不好的错误卡。
  if (hiddenByConfiguration(state)) return null;
  if (state.status === 'loading') {
    return (
      <div className="dsh-invest-market-loading" aria-busy="true" aria-label={t('state.loading')}>
        <span className="dsh-invest-market-sr-only">{t('state.loading')}</span>
        {skeleton ?? <SkeletonRows />}
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="dsh-invest-market-notice" role="alert" title={state.message}>
        <span className="dsh-invest-market-notice-text">{t('state.error')}</span>
        <span className="dsh-invest-market-notice-detail">{errorText(t, state.code, state.message)}</span>
        <button type="button" className="dsh-invest-market-text-button" onClick={state.retry}>
          {t('state.retry')}
        </button>
      </div>
    );
  }
  if (state.status === 'empty') {
    return <EmptyState t={t} closed={closed} />;
  }
  if (state.status !== 'ready') return null;
  return <>{children(state.value)}</>;
}

/**
 * 一个顶层分区。
 *
 * 标题后面拖一条细线到状态条：它把「这一节叫什么」和「这一节的状态」拉成一行，
 * 代替原来每节一张带边框的卡片 —— 分区之间的分隔靠留白与细线，不靠叠盒子。
 */
export function Section(props: {
  readonly kind: string;
  readonly title: string;
  readonly chips?: readonly ChipSpec[];
  readonly retry?: { readonly label: string; readonly onClick: () => void };
  readonly children: ReactNode;
}): ReactNode {
  const chips = props.chips ?? [];
  return (
    <section
      className="dsh-invest-market-section"
      data-section={props.kind}
      aria-label={props.title}
    >
      <div className="dsh-invest-market-section-head">
        <h3 className="dsh-invest-market-section-title">{props.title}</h3>
        <span className="dsh-invest-market-section-rule" aria-hidden="true" />
        {chips.length === 0 && props.retry === undefined ? null : (
          <span className="dsh-invest-market-chips">
            {chips.map((chip) => <Chip key={`${chip.tone}:${chip.label}`} spec={chip} />)}
            {props.retry === undefined ? null : (
              <button type="button" className="dsh-invest-market-chip is-action" onClick={props.retry.onClick}>
                {props.retry.label}
              </button>
            )}
          </span>
        )}
      </div>
      {props.children}
    </section>
  );
}

/**
 * 分区里的一个模块（带标题的一格）。
 *
 * 它比 Section 低一级：Section 是「这一节在说什么」，Card 是这一节里并列的一块。
 */
export function Card(props: {
  readonly title: string;
  readonly module: string;
  readonly tone?: Tone;
  readonly className?: string;
  readonly chips?: readonly ChipSpec[];
  readonly retry?: () => void;
  readonly t: Translate;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      className={`dsh-invest-market-card${props.className === undefined ? '' : ` ${props.className}`}`}
      data-module={props.module}
    >
      <div className="dsh-invest-market-card-head">
        <h4 className="dsh-invest-market-card-title">
          {props.tone === undefined ? null : (
            <span className={`dsh-invest-market-card-dot ${toneClass(props.tone)}`} aria-hidden="true" />
          )}
          {props.title}
        </h4>
        <span className="dsh-invest-market-chips">
          {props.chips?.map((chip) => <Chip key={`${chip.tone}:${chip.label}`} spec={chip} />)}
          {props.retry === undefined ? null : (
            <button type="button" className="dsh-invest-market-chip is-action" onClick={props.retry}>
              {props.t('state.retry')}
            </button>
          )}
        </span>
      </div>
      {props.children}
    </div>
  );
}

/** 分区标题行的重试按钮：只有「有旧值/缓存值」时才出现。 */
export function retryActionOf<T>(
  t: Translate,
  state: DatasetState<T>,
): { readonly label: string; readonly onClick: () => void } | undefined {
  if (state.status !== 'ready' || (!state.cached && !state.stale)) return undefined;
  return { label: t('state.retry'), onClick: state.retry };
}

/** 一组数据态里最新的一帧时间（只看 ready）。 */
export function latestAsOf(states: readonly DatasetState<unknown>[]): number | undefined {
  let latest: number | undefined;
  for (const state of states) {
    if (state.status !== 'ready') continue;
    latest = latest === undefined ? state.asOf : Math.max(latest, state.asOf);
  }
  return latest;
}

/**
 * 把「本页最新一帧的时间」报给壳（页头用它显示「更新于」）。
 *
 * 只在时间真的变了时回调：`report` 的身份不参与依赖，否则壳每次渲染都会收到一次
 * 同样的值、再触发一次渲染。
 * @param states - 本页订阅的所有 dataset 状态。
 * @param report - 壳给的上报函数（按 tab 绑定）。
 */
export function useReportDataTime(
  states: readonly DatasetState<unknown>[],
  report?: (asOf: number | undefined) => void,
): void {
  const latest = latestAsOf(states);
  const ref = useRef(report);
  ref.current = report;
  useEffect(() => { ref.current?.(latest); }, [latest]);
}

/**
 * 一行标的/板块。
 *
 * `heat`（0..1）只在板块热点里给：它把行背景染成一条按幅度伸缩的色带，让「哪个
 * 板块最热」在一眼之内可读，而不必逐行比较百分比。榜单不给色带 —— 名次徽标
 * 已经承担了同一件事。
 */
export function Row(props: {
  rank: number;
  name: string;
  code: string;
  tone: Tone;
  primary: string;
  secondary?: string;
  /** 次要值的涨跌色：资金榜里「金额的方向」和「当天涨跌」不是一回事。 */
  secondaryTone?: Tone;
  heat?: number;
  onOpen?: () => void;
  openLabel?: string;
}): ReactNode {
  const { onOpen, heat } = props;
  return (
    <li
      className={`dsh-invest-market-row${onOpen === undefined ? '' : ' is-clickable'}`}
      {...(onOpen === undefined
        ? {}
        : {
          role: 'button',
          tabIndex: 0,
          'aria-label': props.openLabel,
          onClick: onOpen,
          onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onOpen();
          },
        })}
    >
      {heat === undefined ? null : (
        <span
          className={`dsh-invest-market-heat-bar ${toneClass(props.tone)}`}
          style={{ width: `${Math.max(0, Math.min(1, heat)) * 100}%` }}
          aria-hidden="true"
        />
      )}
      <span className={`dsh-invest-market-rank${props.rank === 1 ? ` ${toneClass(props.tone)}` : ''}`}>
        {props.rank}
      </span>
      <span className="dsh-invest-market-identity">
        <span className="dsh-invest-market-name">{props.name}</span>
        <span className="dsh-invest-market-code">{props.code}</span>
      </span>
      <span className="dsh-invest-market-value">
        <span className={`dsh-invest-market-primary ${toneClass(props.tone)}`}>{props.primary}</span>
        {props.secondary === undefined ? null : (
          <span className={`dsh-invest-market-secondary${props.secondaryTone === undefined ? '' : ` ${toneClass(props.secondaryTone)}`}`}>
            {props.secondary}
          </span>
        )}
      </span>
    </li>
  );
}
