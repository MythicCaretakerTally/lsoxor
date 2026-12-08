// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 新建下载:单页表单。
 *
 * ### 一页,不向导
 *
 * 下载窗口的参数互相牵连(动作决定要不要结束日期,市场决定可选周期与标的目录),
 * 但分步会把「我到底选了什么」藏起来,而这一页的字段数量还远没到需要分步的量级。
 * 所以全部字段在一页里,提交时一次校验。
 *
 * ### 动作决定窗口的形状
 *
 * - `static`:固定区间,必须有结束日期;`to` 按那一天的最后时刻算,但**按现在截断**
 *   (host 拒绝 `to > now`,而今天的结尾还在未来)。
 * - `latest` / `follow`:终点由调度器算,所以既不显示也不提交 `to` —— 带上会被 host
 *   回 400,而那个错误对用户毫无意义(他根本没看到这个字段)。
 *
 * ### 日期只到「日」
 *
 * 起点与终点都是本地零点,见 `date.ts`。预设(`近 N 天`)是
 * 「今天零点往前推 N 天」,不是「现在往前推 N×24h」:按时刻推会让同一个预设在两
 * 次点击之间得到不同的起点。
 *
 * ### 用原生日期输入,不装日历组件
 *
 * 这是「下载固定区间」的单字段，预设已经覆盖了绝大多数相对区间；为一个日期再
 * 维护一套日历弹窗（键盘导航、焦点管理、屏幕阅读器）只会增加依赖与失效面。
 * 原生 `<input type="date">` 自带系统日历/移动端滚轮与可访问语义；`min`/`max`
 * 只做提示，提交前仍由 `problem()` 与 host 各校验一次。
 *
 * ### 市场与标的目录
 *
 * 换市场会清空已选标的:标的代码只在它自己的目录里唯一,把上一个市场的选择带过去
 * 会让 host 去解析一批不存在的标的。
 *
 * @module dsh-invest/client/components/downloads/new-download-dialog
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { Button, Input, Modal, Pill } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  type CreateDownloadInput,
  type DownloadsApi,
  type MarketView,
  type SelectorInput,
  type Timeframe,
} from '../../downloads-api.ts';
import type { Translate } from '../../i18n.ts';
import type { ExecutorInfo } from '../../trading-api.ts';
import { addDays, endOfDay, formatDay, parseDay, startOfDay } from './date.ts';
import { SymbolSearchPanel } from '../symbol-search-panel.tsx';
import { openSymbolSearchSurface, type SymbolSearchSurfaceHandle } from '../../symbol-search/surface.tsx';

/** 起点预设(天);顺序就是按钮顺序。 */
const PRESET_DAYS = [7, 30, 90] as const;
/** 没给预填时默认的起点。 */
const DEFAULT_FROM_DAYS = 30;
/** 默认周期:绝大多数下载要的就是日线。 */
const DEFAULT_TF: Timeframe = '1d';

/** 空态模板的预填。 */
export interface NewDownloadPrefill {
  /** 起点预设天数(空态模板 = 90)。 */
  readonly fromDays?: number;
  /** 结束日期(本地零点);`static` 才用。 */
  readonly to?: number;
  /** 预选市场;缺省取第一个可用市场。 */
  readonly venue?: string;
  readonly marketType?: string;
  /** 预选周期；缺省按市场默认（日线）。补齐缺口时传「有缺口的周期」。 */
  readonly tfs?: readonly Timeframe[];
}

/** 新建下载入参。 */
export interface NewDownloadDialogProps {
  readonly t: Translate;
  /** `listMarkets()` 的结果;不可用的市场(未启用或没有标的)不列出来。 */
  readonly markets: readonly MarketView[];
  /**
   * 与模拟交易页同一个来源（`/executors`）的 paper 执行器；执行器下拉只列这些，
   * 不再把「有行情、但没模拟盘执行器」的市场混进来。
   */
  readonly executors?: readonly ExecutorInfo[];
  /**
   * 标的目录客户端。
   *
   * 它是「指定标的」那一项的依赖,而 market/period 都来自轮子的能力表,不需要它。
   * 因此它是**必需**的:没有它就没法做一个诚实的标的选择器(列一批编出来的代码
   * 比没有更糟),而页面本来就持有客户端。
   */
  readonly api: DownloadsApi;
  /** 只读实例:提交按钮禁用。 */
  readonly readOnly?: boolean;
  /** 预填(空态模板 = 近 90 天)。 */
  readonly initial?: NewDownloadPrefill;
  readonly onCancel: () => void;
  readonly onSubmit: (input: CreateDownloadInput) => void;
  /** 取「现在」;测试缝。 */
  readonly now?: () => number;
}

