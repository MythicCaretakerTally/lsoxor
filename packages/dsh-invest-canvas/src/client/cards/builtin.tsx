// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内置卡片:行情 / 自选列表 / K 线 / 策略会话 / 笔记 / 自定义卡。
 *
 * 六种卡片都注册到同一条类型席位(`priority: 0`),所以下游用更小的 priority 就能
 * 换掉其中任何一个 —— 内置不是特权。
 *
 * ## 边界
 *
 * 卡片不选 provider、不打 HTTP:数据只从 {@link CanvasCardDataPort} 来。
 *  - 行情卡走**场景声明**(`card.subscription`),页面解析后订阅 dataset;
 *  - 自选/K 线走核心的**报价面**(`ctx.invest.quotes`),因为自选是用户数据;
 *  - 笔记没有订阅;
 *  - 自定义卡把正文交给下游注册的 agent 渲染器。
 *
 * @module dsh-invest-canvas/client/cards/builtin
 */

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ArrowUpRight, Check, ExternalLink, Pencil } from 'lucide-react';
import type { LocalizedText } from 'dsh-invest';
import type {
  CanvasAgentRendererComponent,
  CanvasCardProps,
  CanvasCardTypeComponent,
  CanvasCardTypeDescriptor,
} from '../card-contract.ts';
import type { CanvasCard } from '../../shared/canvas.ts';
import { useDatasetData, useQuotes } from './hooks.ts';
import { instrumentRefOf, klineConfigOf, parseOpenTarget } from './target.ts';
import {
  asRecord,
  formatNumber,
  formatPct,
  labelOfRow,
  numberOf,
  pctOfRow,
  rowsOf,
  trendOf,
  valueOfRow,
} from './format.ts';

/** agent 渲染器注册表:页面在上面提供,自有卡片在下面读。 */
export const CanvasAgentContext = createContext<ReadonlyMap<string, CanvasAgentRendererComponent>>(new Map());

function localized(zh: string, en: string): LocalizedText {
  return { zh, en };
}

function cardComponent(
  component: (props: CanvasCardProps) => ReactElement,
  descriptor: CanvasCardTypeDescriptor,
): CanvasCardTypeComponent {
  return Object.assign(component, { cardType: descriptor });
}

/** 一行统一的排版:左标题、右价格与涨跌幅。 */
function Row(props: {
  readonly label: string;
  readonly value?: string;
  readonly pct?: number;
  readonly onClick?: () => void;
}): ReactElement {
  return (
    <div className="dsh-invest-canvas-row" onClick={props.onClick} role={props.onClick === undefined ? undefined : 'button'}>
      <span className="dsh-invest-canvas-row-label">{props.label}</span>
      <span className="dsh-invest-canvas-row-value">{props.value ?? ''}</span>
      {props.pct === undefined
        ? null
        : <span className="dsh-invest-canvas-row-pct" data-trend={trendOf(props.pct)}>{formatPct(props.pct)}</span>}
    </div>
  );
}

function Empty({ text, hint }: { readonly text: string; readonly hint?: string }): ReactElement {
  return (
    <div className="dsh-invest-canvas-empty">
      <span>{text}</span>
      {hint === undefined ? null : <span className="dsh-invest-canvas-empty-hint">{hint}</span>}
    </div>
  );
}

function ErrorBlock({ message, retry, retryLabel }: { readonly message: string; readonly retry: () => void; readonly retryLabel: string }): ReactElement {
  return (
    <div className="dsh-invest-canvas-error">
      <span>{message}</span>
      <button type="button" className="dsh-invest-canvas-link" onClick={retry}>{retryLabel}</button>
    </div>
  );
}

/* ────────────────────────────── 行情 ────────────────────────────── */

