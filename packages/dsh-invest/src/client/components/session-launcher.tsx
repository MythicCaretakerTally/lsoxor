// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 运行启动器:同一个弹窗里选「实时 / 模拟盘」或「历史回测」。
 *
 * 两个模式都落到同一种实体上:
 * - live 创建并启动一条 Executor Session,成功后把 id 交给页面去打开;
 * - backtest 让 host 把回测结果落成一条 `kind: 'backtest'` 的 Executor Session(引擎结果写进
 *   result.json),成功后打开它。
 *   没有 Executor Session 可打开,把用户带到一个不存在的 id 比留在弹窗里更糟。
 *
 * **回测校验策略自身的配置,不在弹窗里重新配**(输入 67):数据源来自
 * `strategy.dataProviderIds`,账户/标的来自策略已绑定的账户。弹窗只**展示**它们,
 * 不满足就禁用启动并给出原因。
 *
 * 不伪造数据:费用与滑点只画引擎估算返回的数字(拿不到就是 `—`,不是 0),并且是
 * 只读的 —— 它们由选中的引擎从本地数据算出来,不是人肉填的输入框。
 *
 * 阅读顺序就是决策顺序:先选执行方式,再给执行目标 / 回测区间,最后「本次运行」
 * 汇总这一条会话真正会用的东西(目标、标的、风控、费用),再按主按钮。
 *
 * @module dsh-invest/client/components/session-launcher
 */

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Button, Checkbox, Input, Modal, SegmentedControl, StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives';
import { RefreshCw } from 'lucide-react';
import type { BacktestCostEstimate, BacktestEngineInfo } from '../../shared/backtest/engines.ts';
import type { Translate } from '../i18n.ts';
import type {
  ExecutorPageInfo,
  ExecutorPageOptions,
  RiskRuleInfo,
  SymbolSearchPage,
  SymbolSearchQuery,
  TradingApi,
} from '../trading-api.ts';
import { executorInfoOf, newExecutorSessionId, paperSessionAccounts, sessionAccountOf } from '../executor-session-create.ts';
import { useExecutorPager } from '../executor-pager.ts';
import { DEFAULT_CLOCK_EVERY_MS, type SessionInstrument } from 'dsh-invest-executor-session-format';
import { createExecutorSession } from '../executor-session-api.ts';
import { instrumentKeyOf, instrumentLabelOf, riskLimitsOf, type OrderInstrumentRef, type TradingAccount } from '../../shared/trading/index.ts';
import { messageOf } from '../trading-errors.ts';
import type { StrategyView } from '../trading-workspace.ts';
import type { InstallationView } from '../downloads-api.ts';
import type { InvestPagesApi } from '../invest/pages.ts';
import { DEFAULT_LOCALE, resolveText, type LocaleId } from '../../shared/locale.ts';
import { sourceLabel } from '../trading-format.ts';
import { accountVenueOf } from '../trading-account.ts';
import { SymbolSearchPanel, type SymbolSearchEntry } from './symbol-search-panel.tsx';
import { openSymbolSearchSurface, type SymbolSearchSurfaceHandle } from '../symbol-search/surface.tsx';

/** 启动器的两种模式。 */
export type ExecutorSessionLauncherMode = 'live' | 'backtest';

/** 校验列表的一行;只陈述本次真的能确认的事实。 */
export interface ExecutorSessionLauncherCheck {
  readonly id: 'engine' | 'source' | 'account' | 'instrument' | 'range';
  readonly ok: boolean;
  readonly note: string;
}

/** 入参。 */
export interface ExecutorSessionLauncherProps {
  readonly t: Translate;
  readonly api: TradingApi;
  readonly strategy: StrategyView;
  /**
   * 工作区里的全部交易账户。
   *
   * 策略不绑账户(见 0.2.1):账户是这次 Executor Session 的执行目标,所以弹窗必须拿到账户列表,
   * 不能只从策略的既有 Executor Session 里反查 —— 新策略一个 Executor Session 都没有。缺省时退回策略视图上
   * 那份派生账户(单独挂载组件的旧调用方),页面始终传全量列表。
   */
  readonly accounts?: readonly TradingAccount[];
  /** 初始模式;**默认停在「实时 / 模拟盘」**,回测是用户的显式选择(输入 66)。 */
  readonly mode?: ExecutorSessionLauncherMode;
  readonly onClose: () => void;
  /** 创建成功后调用:live 是已启动的 Executor Session,backtest 是已落盘的 Executor Session。 */
  readonly onStarted: (executorSessionId: string) => void;
  /** 源 id → 当前语言的 label（来自 `/sources`）；缺省时显示 id。 */
  readonly sourceLabels?: Readonly<Record<string, string>>;
  /** 已安装、可用的本地模拟执行器；undefined = 旧调用方，不做过滤。 */
  readonly availableExecutors?: readonly InstallationView[];
  /** 全不可用时跳转管理页；缺省不显示按钮。 */
  readonly onOpenSimulator?: () => void;
  /** 页面栈；缺省读当前工作台服务。 */
  readonly pages?: InvestPagesApi;
}

/** 一项成本缺失时的占位符(与交易页其它缺失值同一套记号)。 */
const MISSING = '—';

/** 回测默认看最近 30 天。范围本身仍由用户可改,这里只是初始值。 */
const DEFAULT_RANGE_MS = 30 * 24 * 60 * 60 * 1000;