/** 市场的稳定键;`venue`/`marketType` 各自不允许含 `::`。 */
function marketKeyOf(market: MarketView): string {
  return `${market.venue}::${market.marketType}`;
}

/** 品种展示名（执行器列表里用它区分同一 venue 的不同市场）。 */
function marketTypeLabelOf(t: Translate, marketType: string): string {
  switch (marketType) {
    case 'spot': return t('simulator.marketType.spot');
    case 'linear-usdt': return t('simulator.marketType.linear');
    case 'inverse-btc': return t('simulator.marketType.inverse');
    case 'perp': return t('simulator.marketType.perp');
    case 'future': return t('simulator.marketType.future');
    case 'option': return t('simulator.marketType.option');
    case 'stock': return t('simulator.marketType.stock');
    default: return marketType;
  }
}

/** 市场展示名：驱动给了自己的 label 就用它，否则用 venue + 本地化市场键（默认 label 是 `venue · marketType`）。 */
function marketLabelOf(t: Translate, market: MarketView): string {
  if (market.label !== `${market.venue} · ${market.marketType}`) return market.label;
  return `${market.venue} · ${marketTypeLabelOf(t, market.marketType)}`;
}

/** 一个市场默认选哪个周期:优先日线,否则它的第一个。 */
function defaultTfs(market: MarketView): readonly Timeframe[] {
  if (market.timeframes.includes(DEFAULT_TF)) return [DEFAULT_TF];
  return market.timeframes.length === 0 ? [] : [market.timeframes[0]!];
}

/** 一个市场可下载(能解析出标的)吗。 */
function usableMarket(market: MarketView): boolean {
  // 0 且 symbolsIndexed=false 是「索引还没建」，不是「这个市场没有标的」：
  // 仍允许进入表单，标的弹窗会实时取目录。
  return market.enabled && (market.symbols > 0 || market.symbolsIndexed === false);
}

/**
 * 新建下载表单。
 * @param props - 见 {@link NewDownloadDialogProps}。
 * @returns 弹窗。
 */