export function QuoteCard(props: CanvasCardProps): ReactElement {
  const state = useDatasetData(props);
  const t = props.t;
  const rows = useMemo(() => (state.status === 'ready' ? rowsOf(state.value) : []), [state]);
  const snapshot = useMemo(() => {
    if (state.status !== 'ready' || rows.length !== 1) return undefined;
    const row = rows[0];
    if (row === undefined) return undefined;
    const hasLabel = labelOfRow(row) !== '—';
    const hasValue = valueOfRow(row) !== undefined;
    return hasLabel || hasValue ? undefined : asRecord(state.value);
  }, [state, rows]);

  if (props.unresolved === true) return <Empty text={t('dataset.unavailable')} />;
  if (props.card.subscription !== undefined && props.resolved === undefined) return <Empty text={t('dataset.loading')} />;
  if (state.status === 'idle') return <Empty text={t('dataset.empty')} />;
  if (state.status === 'loading') return <Empty text={t('dataset.loading')} />;
  if (state.status === 'error') return <ErrorBlock message={state.message === '' ? t('dataset.error') : state.message} retry={state.retry} retryLabel={t('action.retry')} />;
  if (state.status === 'empty') return <Empty text={t('dataset.noRows')} />;

  return (
    <div className="dsh-invest-canvas-rows">
      {snapshot === undefined
        ? rows.slice(0, 12).map((row, index) => (
          <Row
            key={index}
            label={labelOfRow(row)}
            value={formatNumber(valueOfRow(row), props.locale)}
            pct={pctOfRow(row)}
          />
        ))
        : Object.entries(snapshot)
          .filter(([key, value]) => key !== 'rows' && (typeof value === 'number' || typeof value === 'string'))
          .slice(0, 8)
          .map(([key, value]) => (
            <Row
              key={key}
              label={key}
              value={typeof value === 'number' ? formatNumber(value, props.locale) : String(value)}
            />
          ))}
      {state.status === 'ready' && state.stale === true
        ? <span className="dsh-invest-canvas-stale">{t('dataset.stale')}</span>
        : null}
    </div>
  );
}

/* ────────────────────────────── 自选列表 ────────────────────────────── */

function idsOf(card: CanvasCard): readonly string[] {
  const value = card.config['ids'];
  if (Array.isArray(value)) return value.filter((one): one is string => typeof one === 'string' && one !== '');
  if (typeof value === 'string') {
    return value.split(',').map((one) => one.trim()).filter((one) => one !== '');
  }
  return [];
}

export function WatchlistCard(props: CanvasCardProps): ReactElement {
  const t = props.t;
  const ids = idsOf(props.card);
  const targets = ids.flatMap((id) => {
    const target = parseOpenTarget(id);
    return target === undefined ? [] : [target];
  });
  const state = useQuotes(props, targets);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(ids.join(', '));

  const apply = (): void => {
    const next = draft.split(',').map((one) => one.trim()).filter((one) => one !== '');
    props.edit?.setConfig({ ids: next });
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="dsh-invest-canvas-form">
        <input
          className="dsh-invest-canvas-input"
          value={draft}
          autoFocus
          placeholder={t('watchlist.placeholder')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') apply();
            if (event.key === 'Escape') setEditing(false);
          }}
          data-no-drag="true"
        />
        <div className="dsh-invest-canvas-form-actions">
          <button type="button" className="dsh-invest-canvas-link" onClick={apply}>
            <Check size={12} /> {t('watchlist.apply')}
          </button>
          <button type="button" className="dsh-invest-canvas-link" onClick={() => setEditing(false)}>{t('action.cancel')}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="dsh-invest-canvas-rows">
      {ids.length === 0
        ? <Empty text={t('watchlist.empty')} />
        : null}
      {state.status === 'unavailable' ? <Empty text={t('watchlist.unavailable')} /> : null}
      {state.status === 'error' ? <ErrorBlock message={state.message ?? t('watchlist.error')} retry={state.retry} retryLabel={t('action.retry')} /> : null}
      {state.quotes.map((quote) => (
        <Row
          key={quote.key}
          label={quote.name ?? quote.code ?? quote.ticker ?? quote.key}
          value={formatNumber(quote.price, props.locale)}
          pct={quote.pct}
        />
      ))}
      {ids.length === 0 && props.edit !== undefined
        ? <button type="button" className="dsh-invest-canvas-link" onClick={() => setEditing(true)}><Pencil size={12} /> {t('watchlist.edit')}</button>
        : null}
      {ids.length > 0 && props.edit !== undefined
        ? <button type="button" className="dsh-invest-canvas-link" onClick={() => setEditing(true)}><Pencil size={12} /> {t('watchlist.edit')}</button>
        : null}
      <button type="button" className="dsh-invest-canvas-link" onClick={() => props.openPage('watchlist')}>
        <ExternalLink size={12} /> {t('watchlist.open')}
      </button>
    </div>
  );
}