/** 一个时刻 → `yyyy-mm-dd`(UTC;K 线时间戳是绝对时刻)。 */
function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 日期输入 → epoch ms;非法或空返回 undefined。 */
function instantOf(day: string, endOfDay: boolean): number | undefined {
  if (day.trim() === '') return undefined;
  const value = Date.parse(`${day}T${endOfDay ? '23:59:59' : '00:00:00'}Z`);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * 校验行的标题。
 * @param t - 翻译函数。
 * @param id - 行 id。
 * @returns 该行的标题文案。
 */
function checkLabelOf(t: Translate, id: ExecutorSessionLauncherCheck['id']): string {
  if (id === 'engine') return t('trading.backtest.engine');
  if (id === 'source') return t('trading.backtest.sources');
  if (id === 'account') return t('trading.session.account');
  if (id === 'range') return t('trading.session.range');
  return t('trading.backtest.instrument');
}

/** 风控模式文案（与策略列表/详情同一套词）。 */
function riskLabel(t: Translate, ruleId: string): string {
  if (ruleId === 'human-approval') return t('trading.risk.human');
  if (ruleId === 'full-access') return t('trading.risk.fullAccess');
  if (ruleId === 'autonomous') return t('trading.risk.autonomous');
  return ruleId;
}

/** 目录选中项 → 白名单/回测使用的结构化标的。 */
function orderInstrumentOf(entry: SymbolSearchEntry): OrderInstrumentRef {
  return {
    venue: entry.venue,
    ticker: entry.ticker,
    ...(entry.market === undefined ? {} : { market: entry.market }),
  };
}

/** 品种展示名（未识别时保留原值）。 */
function marketTypeLabel(t: Translate, marketType: string): string {
  switch (marketType) {
    case 'spot': return t('simulator.marketType.spot');
    case 'linear-usdt': return t('simulator.marketType.linear');
    case 'inverse-btc': return t('simulator.marketType.inverse');
    case 'perp': return t('simulator.marketType.perp');
    case 'future': return t('simulator.marketType.future');
    case 'option': return t('simulator.marketType.option');
    case 'stock': return t('simulator.marketType.stock');
    case 'etf': return 'ETF';
    default: return marketType;
  }
}

/** 内置风控规则的文案跟界面语言;插件规则用它自己的 label。 */
function ruleLabelOf(t: Translate, rule: RiskRuleInfo): string {
  if (rule.id === 'human-approval') return t('trading.risk.human');
  if (rule.id === 'full-access') return t('trading.risk.fullAccess');
  if (rule.id === 'autonomous') return t('trading.risk.autonomous');
  return rule.label ?? rule.id;
}

/** 账户模式:实盘与测试网是两种风险,纸面盘不在这里(它属于执行会话)。 */
function accountModeLabel(t: Translate, mode: string): string {
  if (mode === 'live') return t('trading.mode.live');
  if (mode === 'testnet') return t('trading.mode.testnet');
  return mode;
}

/**
 * 运行弹窗。
 * @param props - 见 {@link ExecutorSessionLauncherProps}。
 * @returns 对话框。
 */
export function ExecutorSessionLauncher({ t, api, strategy, accounts: providedAccounts, mode: initialMode = 'live', onClose, onStarted, sourceLabels, availableExecutors, onOpenSimulator, pages }: ExecutorSessionLauncherProps): ReactElement {
  // 账户列表里没有 paper：paper 的账本属于每条 Executor Session，不在这里选全局账户。
  const accounts = (providedAccounts ?? strategy.accounts).filter((item) => item.mode !== 'paper');
  const [mode, setMode] = useState<ExecutorSessionLauncherMode>(initialMode);
  /* 默认选策略上一次用过的账户;没有 Executor Session 的新策略退回账户列表第一个。 */
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => strategy.accounts[0]?.id ?? (providedAccounts ?? [])[0]?.id ?? '');
  /**
   * paper 的账户属于每条 Executor Session，所以这里选的是**执行后端**与起始资金，而不是一个
   * 全局 paper 账户；选中后由 host 在创建 Executor Session 时生成隐藏的 `paper:<executorSessionId>`。
   */
  /*
   * paper 执行器清单可能 200+ 行：只取第一页（20），空闲预取下一页，弹窗里的
   * 「加载更多」再追加。旧 host 没有分页字段时退回全量。
   */
  const executorPageFetcher = useCallback(async (request: ExecutorPageOptions): Promise<ExecutorPageInfo> => {
    if (typeof api.listExecutorsPage === 'function') return api.listExecutorsPage({ ...request, mode: 'paper' });
    if (typeof api.listExecutors !== 'function') return { executors: [], hasNext: false };
    return { executors: (await api.listExecutors()).filter((item) => item.modes.includes('paper')), hasNext: false };
  }, [api]);
  const executorPager = useExecutorPager(executorPageFetcher, { pageSize: 40, mode: 'paper', autoLoad: true });
  const [paperExecutorIds, setPaperExecutorIds] = useState<readonly string[]>([]);
  const [paperCash, setPaperCash] = useState('10000');
  const [paperLeverage, setPaperLeverage] = useState('');
  const [engines, setEngines] = useState<readonly BacktestEngineInfo[]>([]);
  const [cash, setCash] = useState('10000');
  const [timeframe, setTimeframe] = useState('1h');
  const [startDate, setStartDate] = useState(() => dayOf(Date.now() - DEFAULT_RANGE_MS));
  const [endDate, setEndDate] = useState(() => dayOf(Date.now()));
  const [estimateNonce, setEstimateNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  /*
   * 实盘 + 自动模式会在启动瞬间开始下单,host 因此要求调用方带上一次**人类**的明确
   * 确认(allowed-once)。这份勾选就是那一次确认:没有它不派发启动请求。
   */
  const [liveApproved, setLiveApproved] = useState(false);
  const [estimate, setEstimate] = useState<BacktestCostEstimate | undefined>(undefined);
  const [estimateError, setEstimateError] = useState<string | undefined>(undefined);
  /*
   * 创建成功但启动失败时记下那条 Executor Session:再点「开始」只会又建一条(host 回 session-active),
   * 所以主按钮停用,改由「打开已创建的 Executor Session」接管。
   */
  const [createdExecutorSessionId, setCreatedExecutorSessionId] = useState<string | undefined>(undefined);
  /* 标的与风控都是这条会话的安全边界:标的进会话风控白名单,风控规则决定要不要人确认。 */
  const strategyLimits = riskLimitsOf(strategy.strategy.riskRuleConfig);
  const [symbols, setSymbols] = useState<readonly OrderInstrumentRef[]>(strategyLimits.symbolAllowlist);
  const [backtestInstrument, setBacktestInstrument] = useState<SessionInstrument | undefined>(strategyLimits.symbolAllowlist[0]);
  const [riskRules, setRiskRules] = useState<readonly RiskRuleInfo[]>([]);
  const [riskRulesError, setRiskRulesError] = useState<string | undefined>(undefined);
  const [riskRulesNonce, setRiskRulesNonce] = useState(0);
  /** 用户亲手选过的规则;没选过时跟着策略/账户的默认值走。 */
  const [riskRuleChoice, setRiskRuleChoice] = useState<string | undefined>(undefined);
  /** live/testnet 账户的执行器场馆(异步查 `/executors`;paper 自带 venue)。 */
  const [accountVenue, setAccountVenue] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (api.listBacktestEngines === undefined) return undefined;
    let cancelled = false;
    void api.listBacktestEngines().then((next) => { if (!cancelled) setEngines(next); }).catch((caught: unknown) => {
      if (!cancelled) setError(messageOf(caught, t));
    });
  return () => { cancelled = true; };
  }, [api, t]);

  /* 风控规则清单:单选的数据源。旧 host 没这条路由时 `listRiskRules` 会抛,界面退回按 id 猜。 */
  useEffect(() => {
    if (typeof api.listRiskRules !== 'function') return undefined;
    let cancelled = false;
    setRiskRulesError(undefined);
    void api.listRiskRules().then((rules) => {
      if (!cancelled) setRiskRules(rules);
    }).catch((caught: unknown) => {
      if (!cancelled) setRiskRulesError(messageOf(caught, t));
    });
    return () => { cancelled = true; };
  }, [api, riskRulesNonce, t]);

  /*
   * 数据源/账户/标的全部来自策略配置。数据源 id 在引擎注册表里是大写常量
   * (`BINANCE`),策略里存的是小写 provider id,所以展示与匹配都用同一套大写。
   */
  const sources = [...new Set(strategy.dataProviderIds.map((id) => id.trim().toUpperCase()).filter((id) => id !== ''))];
  const engine = engines.find((item) => sources.length > 0 && sources.every((entry) => item.sources.includes(entry)));
  // 账户是 Executor Session 的执行目标:用户在这里选,默认沿用策略上一次用过的那个。
  const account = accounts.find((item) => item.id === selectedAccountId) ?? accounts[0];
  /*
   * 执行器列表用 /executors 的全量：安装/湖只决定「详情跳哪、标的是哪个」，
   * 不该把还没下过数据的执行器从列表里藏掉 —— 用户要看到全部可模拟的执行器。
   */
  const paperExecutors = executorPager.executors.filter((item) => item.modes.includes('paper'));
  const paperSelected = paperExecutors.filter((item) => paperExecutorIds.includes(item.id));
  const paperHasPerp = paperSelected.some((item) => item.supportsLeverage ?? item.market === 'perp');
  /** 起始资金的币种来自执行器；A 股是 CNY、币安是 USDT，别让用户对着裸数字猜。 */
  const paperCurrency = [...new Set(paperSelected.flatMap((item) => (item.settleCurrency === undefined ? [] : [item.settleCurrency])))].join(' / ');
  const paperTarget = paperSelected.length > 0;
  const paperCashOk = !paperTarget || Number(paperCash) > 0;
  const paperLeverageOk = !paperTarget || !paperHasPerp
    || paperLeverage.trim() === '' || (Number(paperLeverage) >= 1 && Number(paperLeverage) <= 125);
  const from = instantOf(startDate, false);
  const to = instantOf(endDate, true);
  const datesOk = from !== undefined && to !== undefined && to > from;
  const cashOk = Number(cash) > 0;
  /* 会话风控白名单为空 = 任何标的都不放行:至少要选一个。 */
  const symbolsOk = symbols.length > 0;
  const backtestSymbolOk = backtestInstrument !== undefined;
  const canRun = engine !== undefined && backtestSymbolOk
    && api.readBars !== undefined
    && api.createExecutorBacktest !== undefined && api.runBacktest !== undefined
    && datesOk && cashOk;
  const canStart = (account !== undefined || paperTarget) && createdExecutorSessionId === undefined && !busy
    && paperCashOk && paperLeverageOk && symbolsOk;
  /*
   * 风控规则:用户选过就用选的;没选过就跟着策略/账户的默认值。默认值不在清单里时
   * 退回内置的人工审批,再退回第一条 —— 不把一个不存在的 id 交给 host。
   */
  const defaultRiskRuleId = strategy.strategy.riskRuleId ?? account?.defaultRiskRuleId ?? (paperTarget ? 'full-access' : 'human-approval');
  const effectiveRiskRuleId = (riskRuleChoice !== undefined && riskRules.some((rule) => rule.id === riskRuleChoice))
    ? riskRuleChoice
    : (riskRules.some((rule) => rule.id === defaultRiskRuleId)
      ? defaultRiskRuleId
      : (riskRules.find((rule) => rule.builtin === true && rule.requiresHuman === true)?.id ?? riskRules[0]?.id ?? defaultRiskRuleId));
  const effectiveRule = riskRules.find((rule) => rule.id === effectiveRiskRuleId);
  /* 规则自己说不需要人时,实盘启动瞬间就会下单 —— 那是要人勾一次确认的那种会话。 */
  const autoApproves = effectiveRule === undefined
    ? effectiveRiskRuleId === 'full-access'
    : effectiveRule.requiresHuman === false;
  const needsLiveApproval = !paperTarget && account !== undefined && account.mode === 'live' && autoApproves;
  const hasTarget = account !== undefined || paperTarget;

  /* 标的候选按执行器的场馆收窄；场馆由 /executors 声明。 */
  const targetVenues: readonly string[] = paperTarget
    ? [...new Set(paperSelected.flatMap((item) => (item.venue === undefined || item.venue === '' ? [] : [item.venue])))]
    : (accountVenue === undefined ? [] : [accountVenue]);
  /* 回测没有执行目标,行情从策略的第一个数据源读,所以候选按同一个 venue 收窄。 */
  const backtestVenues: readonly string[] = sources.length === 0 ? [] : [sources[0]!.toLowerCase()];

  const pickerSurface = useRef<SymbolSearchSurfaceHandle | null>(null);
  const [pickerShowing, setPickerShowing] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => {
    alive.current = false;
    pickerSurface.current?.close();
    pickerSurface.current = null;
  }, []);
  const openPicker = useCallback((target: ExecutorSessionLauncherMode): void => {
    pickerSurface.current?.close();
    const handle = openSymbolSearchSurface({
      title: t('pick.title'),
      ...(pages === undefined ? {} : { pages }),
      onClose: () => {
        pickerSurface.current = null;
        if (alive.current) setPickerShowing(false);
      },
      render: ({ mode, close, pick }) => (
        <SymbolSearchPanel
          t={t}
          mode={mode}
          selection={target === 'live' ? 'multiple' : 'single'}
          venues={target === 'live' ? targetVenues : backtestVenues}
          {...(sourceLabels === undefined ? {} : { venueLabels: sourceLabels })}
          initialSelected={target === 'live' ? symbols.map((symbol) => symbol.ticker) : (backtestInstrument === undefined ? [] : [backtestInstrument.ticker])}
          {...(target === 'live' ? { confirmLabel: t('trading.session.symbolSearch.confirm') } : {})}
          search={async ({ q, venues, limit, offset }) => {
            const page = await searchSymbols({
              venues,
              ...(q === '' ? {} : { q }),
              limit: Math.min(2_000, offset + limit),
            });
            return { rows: page.rows.slice(offset), total: page.total };
          }}
          {...(target === 'live' ? {} : {
            onPick: pick((entry: SymbolSearchEntry) => {
              setBacktestInstrument(orderInstrumentOf(entry));
            }),
          })}
          onConfirm={target === 'live'
            ? (entries) => {
              setSymbols(entries.map(orderInstrumentOf));
            }
            : undefined}
          onClose={close}
        />
      ),
    });
    pickerSurface.current = handle;
    /*
     * 页面栈(工作台内)在宿主 Modal 的遮罩(1000)之下:整页模式打开时先收起
     * 启动器，等它关了再原样回来（状态在这个组件里，不在 Modal 子树里）。弹窗
     * 模式的 z-index 本来就高于 Modal，桌面观感不变。
     */
    if (handle.mode === 'panel') setPickerShowing(true);
  }, [backtestInstrument, backtestVenues, pages, sourceLabels, symbols, t, targetVenues]);

  /* 账户场馆:异步查一次执行器;查不到就退回账户自带的 venue。 */
  const accountExecutorId = account?.executorId;
  const accountVenueFallback = account === undefined ? undefined : accountVenueOf(account);
  useEffect(() => {
    if (paperTarget || accountExecutorId === undefined) {
      setAccountVenue(undefined);
      return undefined;
    }
    let cancelled = false;
    void executorInfoOf(api, accountExecutorId).then((info) => {
      if (!cancelled) setAccountVenue(info?.venue ?? accountVenueFallback);
    }).catch(() => {
      if (!cancelled) setAccountVenue(accountVenueFallback);
    });
    return () => { cancelled = true; };
  }, [api, accountExecutorId, accountVenueFallback, paperTarget]);

  /*
   * 估算跟着「哪一个引擎覆盖这一组数据源」走;范围/刷新只决定重新问一次,不改变
   * 数据源本身。数据源换了就要重新问引擎,不能沿用上一组的数字。
   */
  const estimateKey = engine === undefined ? '' : sources.join(',');
  useEffect(() => {
    const estimateBacktest = api.estimateBacktest;
    if (estimateKey === '' || estimateBacktest === undefined) {
      setEstimate(undefined);
      setEstimateError(undefined);
      return undefined;
    }
    let cancelled = false;
    setEstimate(undefined);
    setEstimateError(undefined);
    void estimateBacktest({ sources: estimateKey.split(',') }).then((next) => {
      // 估算成功后把上一次的失败说明收起来:留着它会让「已经算出来了」和「算不出来」同屏。
      if (!cancelled) { setEstimate(next); setEstimateError(undefined); }
    }).catch((caught: unknown) => {
      if (!cancelled) setEstimateError(messageOf(caught, t));
    });
    return () => { cancelled = true; };
  }, [api, estimateKey, estimateNonce, t]);

  const checks: readonly ExecutorSessionLauncherCheck[] = [
    // 只写引擎自己的名字:它能覆盖的全部源是引擎清单(可达上百个),策略实际用的源在下面单列。
    { id: 'engine', ok: engine !== undefined, note: engine === undefined ? t('trading.backtest.noEngine') : engine.label },
    ...(sources.length === 0
      ? [{ id: 'source' as const, ok: false, note: t('trading.session.check.noSource') }]
      : sources.map((entry) => ({ id: 'source' as const, ok: engine !== undefined, note: sourceLabel(entry, sourceLabels) }))),
    { id: 'instrument', ok: backtestSymbolOk, note: backtestInstrument?.ticker ?? t('trading.session.check.noInstrument') },
    { id: 'range', ok: datesOk, note: datesOk ? `${startDate} → ${endDate}` : t('trading.backtest.badRange') },
  ];

  async function runBacktest(): Promise<void> {
    if (!canRun || engine === undefined || backtestInstrument === undefined || from === undefined || to === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      const bars = await api.readBars!({
        venue: backtestInstrument.venue,
        ticker: backtestInstrument.ticker,
        timeframe,
        // 30 天 × 1h 是 720 根,比默认的 500 大;上限由行情路由校验(5000)。
        limit: 1000,
        from,
        to,
      });
      const result = await api.runBacktest!({ sources, bars, initialCash: Number(cash) });
      const created = await api.createExecutorBacktest!({
        name: `${strategy.name} · Backtest ${strategy.executorSessions.length + 1}`,
        strategyId: strategy.strategy.id,
        engineId: result.engineId,
        initialCash: result.initialCash,
        finalEquity: result.finalEquity,
        pnl: result.pnl,
        pnlPct: result.pnlPct,
        maxDrawdownPct: result.maxDrawdownPct,
        instrument: backtestInstrument,
        trades: result.trades,
      });
      onStarted(created.executorSessionId);
      onClose();
    } catch (caught) {
      setError(messageOf(caught, t));
    } finally {
      setBusy(false);
    }
  }

  /**
   * 新执行会话的唯一创建路径：直接写会话日志；create 返回时 loop 已经 attach，
   * 没有「先建后启动」的第二跳。
   */
  async function startExecutorSession(): Promise<void> {
    if (!hasTarget) return;
    setBusy(true);
    setError(undefined);
    try {
      const executorSessionId = newExecutorSessionId();
      const executors = paperTarget
        ? paperSessionAccounts(executorSessionId, paperSelected, Number(paperCash), paperLeverage)
        : [sessionAccountOf(account!, await executorInfoOf(api, account!.executorId))];
      const riskMode = effectiveRiskRuleId;
      const created = await createExecutorSession({
        sessionId: executorSessionId,
        by: 'human',
        accounts: executors,
        scheduler: { kind: 'every', everyMs: DEFAULT_CLOCK_EVERY_MS },
        riskMode,
        // 标的白名单是这条会话的安全边界:用弹窗里选的那组覆盖策略快照,别的上限保持策略值。
        policies: { risk: { version: 1, value: { mode: riskMode, limits: { ...strategyLimits, symbolAllowlist: symbols } } } },
        ...(strategy.strategy.attachedSessionId === undefined ? {} : { agentSessionId: strategy.strategy.attachedSessionId }),
        strategyId: strategy.strategy.id,
      });
      setCreatedExecutorSessionId(created.executorSessionId);
      onStarted(created.executorSessionId);
      onClose();
    } catch (caught) {
      setError(messageOf(caught, t));
    } finally {
      setBusy(false);
    }
  }

  function costOf(value: number | undefined): string {
    return value === undefined ? MISSING : `${value} bps`;
  }

  const alert = error ?? estimateError;

  /** live 收据里的标的一行:最多列 3 个,其余折成 +N。 */
  const symbolSummary = symbols.length > 3
    ? `${symbols.slice(0, 3).map(instrumentLabelOf).join('、')} +${symbols.length - 3}`
    : symbols.map(instrumentLabelOf).join('、');

  /** 标的搜索:宿主没有目录路由时给出可读失败,而不是打开一个空弹窗。 */
  const apiSearchSymbols = api.searchSymbols;
  const searchSymbols = useCallback((query: SymbolSearchQuery): Promise<SymbolSearchPage> => {
    if (apiSearchSymbols === undefined) {
      return Promise.reject(new Error(t('trading.session.symbolSearch.unavailable')));
    }
    return apiSearchSymbols.call(api, query);
  }, [api, apiSearchSymbols, t]);

  /* 选执行目标:账户单选、模拟盘多选。点账户会清掉模拟盘,两种目标不会同时生效。 */
  function chooseAccount(id: string): void {
    setSelectedAccountId(id);
    setPaperExecutorIds([]);
  }

  function togglePaper(id: string, checked: boolean): void {
    setPaperExecutorIds((current) => checked
      ? (current.includes(id) ? current : [...current, id])
      : current.filter((entry) => entry !== id));
  }

  const loadingTargets = executorPager.loading && accounts.length === 0 && paperExecutors.length === 0;
  const nothingToRun = accounts.length === 0 && paperExecutors.length === 0 && !loadingTargets;
  /* 有安装、但没有可模拟执行器:空态里给一条去管理页的路。 */
  const simulatorEmpty = !executorPager.loading && availableExecutors !== undefined && paperExecutors.length === 0;

  /*
   * footer 左侧的禁用原因:只说**下一个**要满足的条件,不把四五行校验重复一遍。
   * 顺序与阅读顺序一致;空态/确认勾选已经写在正文里,footer 不再复述。
   */
  const capabilityReason = api.readBars === undefined
    ? t('trading.session.check.noBars')
    : (api.createExecutorBacktest === undefined || api.runBacktest === undefined ? t('trading.session.check.noBacktest') : '');
  const disabledReason = mode === 'live'
    ? nothingToRun ? ''
      : !hasTarget ? (paperExecutors.length > 0 ? t('trading.session.check.noTarget') : t('trading.session.check.noAccount'))
        : !symbolsOk ? t('trading.session.check.noSymbol')
          : !paperCashOk ? t('trading.backtest.badCash')
            : !paperLeverageOk ? t('trading.session.badLeverage')
              // 确认勾选就在按钮上方,同一句话不用说两遍。
              : ''
    : !cashOk ? t('trading.backtest.badCash')
      : !datesOk ? t('trading.backtest.badRange')
        : (checks.find((check) => !check.ok)?.note ?? capabilityReason);
  const startDisabled = mode === 'live'
    ? !canStart || (needsLiveApproval && !liveApproved)
    : !canRun;

  /*
   * 面板与宿主 `Modal`(非 headless)一起用:标题、关闭按钮、Escape、焦点归还都由宿主
   * 负责,这里只画这一条会话的内容。`container` 开在卡片上,窄屏按容器宽度收成单列。
   */
  return (
    <Modal
      open={!pickerShowing}
      title={t('trading.session.title')}
      closeLabel={t('trading.session.close')}
      // 创建请求进行中不关弹窗:关掉既看不到错误,也会把成功回调丢到已卸载的组件上。
      onClose={() => { if (!busy) onClose(); }}
      className="dsh-invest-session-dialog"
    >
      <div className="dsh-invest-session-body">
        <p className="dsh-invest-session-subject">{strategy.name}</p>
        {alert === undefined ? null : <p className="dsh-invest-trade-error" role="alert">{alert}</p>}
        <SegmentedControl
          id="session-mode"
          className="dsh-invest-session-modes"
          label={t('trading.session.executionMode')}
          value={mode}
          disabled={busy}
          options={[
            { value: 'live', label: t('trading.session.mode.live') },
            { value: 'backtest', label: t('trading.session.mode.backtest') },
          ]}
          onChange={(next) => { setMode(next); }}
        />
        <div
          id={`session-mode-${mode}-panel`}
          role="tabpanel"
          aria-labelledby={`session-mode-${mode}`}
          className="dsh-invest-session-panel"
        >
          {mode === 'live' ? (
            <div className="dsh-invest-session-group">
              {loadingTargets ? <p className="dsh-invest-session-loading">{t('simulator.loading')}</p> : null}
              {accounts.length === 0 ? null : (
                <>
                  <div className="dsh-invest-session-group-head">
                    <h3>{t('trading.session.account')}</h3>
                  </div>
                  <div className="dsh-invest-session-options" role="radiogroup" aria-label={t('trading.session.account')}>
                    {accounts.map((item) => {
                      const active = !paperTarget && item.id === account?.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className="dsh-invest-session-option dsh-invest-session-account"
                          data-account={item.id}
                          data-active={String(active)}
                          disabled={busy}
                          onClick={() => { chooseAccount(item.id); }}
                        >
                          <span className="dsh-invest-session-option-copy"><strong>{item.label}</strong></span>
                          <Tag tone={item.mode === 'live' ? 'danger' : 'neutral'}>{accountModeLabel(t, item.mode)}</Tag>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
              {paperExecutors.length === 0 ? null : (
                <>
                  <div className="dsh-invest-session-group-head">
                    <h3>{t('trading.session.paperExecutor')}</h3>
                    <span className="dsh-invest-session-group-hint">{t('trading.session.multi')}</span>
                  </div>
                  <div
                    className="dsh-invest-session-options dsh-invest-session-paper-list"
                    data-testid="session-paper"
                    onScroll={(event) => {
                      const list = event.currentTarget;
                      // 滚到离底 48px 就取下一页;分页器自己也在一路预取,这里只负责「用户先到」。
                      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 48) executorPager.loadMore();
                    }}
                  >
                    {paperExecutors.map((item) => {
                      const active = paperExecutorIds.includes(item.id);
                      const locale: LocaleId = t.locale ?? DEFAULT_LOCALE;
                      // 展示名优先用 provider 自带的多语言 label,其次用 `/sources` 的当前语言名(id 只是兜底)。
                      const venue = item.label === undefined
                        ? sourceLabels?.[item.venue ?? ''] ?? item.venue ?? item.id
                        : resolveText(item.label, locale);
                      const product = marketTypeLabel(t, item.marketType ?? item.market ?? '');
                      return (
                        <label
                          key={item.id}
                          className="dsh-invest-session-option dsh-invest-session-paper-option"
                          data-paper-executor={item.id}
                          data-active={String(active)}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            disabled={busy}
                            onChange={(event) => { togglePaper(item.id, event.target.checked); }}
                          />
                          <span className="dsh-invest-session-option-copy">
                            <strong>{venue}</strong>
                            {product === '' ? null : <small>{product}</small>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  {executorPager.error === undefined ? null : (
                    <div className="dsh-invest-session-more-error">
                      <p className="dsh-invest-trade-error" role="alert">{executorPager.error}</p>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="dsh-invest-session-more"
                        onClick={executorPager.executors.length === 0 ? executorPager.refresh : executorPager.loadMore}
                      >
                        {t('retry')}
                      </Button>
                    </div>
                  )}
                  {paperTarget ? (
                    <div className="dsh-invest-session-fields">
                      <label className="dsh-invest-session-field">
                        <span>{`${t('trading.session.paperCash')}${paperCurrency === '' ? '' : ` (${paperCurrency})`}`}</span>
                        <Input
                          className="dsh-invest-session-input"
                          data-testid="session-paper-cash"
                          value={paperCash}
                          inputMode="decimal"
                          disabled={busy}
                          onChange={(event) => { setPaperCash(event.target.value); }}
                        />
                      </label>
                      {paperHasPerp ? (
                        <label className="dsh-invest-session-field">
                          <span>{t('trading.session.paperLeverage')}</span>
                          <Input
                            className="dsh-invest-session-input"
                            data-testid="session-paper-leverage"
                            value={paperLeverage}
                            inputMode="numeric"
                            placeholder="1"
                            disabled={busy}
                            onChange={(event) => { setPaperLeverage(event.target.value); }}
                          />
                        </label>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
              {/* 标的:候选按执行器的场馆收窄;进的是这条会话的风控白名单。 */}
              <div className="dsh-invest-session-group-head">
                <h3>{t('trading.session.symbols')}</h3>
                <Button
                  variant="ghost"
                  size="sm"
                  className="dsh-invest-session-pick"
                  data-testid="session-symbol-pick"
                  disabled={busy || targetVenues.length === 0}
                  title={targetVenues.length === 0 ? t('trading.session.check.noTarget') : undefined}
                  onClick={() => { openPicker('live'); }}
                >
                  {t('trading.session.chooseSymbols')}
                </Button>
              </div>
              {symbols.length === 0 ? (
                <p className="dsh-invest-session-loading">{t('trading.session.noSymbols')}</p>
              ) : (
                <div className="dsh-invest-session-chips" data-testid="session-symbol-chips">
                  {symbols.map((symbol) => (
                    <span key={instrumentKeyOf(symbol)} className="dsh-invest-session-chip">
                      {instrumentLabelOf(symbol)}
                      <button
                        type="button"
                        aria-label={t('trading.session.removeSymbol').replace('{symbol}', instrumentLabelOf(symbol))}
                        disabled={busy}
                        onClick={() => { setSymbols((current) => current.filter((entry) => instrumentKeyOf(entry) !== instrumentKeyOf(symbol))); }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {/* 风控:单选。旧 host 没有规则清单时整节省略,收据仍按 id 写规则。 */}
              {typeof api.listRiskRules !== 'function' ? null : (
                <>
                  <div className="dsh-invest-session-group-head">
                    <h3>{t('trading.session.risk')}</h3>
                  </div>
                  {riskRules.length === 0 ? (
                    riskRulesError === undefined ? (
                      <p className="dsh-invest-session-loading">{t('simulator.loading')}</p>
                    ) : (
                      <div className="dsh-invest-session-more-error">
                        <p className="dsh-invest-trade-error" role="alert">{riskRulesError}</p>
                        <Button variant="ghost" size="sm" className="dsh-invest-session-more" onClick={() => { setRiskRulesNonce((value) => value + 1); }}>{t('retry')}</Button>
                      </div>
                    )
                  ) : (
                    <div className="dsh-invest-session-options" role="radiogroup" aria-label={t('trading.session.risk')}>
                      {riskRules.map((rule) => {
                        const active = rule.id === effectiveRiskRuleId;
                        return (
                          <button
                            key={rule.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className="dsh-invest-session-option dsh-invest-session-rule"
                            data-rule={rule.id}
                            data-active={String(active)}
                            disabled={busy}
                            onClick={() => { setRiskRuleChoice(rule.id); }}
                          >
                            <span className="dsh-invest-session-option-copy"><strong>{ruleLabelOf(t, rule)}</strong></span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
              {nothingToRun ? (
                <div
                  className="dsh-invest-session-empty"
                  data-testid={simulatorEmpty ? 'session-empty-simulator' : 'session-empty'}
                >
                  <p>{t(simulatorEmpty ? 'trading.session.emptySimulator' : 'trading.session.empty')}</p>
                  {onOpenSimulator === undefined ? null : (
                    <Button variant="outline" size="sm" className="dsh-invest-session-open-simulator" onClick={() => { onOpenSimulator(); }}>
                      {t('trading.session.openSimulator')}
                    </Button>
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="dsh-invest-session-group">
              {/* 回测引擎只吃一个标的,所以这里收成单选。候选同样按场馆(策略首个数据源)收窄。 */}
              <div className="dsh-invest-session-symbol-field">
                <div className="dsh-invest-session-field-copy">
                  <span>{t('trading.backtest.instrument')}</span>
                  <strong>{backtestInstrument?.ticker ?? t('trading.session.noSymbols')}</strong>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="dsh-invest-session-pick"
                  data-testid="session-backtest-symbol"
                  disabled={busy || backtestVenues.length === 0}
                  onClick={() => { openPicker('backtest'); }}
                >
                  {t('trading.session.chooseSymbols')}
                </Button>
              </div>
              <div className="dsh-invest-session-fields">
                <label className="dsh-invest-session-field">
                  <span>{t('trading.backtest.startDate')}</span>
                  <Input
                    className="dsh-invest-session-input"
                    type="date"
                    data-testid="backtest-start"
                    value={startDate}
                    disabled={busy}
                    onChange={(event) => { setStartDate(event.target.value); }}
                  />
                </label>
                <label className="dsh-invest-session-field">
                  <span>{t('trading.backtest.endDate')}</span>
                  <Input
                    className="dsh-invest-session-input"
                    type="date"
                    data-testid="backtest-end"
                    value={endDate}
                    disabled={busy}
                    onChange={(event) => { setEndDate(event.target.value); }}
                  />
                </label>
                <label className="dsh-invest-session-field">
                  <span>{t('trading.backtest.initialCash')}</span>
                  <Input
                    className="dsh-invest-session-input"
                    data-testid="backtest-cash"
                    value={cash}
                    inputMode="decimal"
                    disabled={busy}
                    onChange={(event) => { setCash(event.target.value); }}
                  />
                </label>
                <label className="dsh-invest-session-field">
                  <span>{t('trading.backtest.timeframe')}</span>
                  <select
                    className="dsh-invest-session-select"
                    data-testid="backtest-timeframe"
                    value={timeframe}
                    disabled={busy}
                    onChange={(event) => { setTimeframe(event.target.value); }}
                  >
                    <option value="1h">1h</option>
                    <option value="4h">4h</option>
                    <option value="1d">1d</option>
                  </select>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* 本次运行:这一条会话真正会用的东西,不是第二个表单。live 还没有目标时没有
            「本次运行」可言 —— 这时只留目标区/空态;有目标时只补目标区里看不到的两件
            事实(标的、风控),不复述已经选中的账户。 */}
        {mode === 'live' && !hasTarget ? null : (
          <section className="dsh-invest-session-receipt">
            <div className="dsh-invest-session-receipt-head">
              <h3>{t('trading.session.run')}</h3>
              {mode === 'backtest' ? (
                <span className="dsh-invest-session-status" data-state={canRun ? 'ready' : 'pending'}>
                  <StateDot state={canRun ? 'done' : 'warning'} size={8} />
                  {t(canRun ? 'trading.session.status.ready' : 'trading.session.status.pending')}
                </span>
              ) : null}
              {/* 费用/滑点由引擎从本地数据算;人只能让它重算一次,不能手填。 */}
              {mode === 'backtest' && api.estimateBacktest !== undefined ? (
                <button
                  type="button"
                  className="dsh-invest-session-refresh"
                  title={t('trading.backtest.refreshCost')}
                  aria-label={t('trading.backtest.refreshCost')}
                  disabled={busy}
                  onClick={() => { setEstimateNonce((value) => value + 1); }}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <dl className="dsh-invest-session-rows">
              {mode === 'live' ? (
                <>
                  <div className="dsh-invest-session-row">
                    <dt>{t('trading.session.symbols')}</dt>
                    <dd>{symbols.length === 0 ? t('trading.session.noSymbols') : symbolSummary}</dd>
                  </div>
                  <div className="dsh-invest-session-row">
                    <dt>{t('trading.session.risk')}</dt>
                    <dd>{effectiveRule === undefined ? riskLabel(t, effectiveRiskRuleId) : ruleLabelOf(t, effectiveRule)}</dd>
                  </div>
                </>
              ) : (
                <>
                  {checks.map((check, index) => (
                    <div key={`${check.id}-${index}`} className="dsh-invest-session-row" data-check={check.id} data-ok={String(check.ok)}>
                      <dt>{checkLabelOf(t, check.id)}</dt>
                      <dd>{check.note}</dd>
                    </div>
                  ))}
                  <div className="dsh-invest-session-row" data-metric="fee">
                    <dt>{t('trading.session.cost.fee')}</dt>
                    <dd>{costOf(estimate?.feeBps)}</dd>
                  </div>
                  <div className="dsh-invest-session-row" data-metric="slippage">
                    <dt>{t('trading.session.cost.slippage')}</dt>
                    <dd>{costOf(estimate?.slippageBps)}</dd>
                  </div>
                </>
              )}
            </dl>
          </section>
        )}
        {mode === 'backtest' ? <p className="dsh-invest-session-caveat">{t('trading.backtest.note')}</p> : null}

        {/* 实盘 + 自动模式:启动即下单。确认必须是勾选(不是默认值),否则禁用启动。 */}
        <div className="dsh-invest-session-footer">
          {/* 闸门贴着按钮:它要读的东西和它挡住的按钮在同一屏,滚不走。 */}
          {needsLiveApproval ? (
            <div className="dsh-invest-session-gate" data-testid="session-live-approval">
              <Checkbox
                checked={liveApproved}
                disabled={busy}
                label={t('trading.session.confirmLive')}
                onChange={setLiveApproved}
              />
            </div>
          ) : null}
          <div className="dsh-invest-session-actions">
            {/* 禁用原因在左、动作在右:按钮为什么不能点不需要用户逐个校验项去猜。 */}
            <span className="dsh-invest-session-reason" data-testid="session-disabled-reason">{busy ? '' : disabledReason}</span>
            {/* 已经建出 Executor Session 之后只让用户处理那一条,不再提供「再建一条」的入口。 */}
            {createdExecutorSessionId === undefined ? null : (
              <Button variant="outline" size="sm" onClick={() => { onStarted(createdExecutorSessionId); }}>{t('trading.session.openCreated')}</Button>
            )}
            <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>{t('trading.session.cancel')}</Button>
            <Button
              variant="primary"
              size="sm"
              className="dsh-invest-session-start"
              disabled={startDisabled}
              onClick={() => { if (mode === 'live') void startExecutorSession(); else void runBacktest(); }}
            >
              {t(mode === 'live'
                ? (busy ? 'trading.session.starting' : 'trading.session.start')
                : (busy ? 'trading.backtest.running' : 'trading.backtest.run'))}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