export function NewDownloadDialog({
  t, markets, executors, api, readOnly = false, initial, onCancel, onSubmit, now = Date.now,
}: NewDownloadDialogProps): ReactElement {
  // 同一个表单可能被挂两次(比如两次打开),固定 id 会让 label 指向另一个实例的 select。
  const marketFieldId = useId();

  const usable = useMemo(() => {
    const list: { readonly executor: ExecutorInfo; readonly market: MarketView }[] = [];
    for (const executor of executors ?? []) {
      if (!executor.id.startsWith('paper:')) continue;
      const venue = executor.venue;
      const marketType = executor.marketType;
      if (venue === undefined || marketType === undefined) continue;
      const market = markets.find((one) => one.venue === venue && one.marketType === marketType);
      if (market === undefined || !usableMarket(market)) continue;
      list.push({ executor, market });
    }
    return list;
  }, [executors, markets]);
  const today = startOfDay(now());
  const firstMarket = (initial === undefined
    ? usable[0]
    : usable.find((one) => one.market.venue === initial.venue && one.market.marketType === initial.marketType) ?? usable[0])?.market;

  const [marketKey, setMarketKey] = useState(() => (firstMarket === undefined ? '' : marketKeyOf(firstMarket)));
  const [tfs, setTfs] = useState<readonly Timeframe[]>(() => {
    if (initial?.tfs !== undefined && initial.tfs.length > 0) return initial.tfs;
    return firstMarket === undefined ? [] : defaultTfs(firstMarket);
  });
  const [fromDays, setFromDays] = useState<number | undefined>(initial?.fromDays ?? DEFAULT_FROM_DAYS);
  const [fromDay, setFromDay] = useState<number | undefined>(undefined);
  const [toDay, setToDay] = useState<number | undefined>(initial?.to ?? today);
  const [action, setAction] = useState<CreateDownloadInput['action']>('static');
  const [selectorKind, setSelectorKind] = useState<SelectorInput['kind']>('all');
  const [rankText, setRankText] = useState('100');
  const [symbols, setSymbols] = useState<readonly string[]>([]);
  const [picking, setPicking] = useState<'symbols' | undefined>(undefined);
  const symbolSurface = useRef<SymbolSearchSurfaceHandle | null>(null);
  useEffect(() => () => {
    symbolSurface.current?.close();
    symbolSurface.current = null;
  }, []);
  /** 下载目录按 cursor 翻页；面板按 offset 要行，所以在这里把已取过的页缓存下来。 */
  const symbolPages = useRef(new Map<string, { rows: string[]; total: number; cursor: string | null; done: boolean }>());
  const [error, setError] = useState<string | undefined>(undefined);

  // 市场晚到(页面还在读 `listMarkets()`)时,`usable[0]` 会从 undefined 变成真市场;
  // 状态里的 `''` 让它们靠这里的兜底认领第一个可用市场,不需要在渲染里改 state。
  const market = usable.find((one) => marketKeyOf(one.market) === marketKey)?.market ?? usable[0]?.market;

  useEffect(() => {
    if (market === undefined) return;
    /*
     * 换市场后只丢掉不属于它的周期。剩下的都还合法时**保留**它们 —— 把
     * 「10 个里只有 1 个不支持」处理成「回到默认的 1d」会悄悄改掉用户的选择。
     */
    setTfs((current) => {
      // 市场晚到：表单先渲染时还没有市场，空选择要认领它的默认周期。
      if (current.length === 0) return defaultTfs(market);
      const keep = current.filter((tf) => market.timeframes.includes(tf));
      if (keep.length === current.length) return current;
      return keep.length === 0 ? defaultTfs(market) : keep;
    });
  }, [market]);

  // 预设与自定义是**两条互斥的起点**,不是两个可同时生效的值:fromDays 有值时用它。
  const from = fromDays === undefined ? fromDay : addDays(today, -fromDays);
  /**
   * 结束日期的**日界**(那天最后一毫秒)。
   *
   * 截断到 `now()` 只在提交时做:渲染期取一次 now 会让「同一个表单看两次」得到
   * 两个不同的 to,而校验与提交必须对同一份值给出一致的答案。
   */
  const toEnd = toDay === undefined ? undefined : endOfDay(toDay);
  /*
   * 原生日期输入只认 `YYYY-MM-DD`；提交值仍是本地零点。
   * 起点有预设时，输入框显示预设算出来的那一天，用户一改就切回自定义。
   */
  const fromValue = from === undefined ? '' : formatDay(from);
  const fromMax = formatDay(toDay ?? today);
  const toValue = toDay === undefined ? '' : formatDay(toDay);
  const toMin = from === undefined ? undefined : formatDay(from);

  const selector = useMemo<SelectorInput>(() => {
    // 「按成交量前 N」必须显式带上排序口径：老 host 会忽略它，新 host 才按成交量排。
    if (selectorKind === 'rank') return { kind: 'rank', rank: Number(rankText), order: 'volume' };
    if (selectorKind === 'list') return { kind: 'list', symbols: [...symbols] };
    return { kind: 'all' };
  }, [rankText, selectorKind, symbols]);

  const chooseMarket = useCallback((next: string): void => {
    setMarketKey(next);
    // 标的代码只在它自己的目录里唯一:带过去等于让 host 解析一批不存在的标的。
    setSymbols([]);
    setError(undefined);
  }, []);

  /** 提交前的校验;返回字典 key,校验通过返回 undefined。 */
  const problem = useCallback((): string | undefined => {
    if (market === undefined) return 'downloads.empty.noMarket';
    if (tfs.length === 0) return 'downloads.new.error.tfs';
    if (from === undefined) return 'downloads.new.error.from';
    // 原生日期输入允许键盘输入未来日期；host 对 from > now 回 400，在表单层先挡。
    if (from > now()) return 'downloads.new.error.from';
    if (selectorKind === 'rank' && (!Number.isInteger(Number(rankText)) || Number(rankText) < 1)) {
      return 'downloads.new.error.rank';
    }
    if (selectorKind === 'list' && symbols.length === 0) return 'downloads.new.error.symbols';
    if (action === 'static') {
      if (toEnd === undefined) return 'downloads.new.error.to';
      // 原生输入允许键盘输入未来日；host 只接受 <= now，表单先给出可读错误。
      if (toDay !== undefined && toDay > today) return 'downloads.new.error.toFuture';
      if (toEnd < from) return 'downloads.new.error.range';
    }
    return undefined;
  }, [action, from, market, now, rankText, selectorKind, symbols.length, tfs.length, toDay, today, toEnd]);

  const submit = useCallback((): void => {
    const key = problem();
    if (key !== undefined || market === undefined || from === undefined) {
      setError(t(key ?? 'downloads.new.error.from'));
      return;
    }
    setError(undefined);
    onSubmit({
      action,
      venue: market.venue,
      marketType: market.marketType,
      selector,
      kinds: market.kinds,
      tfs: [...tfs],
      from,
      // latest/follow 的终点由调度器算:带上 `to` 会被 host 回 400。
      // 截断放在这里(提交那一刻),不是渲染期:host 拒绝 `to > now`。
      ...(action === 'static' && toEnd !== undefined ? { to: Math.min(toEnd, now()) } : {}),
    });
  }, [action, from, market, now, onSubmit, problem, selector, t, tfs, toEnd]);

  const summaryParts = [
    market === undefined ? '—' : marketLabelOf(t, market),
    tfs.length === 0 ? '—' : tfs.join(' · '),
    from === undefined
      ? '—'
      : action === 'static'
        ? `${formatDay(from)} → ${toDay === undefined ? '—' : formatDay(toDay)}`
        : `${formatDay(from)} → ${t(`downloads.new.action.${action}`)}`,
    selectorKind === 'all'
      ? t('downloads.new.selector.all')
      : selectorKind === 'rank'
        ? `${t('downloads.new.selector.rank')} · ${rankText}`
        : symbols.length === 0
          ? t('downloads.new.selector.empty')
          : t('downloads.new.selector.selected', { count: symbols.length }),
  ];

  return (
    <>
      <Modal
        /*
         * 选标的时先收起下载弹窗：面板自带 backdrop，和这里的 Modal 叠在一起时，
         * 宿主的遮罩会盖在面板上，用户/ e2e 都点不到标的行。
         */
        open={picking !== 'symbols'}
        headless
        title={t('downloads.new.title')}
        onClose={onCancel}
        className="dsh-invest-downloads-dialog dsh-invest-downloads-dialog--sheet"
      >
        <div className="dsh-invest-downloads-dialog-inner" data-testid="downloads-new-dialog">
          <div className="dsh-invest-downloads-dialog-head">
            <h3 className="dsh-invest-downloads-dialog-title">{t('downloads.new.title')}</h3>
            <button
              type="button"
              className="dsh-invest-downloads-dialog-close"
              data-action="close-new"
              aria-label={t('downloads.new.cancel')}
              onClick={onCancel}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="dsh-invest-downloads-dialog-body">
            {usable.length === 0 ? (
              <p className="dsh-invest-downloads-placeholder">{t('downloads.empty.noMarket')}</p>
            ) : (
              <>
                <div className="dsh-invest-downloads-dialog-field">
                  <label className="dsh-invest-downloads-dialog-label" htmlFor={marketFieldId}>
                    {t('downloads.new.market')}
                  </label>
                  <div className="dsh-invest-downloads-dialog-control">
                    <div className="dsh-invest-downloads-select-wrap">
                      <select
                        id={marketFieldId}
                        className="dsh-invest-downloads-select"
                        data-testid="downloads-new-market"
                        value={market === undefined ? '' : marketKeyOf(market)}
                        onChange={(event) => { chooseMarket(event.target.value); }}
                      >
                        {usable.map((one) => (
                          <option key={one.executor.id} value={marketKeyOf(one.market)}>
                            {marketLabelOf(t, one.market)}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={12} aria-hidden="true" />
                    </div>
                  </div>
                </div>

                <div className="dsh-invest-downloads-dialog-field">
                  <span className="dsh-invest-downloads-dialog-label">{t('downloads.new.timeframes')}</span>
                  <div className="dsh-invest-downloads-dialog-control">
                    <div className="dsh-invest-downloads-tf-line">
                      <div className="dsh-invest-downloads-tfs">
                        {(market?.timeframes ?? []).map((tf) => (
                          <Pill
                            key={tf}
                            active={tfs.includes(tf)}
                            data-tf={tf}
                            aria-pressed={tfs.includes(tf)}
                            onClick={() => {
                              setTfs((current) => (current.includes(tf)
                                ? current.filter((one) => one !== tf)
                                : [...current, tf]));
                              setError(undefined);
                            }}
                          >
                            {tf}
                          </Pill>
                        ))}
                      </div>
                      <div className="dsh-invest-downloads-tf-actions">
                        <Button size="sm" variant="outline" data-action="tf-all" onClick={() => { setTfs(market?.timeframes ?? []); }}>
                          {t('downloads.new.tfAll')}
                        </Button>
                        <Button size="sm" variant="outline" data-action="tf-none" onClick={() => { setTfs([]); }}>
                          {t('downloads.new.tfNone')}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="dsh-invest-downloads-dialog-field">
                  <span className="dsh-invest-downloads-dialog-label">{t('downloads.new.from')}</span>
                  <div className="dsh-invest-downloads-dialog-control">
                    <div className="dsh-invest-downloads-dialog-row">
                      {PRESET_DAYS.map((days) => (
                        <Button
                          key={days}
                          size="sm"
                          variant="outline"
                          data-action={`from-${days}d`}
                          aria-pressed={fromDays === days}
                          onClick={() => { setFromDays(days); setFromDay(undefined); setError(undefined); }}
                        >
                          {t(`downloads.new.from.${days}d`)}
                        </Button>
                      ))}
                      <Input
                        type="date"
                        className="dsh-invest-downloads-date"
                        data-testid="downloads-new-from-date"
                        aria-label={t('downloads.new.from')}
                        title={t('downloads.new.from.custom')}
                        value={fromValue}
                        max={fromMax}
                        onChange={(event) => {
                          // 一改自定义日期就退出预设，否则提交仍按预设计算。
                          setFromDays(undefined);
                          setFromDay(parseDay(event.target.value));
                          setError(undefined);
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* latest/follow 的终点由调度器算:这个字段不该出现,更不该被提交。 */}
                {action === 'static' ? (
                  <div className="dsh-invest-downloads-dialog-field">
                    <span className="dsh-invest-downloads-dialog-label">{t('downloads.new.to')}</span>
                    <div className="dsh-invest-downloads-dialog-control">
                      <div className="dsh-invest-downloads-dialog-row">
                        <Input
                          type="date"
                          className="dsh-invest-downloads-date"
                          data-testid="downloads-new-to-date"
                          aria-label={t('downloads.new.to')}
                          title={t('downloads.new.to')}
                          value={toValue}
                          min={toMin}
                          max={formatDay(today)}
                          onChange={(event) => {
                            setToDay(parseDay(event.target.value));
                            setError(undefined);
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ) : null}

                <div className="dsh-invest-downloads-dialog-field">
                  <span className="dsh-invest-downloads-dialog-label">{t('downloads.new.selector')}</span>
                  <div className="dsh-invest-downloads-dialog-control">
                    <div className="dsh-invest-downloads-dialog-row" role="group" aria-label={t('downloads.new.selector')}>
                      {(['all', 'rank', 'list'] as const).map((kind) => (
                        <Button
                          key={kind}
                          size="sm"
                          variant="outline"
                          data-action={`selector-${kind}`}
                          aria-pressed={selectorKind === kind}
                          onClick={() => { setSelectorKind(kind); setError(undefined); }}
                        >
                          {t(`downloads.new.selector.${kind}`)}
                        </Button>
                      ))}
                    </div>
                    {selectorKind === 'rank' ? (
                      <div className="dsh-invest-downloads-dialog-row">
                        <label className="dsh-invest-downloads-tf">
                          {t('downloads.new.selector.rankLabel')}
                          <Input
                            type="number"
                            className="dsh-invest-downloads-number"
                            data-testid="downloads-new-rank"
                            min={1}
                            step={1}
                            value={rankText}
                            onChange={(event) => { setRankText(event.target.value); setError(undefined); }}
                          />
                        </label>
                      </div>
                    ) : null}
                    {selectorKind === 'list' ? (
                      <div className="dsh-invest-downloads-dialog-row">
                        <Button
                          size="sm"
                          variant="outline"
                          data-action="pick-symbols"
                          onClick={() => {
                            if (market === undefined) return;
                            symbolSurface.current?.close();
                            setPicking('symbols');
                            symbolSurface.current = openSymbolSearchSurface({
                              title: t('pick.title'),
                              onClose: () => { symbolSurface.current = null; setPicking(undefined); },
                              render: ({ mode, close }) => (
                                <SymbolSearchPanel
                                  t={t}
                                  mode={mode}
                                  selection="multiple"
                                  venues={[market.venue]}
                                  initialSelected={symbols}
                                  confirmLabel={t('downloads.symbol.apply')}
                                  search={async ({ q, limit, offset }) => {
                                    const cacheKey = `${market.venue}\u0000${market.marketType}\u0000${q}`;
                                    let cache = symbolPages.current.get(cacheKey);
                                    if (cache === undefined) {
                                      cache = { rows: [], total: 0, cursor: null, done: false };
                                      symbolPages.current.set(cacheKey, cache);
                                    }
                                    while (!cache.done && cache.rows.length < offset + limit) {
                                      const page = await api.listSymbols({
                                        venue: market.venue,
                                        marketType: market.marketType,
                                        order: 'symbol',
                                        limit: 200,
                                        ...(q === '' ? {} : { q }),
                                        ...(cache.cursor === null ? {} : { cursor: cache.cursor }),
                                      });
                                      cache.rows.push(...page.symbols);
                                      cache.total = page.total;
                                      cache.cursor = page.nextCursor;
                                      cache.done = page.nextCursor === null || page.symbols.length === 0;
                                    }
                                    return {
                                      rows: cache.rows.slice(offset, offset + limit).map((ticker) => ({ venue: market.venue, ticker })),
                                      total: cache.total,
                                    };
                                  }}
                                  onClose={close}
                                  onConfirm={(entries) => { setSymbols(entries.map((entry) => entry.ticker)); setError(undefined); }}
                                />
                              ),
                            });
                          }}
                        >
                          {t('downloads.new.selector.pick')}
                        </Button>
                        <span className="dsh-invest-downloads-dialog-hint" data-testid="downloads-new-selected-count">
                          {symbols.length === 0
                            ? t('downloads.new.selector.empty')
                            : t('downloads.new.selector.selected', { count: symbols.length })}
                        </span>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="dsh-invest-downloads-dialog-field">
                  <span className="dsh-invest-downloads-dialog-label">{t('downloads.new.action')}</span>
                  <div className="dsh-invest-downloads-dialog-control">
                    <div className="dsh-invest-downloads-dialog-row" role="group" aria-label={t('downloads.new.action')}>
                      {(['static', 'latest', 'follow'] as const).map((kind) => (
                        <Button
                          key={kind}
                          size="sm"
                          variant="outline"
                          data-action={`action-${kind}`}
                          aria-pressed={action === kind}
                          onClick={() => { setAction(kind); setError(undefined); }}
                        >
                          {t(`downloads.new.action.${kind}`)}
                        </Button>
                      ))}
                    </div>
                    <p className="dsh-invest-downloads-dialog-hint">{t(`downloads.new.action.${action}.hint`)}</p>
                  </div>
                </div>
              </>
            )}

            {error === undefined ? null : (
              <p className="dsh-invest-downloads-dialog-error" data-testid="downloads-new-error" role="alert">{error}</p>
            )}
          </div>

          <div className="dsh-invest-downloads-dialog-footer">
            {/* 没有可用市场时摘要全是占位符，不如不画。 */}
            {usable.length === 0 ? null : (
              <div className="dsh-invest-downloads-dialog-summary" data-testid="downloads-new-summary">
                <span className="dsh-invest-downloads-dialog-summary-label">{t('downloads.new.summary')}</span>
                <span className="dsh-invest-downloads-dialog-summary-value">{summaryParts.join(' · ')}</span>
              </div>
            )}
            <div className="dsh-invest-downloads-dialog-foot">
              <Button size="sm" variant="outline" data-action="cancel-new" onClick={onCancel}>
                {t('downloads.new.cancel')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                data-action="submit-new"
                data-testid="downloads-new-submit"
                disabled={readOnly}
                onClick={submit}
              >
                {t('downloads.new.submit')}
              </Button>
            </div>
          </div>
        </div>
      </Modal>

    </>
  );
}