/* ────────────────────────────── K 线 ────────────────────────────── */

function Sparkline({ values, zero }: { readonly values: readonly number[]; readonly zero?: number }): ReactElement | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * 100;
    const y = 28 - ((value - min) / span) * 26 - 1;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const last = values[values.length - 1]!;
  const trend = last >= (zero ?? values[0]!) ? 'up' : 'down';
  return (
    <svg className="dsh-invest-canvas-spark" viewBox="0 0 100 28" preserveAspectRatio="none" data-trend={trend} aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

export function KlineCard(props: CanvasCardProps): ReactElement {
  const t = props.t;
  const config = klineConfigOf(props.card.config);
  const target = config.target;
  const timeframe = config.timeframe;
  // 串只用于编辑框回显;报价与打开都读 target 的结构字段。
  const instrumentRef = target === undefined ? '' : instrumentRefOf(target);
  const [editing, setEditing] = useState(false);
  const [symbolDraft, setSymbolDraft] = useState(instrumentRef);
  const [timeframeDraft, setTimeframeDraft] = useState(timeframe);
  const state = useQuotes(props, target === undefined ? [] : [target]);
  const quote = state.quotes[0];

  const apply = (): void => {
    // `target: undefined` 是「清空」:patch 合并后配置里不再有可用的 target。
    props.edit?.setConfig({
      target: parseOpenTarget(symbolDraft),
      timeframe: timeframeDraft.trim() === '' ? '1d' : timeframeDraft.trim(),
    });
    setEditing(false);
  };

  // 每次打开都把草稿对齐当前配置:清空后重新打开不该又看到上一次的串。
  const beginEdit = (): void => {
    setSymbolDraft(instrumentRef);
    setTimeframeDraft(timeframe);
    setEditing(true);
  };

  if (editing) {
    return (
      <div className="dsh-invest-canvas-form">
        <input
          className="dsh-invest-canvas-input"
          value={symbolDraft}
          autoFocus
          placeholder="BINANCE:spot:BTC/USDT"
          onChange={(event) => setSymbolDraft(event.target.value)}
          data-no-drag="true"
        />
        <input
          className="dsh-invest-canvas-input"
          value={timeframeDraft}
          placeholder="1d"
          onChange={(event) => setTimeframeDraft(event.target.value)}
          data-no-drag="true"
        />
        <div className="dsh-invest-canvas-form-actions">
          <button type="button" className="dsh-invest-canvas-link" onClick={apply}><Check size={12} /> {t('action.apply')}</button>
          <button type="button" className="dsh-invest-canvas-link" onClick={() => setEditing(false)}>{t('action.cancel')}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="dsh-invest-canvas-kline">
      <div className="dsh-invest-canvas-kline-head">
        <span className="dsh-invest-canvas-kline-symbol">{target === undefined ? t('kline.symbol') : instrumentRef}</span>
        <span className="dsh-invest-canvas-badge">{timeframe}</span>
        {props.edit === undefined ? null : (
          <button type="button" className="dsh-invest-canvas-icon" onClick={beginEdit} aria-label={t('card.settings')}>
            <Pencil size={12} />
          </button>
        )}
      </div>
      {target === undefined
        ? <Empty text={t('kline.setup')} />
        : (
          <>
            <div className="dsh-invest-canvas-kline-quote">
              <span className="dsh-invest-canvas-price">{quote === undefined ? '—' : formatNumber(quote.price, props.locale)}</span>
              <span className="dsh-invest-canvas-row-pct" data-trend={trendOf(quote?.pct)}>{quote === undefined ? '' : formatPct(quote.pct)}</span>
            </div>
            <Sparkline
              values={quote?.spark ?? []}
              zero={quote?.sparkInterval === '1d' ? undefined : quote?.prevClose}
            />
          </>
        )}
      <button type="button" className="dsh-invest-canvas-link" onClick={() => {
        // 标的详情页自带那张 Vela 图:先复用详情,找不到才退回图表一级页。
        if (target !== undefined && props.openInstrument(target)) return;
        props.openPage('chart');
      }}>
        <ArrowUpRight size={12} /> {t('kline.open')}
      </button>
    </div>
  );
}

/* ────────────────────────────── 策略 / 执行会话 ────────────────────────────── */

export function SessionCard(props: CanvasCardProps): ReactElement {
  const t = props.t;
  const kind = props.card.config['kind'] === 'session' ? 'session' : 'strategy';
  const id = typeof props.card.config['id'] === 'string' ? props.card.config['id'] : '';
  const title = typeof props.card.config['title'] === 'string' ? props.card.config['title'] : '';
  const [editing, setEditing] = useState(false);
  const [kindDraft, setKindDraft] = useState<'strategy' | 'session'>(kind);
  const [idDraft, setIdDraft] = useState(id);

  const apply = (): void => {
    props.edit?.setConfig({ kind: kindDraft, id: idDraft.trim() });
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="dsh-invest-canvas-form">
        <div className="dsh-invest-canvas-segmented">
          <button type="button" data-active={kindDraft === 'strategy' ? 'true' : 'false'} onClick={() => setKindDraft('strategy')}>{t('session.kind.strategy')}</button>
          <button type="button" data-active={kindDraft === 'session' ? 'true' : 'false'} onClick={() => setKindDraft('session')}>{t('session.kind.session')}</button>
        </div>
        <input
          className="dsh-invest-canvas-input"
          value={idDraft}
          autoFocus
          onChange={(event) => setIdDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') apply(); }}
          data-no-drag="true"
        />
        <div className="dsh-invest-canvas-form-actions">
          <button type="button" className="dsh-invest-canvas-link" onClick={apply}><Check size={12} /> {t('action.apply')}</button>
          <button type="button" className="dsh-invest-canvas-link" onClick={() => setEditing(false)}>{t('action.cancel')}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="dsh-invest-canvas-session">
      <div className="dsh-invest-canvas-session-head">
        <span className="dsh-invest-canvas-badge">{kind === 'session' ? t('session.kind.session') : t('session.kind.strategy')}</span>
        {props.edit === undefined ? null : (
          <button type="button" className="dsh-invest-canvas-icon" onClick={() => setEditing(true)} aria-label={t('card.settings')}>
            <Pencil size={12} />
          </button>
        )}
      </div>
      {id === ''
        ? <Empty text={t('session.empty')} />
        : <Row label={title === '' ? id : title} value={id} />}
      <button type="button" className="dsh-invest-canvas-link" onClick={() => props.openPage('strategy')}>
        <ExternalLink size={12} /> {t('session.open')}
      </button>
    </div>
  );
}

/* ────────────────────────────── 笔记 ────────────────────────────── */

export function NoteCard(props: CanvasCardProps): ReactElement {
  const t = props.t;
  const stored = typeof props.card.config['text'] === 'string' ? props.card.config['text'] : '';
  const [draft, setDraft] = useState(stored);
  const storedRef = useRef(stored);
  storedRef.current = stored;

  useEffect(() => {
    if (draft === storedRef.current || props.edit === undefined) return undefined;
    const timer = setTimeout(() => { props.edit?.setConfig({ text: draft }); }, 500);
    return () => { clearTimeout(timer); };
  }, [draft, props.edit]);

  if (props.edit === undefined) {
    return (
      <div className="dsh-invest-canvas-note dsh-invest-canvas-note-readonly">
        {stored === '' ? <span className="dsh-invest-canvas-muted">{t('note.placeholder')}</span> : stored}
      </div>
    );
  }
  return (
    <textarea
      className="dsh-invest-canvas-note"
      value={draft}
      placeholder={t('note.placeholder')}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => { if (draft !== storedRef.current) props.edit?.setConfig({ text: draft }); }}
      data-no-drag="true"
    />
  );
}

/* ────────────────────────────── 自定义卡(下游渲染) ────────────────────────────── */

export function AgentCard(props: CanvasCardProps): ReactElement {
  const t = props.t;
  const renderers = useContext(CanvasAgentContext);
  const rendererId = typeof props.card.config['renderer'] === 'string' ? props.card.config['renderer'] : '';
  const Renderer = rendererId === '' ? undefined : renderers.get(rendererId);
  const options = asRecord(props.card.config['options']) ?? {};

  if (Renderer === undefined) {
    return (
      <div className="dsh-invest-canvas-empty">
        <span>{t('card.agentMissing')}</span>
        <span className="dsh-invest-canvas-empty-hint">{t('card.agentMissingHint', { renderer: rendererId === '' ? '—' : rendererId })}</span>
      </div>
    );
  }
  return <Renderer {...props} options={options} />;
}

/* ────────────────────────────── 注册表 ────────────────────────────── */

/** 一个内置类型的注册项。 */
export interface BuiltinCardType {
  readonly id: string;
  readonly component: CanvasCardTypeComponent;
}

/** 内置六种卡片;顺序就是「加卡」菜单的顺序。 */
export const BUILTIN_CARD_TYPES: readonly BuiltinCardType[] = Object.freeze([
  {
    id: 'quote',
    component: cardComponent(QuoteCard, {
      label: localized('行情', 'Market data'),
      description: localized('一份数据集快照(榜单、指数、资金流……)', 'A dataset snapshot (rankings, indices, fund flow…).'),
      order: 10,
      priority: 0,
      minWidth: 240,
      minHeight: 140,
      defaultWidth: 300,
      defaultHeight: 200,
      create: () => ({ subscription: { id: 'sina:global', scene: 'market:global' } }),
    }),
  },
  {
    id: 'watchlist',
    component: cardComponent(WatchlistCard, {
      label: localized('自选列表', 'Watchlist'),
      description: localized('一组标的的最新价与涨跌幅。', 'Latest prices and changes for a set of instruments.'),
      order: 20,
      priority: 0,
      minWidth: 240,
      minHeight: 180,
      defaultWidth: 300,
      defaultHeight: 240,
      create: () => ({ config: { ids: [] } }),
    }),
  },
  {
    id: 'kline',
    component: cardComponent(KlineCard, {
      label: localized('K 线', 'Chart'),
      description: localized('一个标的的行情入口,点开进现有图表。', 'A symbol entry point that opens the existing chart.'),
      order: 30,
      priority: 0,
      minWidth: 280,
      minHeight: 200,
      defaultWidth: 380,
      defaultHeight: 260,
      create: () => ({ config: { timeframe: '1d' } }),
    }),
  },
  {
    id: 'session',
    component: cardComponent(SessionCard, {
      label: localized('策略 / 执行会话', 'Strategy / session'),
      description: localized('指向一个策略或执行会话的动作卡。', 'An action card pointing at a strategy or executor session.'),
      order: 40,
      priority: 0,
      minWidth: 220,
      minHeight: 140,
      defaultWidth: 280,
      defaultHeight: 180,
      create: () => ({ config: { kind: 'strategy', id: '' } }),
    }),
  },
  {
    id: 'note',
    component: cardComponent(NoteCard, {
      label: localized('笔记', 'Note'),
      description: localized('写下你的判断。', 'Write down your reasoning.'),
      order: 50,
      priority: 0,
      minWidth: 160,
      minHeight: 120,
      defaultWidth: 240,
      defaultHeight: 160,
      create: () => ({ config: { text: '' } }),
    }),
  },
  {
    id: 'agent',
    component: cardComponent(AgentCard, {
      label: localized('自定义卡', 'Custom card'),
      description: localized('由下游插件提供渲染。', 'Rendered by a downstream plugin.'),
      order: 60,
      priority: 0,
      minWidth: 220,
      minHeight: 140,
      defaultWidth: 300,
      defaultHeight: 200,
      create: () => ({ config: { renderer: '' } }),
    }),
  },
]);

/** 类型 id → 组件的快速查询(页面用来判「类型缺失」)。 */
export function builtinTypeIds(): ReadonlySet<string> {
  return new Set(BUILTIN_CARD_TYPES.map((one) => one.id));
}

/** 数值工具再导出,卡片实现与测试共用。 */
export { formatNumber, formatPct, rowsOf, numberOf };
