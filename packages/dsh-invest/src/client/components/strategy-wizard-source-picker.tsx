// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 创建策略向导第 2 步的数据源多选。
 *
 * 为什么不是一列复选框:
 *
 * 1. **名字可能重复。** 交易所连接派生出来的源只带用户起的连接名 + 市场后缀
 *    (`我的币安 · Spot`);同一个连接名建了实盘和测试网两条,列表里就是两个一模一样的
 *    文字。这里把交易所、市场与模式拆成独立的元信息,重复的名字也能分辨。
 * 2. **源会越来越多。** 搜索、按维度过滤与分组是三个不同的问题:搜索解决「我知道
 *    它叫什么」,过滤解决「只要现货」,分组解决「按交易所看」。三件事都做,而不是让
 *    用户在一长条列表里自己找。
 * 3. **实盘与测试网可以同时选。** 策略只声明消费哪些源;模式不同的源可以混选,
 *    混选时给一句提示,不悄悄限制。
 *
 * @module dsh-invest/client/components/strategy-wizard-source-picker
 */

import { useMemo, useState, type ReactElement } from 'react';
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import type { Translate } from '../i18n.ts';
import { sourceLabel } from '../trading-format.ts';

/**
 * 一个数据源的展示元信息。
 *
 * 交易所派生源由设置里的连接补全;公开行情源没有模式,归到 `public`。
 */
export interface SourceMeta {
  /** 交易所连接派生的源,还是公开行情源。缺省按公开源处理。 */
  readonly kind?: 'exchange' | 'public';
  /** 交易所适配器 id(`binance` / `okx` …);同交易所的不同市场归到一组。 */
  readonly exchangeId?: string;
  /** 交易所展示名;界面优先用它。 */
  readonly exchangeLabel?: string;
  /** 市场:交易所源是连接的 market(spot/perp…),公开源取 manifest 的 marketType。 */
  readonly market?: string;
  /** 连接模式。公开源没有。 */
  readonly mode?: 'live' | 'testnet' | 'paper';
}

/** 入参。 */
export interface SourcePickerProps {
  readonly t: Translate;
  /** 可选的源 id。 */
  readonly sources: readonly string[];
  /** 源 id → 人能读的名字。缺席时按 id 兜底。 */
  readonly sourceLabels?: Readonly<Record<string, string>> | undefined;
  /** 源 id → 交易所/市场/模式。缺席时按公开行情源处理。 */
  readonly sourceMeta?: Readonly<Record<string, SourceMeta>> | undefined;
  /** 已选中的源 id;顺序即选择顺序。 */
  readonly selected: readonly string[];
  /** 选择变化。 */
  readonly onChange: (next: readonly string[]) => void;
}

/** 分组维度。 */
type GroupBy = 'exchange' | 'market' | 'mode';

/** 公开行情源与未知源的稳定分组 key(不能和真实 id 撞)。 */
const PUBLIC_KEY = '\u0000public';
const OTHER_KEY = '\u0000other';

/** 分组维度顺序。 */
const GROUP_ORDER: readonly GroupBy[] = ['exchange', 'market', 'mode'];

/** 超过这个行数的组默认折叠:公开行情一次挂几十上百条,展开会把连接过的交易所挤到下面。 */
const LARGE_GROUP = 12;

/** 组 key → 稳定的 testid 片段(public/other 有不可见字符,不能直接用)。 */
function testKeyOf(key: string): string {
  if (key === PUBLIC_KEY) return 'public';
  if (key === OTHER_KEY) return 'other';
  return key.replace(/[^a-zA-Z0-9_-]+/g, '-');
}

/** 市场 key → 字典 key。没列的按原样显示,不编一个中文名。 */
const MARKET_KEYS: Readonly<Record<string, string>> = {
  spot: 'trading.market.spot',
  perp: 'trading.market.perp',
  linear: 'trading.market.linear',
  'linear-usdt': 'trading.market.linear-usdt',
  inverse: 'trading.market.inverse',
  'inverse-btc': 'trading.market.inverse-btc',
  future: 'trading.market.future',
  option: 'trading.market.option',
  stock: 'trading.market.stock',
  etf: 'trading.market.etf',
};

/** 一行数据源的展示投影。 */
interface SourceRow {
  readonly id: string;
  readonly primary: string;
  readonly secondary: string;
  readonly exchangeKey: string;
  readonly exchangeLabel: string;
  readonly marketKey: string;
  readonly marketLabel: string;
  readonly modeKey: string;
  readonly modeLabel: string;
  /** 搜索用的小写拼接串。 */
  readonly search: string;
}

/** 一个过滤值。 */
interface FilterOption {
  readonly key: string;
  readonly label: string;
  readonly count: number;
}

/**
 * 市场 key → 当前语言的标签。
 * @param t - 翻译函数。
 * @param market - 市场 key。
 * @returns 能读的标签;空 key 返回空串。
 */
function marketLabelOf(t: Translate, market: string): string {
  if (market === '') return '';
  const key = MARKET_KEYS[market];
  return key === undefined ? market : t(key);
}

/**
 * 模式 key → 当前语言的标签。
 * @param t - 翻译函数。
 * @param mode - `live` / `testnet` / `paper` / `public`。
 * @returns 能读的标签;空 key 返回空串。
 */
function modeLabelOf(t: Translate, mode: string): string {
  if (mode === 'live') return t('trading.mode.live');
  if (mode === 'testnet') return t('trading.mode.testnet');
  if (mode === 'paper') return t('trading.mode.paper');
  if (mode === 'public') return t('trading.wizard.sources.mode.public');
  return '';
}

/**
 * 一个源 id → 一行展示投影。
 * @param t - 翻译函数。
 * @param id - 源 id。
 * @param labels - 名字表。
 * @param meta - 元信息表。
 * @returns 行投影。
 */
function rowOf(
  t: Translate,
  id: string,
  labels: Readonly<Record<string, string>> | undefined,
  meta: Readonly<Record<string, SourceMeta>> | undefined,
): SourceRow {
  const info = meta?.[id];
  const raw = sourceLabel(id, labels).trim();
  const isExchange = info?.kind === 'exchange' || info?.mode === 'live' || info?.mode === 'testnet';
  const exchangeId = (info?.exchangeId ?? '').trim();
  const exchangeName = (info?.exchangeLabel ?? '').trim() || exchangeId;
  /*
   * 交易所连接按适配器归组(同一家的现货/永续、实盘/测试网放在一起);
   * 公开源没有「连接」这一层,几十个 provider 各占一组只会让列表变成噪音,
   * 统一收进「公开行情」—— 要找某一家用搜索,要按市场用市场过滤。
   */
  const exchangeKey = isExchange
    ? (exchangeId !== '' ? exchangeId : exchangeName !== '' ? exchangeName : OTHER_KEY)
    : PUBLIC_KEY;
  const exchangeLabel = isExchange
    ? (exchangeName !== '' ? exchangeName : t('trading.wizard.sources.other'))
    : t('trading.wizard.sources.public');
  const marketKey = (info?.market ?? '').trim().toLowerCase();
  const marketLabel = marketLabelOf(t, marketKey);
  const modeKey = isExchange ? (info?.mode ?? '') : 'public';
  const modeLabel = modeLabelOf(t, modeKey);

  /*
   * 名字本身不可读时(设置里的 label 被清空、或只剩一个 id)用元信息拼一个;
   * 只对带下划线的派生 id 兜底,不把普通的 `broken` 美化成 `Broken` ——
   * 那会让用户以为设置里存的是另一个名字。
   */
  let primary = raw;
  if (primary === '' || primary === id) {
    /*
     * 交易所源用「交易所 · 市场」补一个可读名;公开源没有交易所这一层,
     * 把市场当名字会丢掉源本身,所以保留 id。
     */
    const parts = isExchange && exchangeName !== '' ? [exchangeName, marketLabel].filter((part) => part !== '') : [];
    primary = parts.length > 0 ? parts.join(' · ') : id;
  }

  /* 名字里已经写了的交易所/市场不再重复一遍;重复的副标题只会让两行看起来一样长。 */
  const primaryLower = primary.toLowerCase();
  const secondaryParts: string[] = [];
  if (isExchange && exchangeName !== '' && !primaryLower.includes(exchangeName.toLowerCase())) secondaryParts.push(exchangeName);
  if (marketLabel !== '' && !primaryLower.includes(marketLabel.toLowerCase())) secondaryParts.push(marketLabel);

  return {
    id,
    primary,
    secondary: secondaryParts.join(' · '),
    exchangeKey,
    exchangeLabel,
    marketKey,
    marketLabel,
    modeKey,
    modeLabel,
    search: [id, primary, secondaryParts.join(' '), exchangeLabel, marketLabel, modeLabel].join(' ').toLowerCase(),
  };
}

/**
 * 从行里收出一个维度的过滤值。
 * @param rows - 所有行。
 * @param keyOf - 取稳定 key。
 * @param labelOf - 取展示名。
 * @returns 按展示名排序的过滤值。
 */
function optionsOf(
  rows: readonly SourceRow[],
  keyOf: (row: SourceRow) => string,
  labelOf: (row: SourceRow) => string,
): readonly FilterOption[] {
  const map = new Map<string, { label: string; count: number }>();
  for (const row of rows) {
    const key = keyOf(row);
    const label = labelOf(row);
    const current = map.get(key);
    if (current === undefined) map.set(key, { label, count: 1 });
    else map.set(key, { label: current.label, count: current.count + 1 });
  }
  return [...map.entries()]
    .map(([key, value]) => ({ key, label: value.label, count: value.count }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

/** 过滤集合里已经不存在于选项中的 key 剔除;没有变化时返回原数组。 */
function activeOf(selected: readonly string[], options: readonly FilterOption[]): readonly string[] {
  if (selected.length === 0) return selected;
  const available = new Set(options.map((option) => option.key));
  const next = selected.filter((key) => available.has(key));
  return next.length === selected.length ? selected : next;
}

/** 在列表里切换一项。 */
function toggle(list: readonly string[], id: string): readonly string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

/** 分割按钮:左边显示当前值,右边箭头开菜单。 */
function SplitButton({ label, count, open, onClick, testId, arrowLabel, kind = 'filter' }: {
  readonly label: string;
  readonly count?: number | undefined;
  readonly open: boolean;
  readonly onClick: () => void;
  readonly testId: string;
  readonly arrowLabel: string;
  readonly kind?: 'group' | 'filter';
}): ReactElement {
  return (
    <span className={`dsh-invest-wizard-split ${kind === 'group' ? 'is-group' : 'is-filter'}`} data-testid={testId}>
      <button type="button" className="dsh-invest-wizard-split-main" aria-haspopup="menu" aria-expanded={open} onClick={onClick}>
        <span>{label}</span>
        {count === undefined || count === 0 ? null : <span className="dsh-invest-wizard-split-count">{count}</span>}
      </button>
      <button type="button" className="dsh-invest-wizard-split-arrow" aria-label={arrowLabel} aria-haspopup="menu" aria-expanded={open} onClick={onClick}>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * 一个维度的多选过滤下拉。
 * @param props - 维度、选项与当前选择。
 * @returns 分割按钮 + 菜单。
 */
function FilterMenu({ t, id, label, options, selected, onToggle, onClear }: {
  readonly t: Translate;
  readonly id: string;
  readonly label: string;
  readonly options: readonly FilterOption[];
  readonly selected: readonly string[];
  readonly onToggle: (key: string) => void;
  readonly onClear: () => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const items: readonly MenuEntry[] = options.map((option) => ({
    id: option.key,
    label: `${option.label} (${option.count})`,
  }));
  const footer: readonly MenuEntry[] | undefined = selected.length === 0
    ? undefined
    : [{ id: '__clear', label: t('trading.wizard.sources.filter.clear') }];
  return (
    <Menu
      open={open}
      portal
      selectedIds={selected}
      items={items}
      footer={footer}
      onSelect={(key) => {
        if (key === '__clear') {
          onClear();
          setOpen(false);
          return;
        }
        onToggle(key);
      }}
      onClose={() => { setOpen(false); }}
      anchor={(
        <SplitButton
          label={label}
          count={selected.length}
          open={open}
          testId={`wizard-source-filter-${id}`}
          arrowLabel={label}
          onClick={() => { setOpen((current) => !current); }}
        />
      )}
    />
  );
}

/**
 * 数据源多选。
 * @param props - 见 {@link SourcePickerProps}。
 * @returns 搜索、分组、过滤与分组后的复选框列表。
 */
export function SourcePicker({ t, sources, sourceLabels, sourceMeta, selected, onChange }: SourcePickerProps): ReactElement {
  const [query, setQuery] = useState('');
  const [groupBy, setGroupBy] = useState<GroupBy>('exchange');
  const [groupOpen, setGroupOpen] = useState(false);
  /** 用户手动展开过的大组。默认不展开,避免一屏 155 条公开行情。 */
  const [expandedGroups, setExpandedGroups] = useState<readonly string[]>([]);
  const [exchangeFilter, setExchangeFilter] = useState<readonly string[]>([]);
  const [marketFilter, setMarketFilter] = useState<readonly string[]>([]);
  const [modeFilter, setModeFilter] = useState<readonly string[]>([]);

  const rows = useMemo(
    () => sources
      .map((id) => rowOf(t, id, sourceLabels, sourceMeta))
      .sort((left, right) => left.primary.localeCompare(right.primary)),
    [sources, sourceLabels, sourceMeta, t],
  );
  const exchangeOptions = useMemo(() => optionsOf(rows, (row) => row.exchangeKey, (row) => row.exchangeLabel), [rows]);
  const marketOptions = useMemo(() => optionsOf(rows, (row) => row.marketKey, (row) => row.marketLabel === '' ? t('trading.wizard.sources.other') : row.marketLabel), [rows, t]);
  const modeOptions = useMemo(() => optionsOf(rows, (row) => row.modeKey, (row) => row.modeLabel === '' ? t('trading.wizard.sources.other') : row.modeLabel), [rows, t]);

  const activeExchange = activeOf(exchangeFilter, exchangeOptions);
  const activeMarket = activeOf(marketFilter, marketOptions);
  const activeMode = activeOf(modeFilter, modeOptions);
  const needle = query.trim().toLowerCase();
  const filtering = needle !== '' || activeExchange.length > 0 || activeMarket.length > 0 || activeMode.length > 0;

  const visible = rows.filter((row) => (needle === '' || row.search.includes(needle))
    && (activeExchange.length === 0 || activeExchange.includes(row.exchangeKey))
    && (activeMarket.length === 0 || activeMarket.includes(row.marketKey))
    && (activeMode.length === 0 || activeMode.includes(row.modeKey)));

  const selectedRows = rows.filter((row) => selected.includes(row.id));
  const modes = new Set(selectedRows.map((row) => row.modeKey));
  const mixedModes = modes.has('live') && (modes.has('testnet') || modes.has('paper'));

  const groups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; rows: SourceRow[] }>();
    for (const row of visible) {
      const key = groupBy === 'exchange' ? row.exchangeKey : groupBy === 'market' ? row.marketKey : row.modeKey;
      const label = groupBy === 'exchange'
        ? row.exchangeLabel
        : groupBy === 'market'
          ? (row.marketLabel === '' ? t('trading.wizard.sources.other') : row.marketLabel)
          : (row.modeLabel === '' ? t('trading.wizard.sources.other') : row.modeLabel);
      const group = map.get(key);
      if (group === undefined) map.set(key, { key, label, rows: [row] });
      else group.rows.push(row);
    }
    const publicLast = (key: string): number => (key === PUBLIC_KEY ? 2 : key === OTHER_KEY ? 1 : 0);
    return [...map.values()].sort((left, right) => publicLast(left.key) - publicLast(right.key) || left.label.localeCompare(right.label));
  }, [visible, groupBy, t]);

  const groupItems: readonly MenuEntry[] = GROUP_ORDER.map((key) => ({
    id: key,
    label: t(`trading.wizard.sources.group.${key}`),
  }));

  const clearFilters = (): void => {
    setQuery('');
    setExchangeFilter([]);
    setMarketFilter([]);
    setModeFilter([]);
  };
  const hasFilters = filtering;

  if (sources.length === 0) {
    return (
      <>
        <p className="dsh-invest-wizard-empty" data-testid="wizard-no-sources">{t('trading.wizard.noSources')}</p>
        <p className="dsh-invest-wizard-lead dsh-invest-wizard-source-summary" data-testid="wizard-bindings-summary">{t('trading.wizard.bindings.summaryEmpty')}</p>
      </>
    );
  }

  const renderRow = (row: SourceRow, showMode: boolean): ReactElement => (
    <label key={row.id} className="dsh-invest-wizard-source-row" data-testid={`wizard-source-row-${row.id}`} title={row.id}>
      <input
        type="checkbox"
        data-testid={`wizard-source-${row.id}`}
        checked={selected.includes(row.id)}
        onChange={() => { onChange(toggle(selected, row.id)); }}
      />
      <span className="dsh-invest-wizard-source-copy">
        <strong>{row.primary}</strong>
        {row.secondary === '' ? null : <small>{row.secondary}</small>}
      </span>
      {!showMode || row.modeLabel === '' ? null : (
        <span className="dsh-invest-wizard-source-badge" data-mode={row.modeKey}>{row.modeLabel}</span>
      )}
    </label>
  );

  return (
    <>
      <div className="dsh-invest-wizard-source-toolbar">
        <label className="dsh-invest-wizard-search">
          <Search size={12} aria-hidden="true" />
          <input
            type="search"
            data-testid="wizard-source-search"
            autoComplete="off"
            aria-label={t('trading.wizard.sources.search')}
            placeholder={t('trading.wizard.sources.search')}
            value={query}
            onChange={(event) => { setQuery(event.target.value); }}
          />
        </label>
        <Menu
          open={groupOpen}
          portal
          selectedId={groupBy}
          items={groupItems}
          onSelect={(id) => {
            setGroupBy(id as GroupBy);
            setGroupOpen(false);
          }}
          onClose={() => { setGroupOpen(false); }}
          anchor={(
            <SplitButton
              label={t('trading.wizard.sources.groupBy', { group: t(`trading.wizard.sources.group.${groupBy}`) })}
              open={groupOpen}
              testId="wizard-source-group"
              arrowLabel={t('trading.wizard.sources.group.by')}
              kind="group"
              onClick={() => { setGroupOpen((current) => !current); }}
            />
          )}
        />
        {exchangeOptions.length > 1 ? (
          <FilterMenu
            t={t}
            id="exchange"
            label={t('trading.wizard.sources.filter.exchange')}
            options={exchangeOptions}
            selected={activeExchange}
            onToggle={(key) => { setExchangeFilter((current) => toggle(current, key)); }}
            onClear={() => { setExchangeFilter([]); }}
          />
        ) : null}
        {marketOptions.length > 1 ? (
          <FilterMenu
            t={t}
            id="market"
            label={t('trading.wizard.sources.filter.market')}
            options={marketOptions}
            selected={activeMarket}
            onToggle={(key) => { setMarketFilter((current) => toggle(current, key)); }}
            onClear={() => { setMarketFilter([]); }}
          />
        ) : null}
        {modeOptions.length > 1 ? (
          <FilterMenu
            t={t}
            id="mode"
            label={t('trading.wizard.sources.filter.mode')}
            options={modeOptions}
            selected={activeMode}
            onToggle={(key) => { setModeFilter((current) => toggle(current, key)); }}
            onClear={() => { setModeFilter([]); }}
          />
        ) : null}
        {hasFilters ? (
          <button type="button" className="dsh-invest-wizard-source-clear" data-testid="wizard-source-clear-filters" onClick={clearFilters}>
            {t('trading.wizard.sources.filter.clearAll')}
          </button>
        ) : null}
      </div>

      {selectedRows.length === 0 ? null : (
        <div className="dsh-invest-wizard-chips" data-testid="wizard-source-chips">
          {selectedRows.map((row) => (
            <button
              key={row.id}
              type="button"
              className="dsh-invest-wizard-chip"
              data-testid={`wizard-source-chip-${row.id}`}
              aria-label={t('trading.wizard.sources.remove', { source: row.primary })}
              onClick={() => { onChange(toggle(selected, row.id)); }}
            >
              <span>{row.primary}</span>
              <X size={10} aria-hidden="true" />
            </button>
          ))}
          {selectedRows.length > 1 ? (
            <button type="button" className="dsh-invest-wizard-chip is-clear" data-testid="wizard-source-clear" onClick={() => { onChange([]); }}>
              {t('trading.wizard.sources.clearSelection')}
            </button>
          ) : null}
        </div>
      )}

      <p className="dsh-invest-wizard-lead" data-testid="wizard-bindings-summary">
        {selectedRows.length === 0
          ? t('trading.wizard.bindings.summaryEmpty')
          : t('trading.wizard.bindings.sourcesSummary', { sources: selectedRows.map((row) => row.primary).join(', ') })}
      </p>
      {mixedModes ? (
        <p className="dsh-invest-wizard-lead" data-testid="wizard-sources-mixed-modes">{t('trading.wizard.sources.mixedModes')}</p>
      ) : null}
      <div className="dsh-invest-wizard-source-groups">
        {groups.length === 0 ? (
          <p className="dsh-invest-wizard-empty" data-testid="wizard-source-no-match">{t('trading.wizard.sources.noMatch')}</p>
        ) : groups.map((group) => {
          const allSelected = group.rows.every((row) => selected.includes(row.id));
          const safeKey = testKeyOf(group.key);
          // 搜索/过滤时强制展开:用户已经在找东西了,再让他多点一次没有意义。
          const isCollapsed = !filtering && group.rows.length > LARGE_GROUP && !expandedGroups.includes(group.key);
          // 组标签已经说明模式时不再逐行重复徽标;公开行情组里的「公开」也是噪音。
          const showMode = groupBy !== 'mode' && !(groupBy === 'exchange' && group.key === PUBLIC_KEY);
          return (
            <div key={group.key} className="dsh-invest-wizard-source-group" data-testid={`wizard-source-group-${safeKey}`}>
              <div className="dsh-invest-wizard-source-group-head">
                <button
                  type="button"
                  className="dsh-invest-wizard-source-group-title"
                  data-testid={`wizard-source-group-title-${safeKey}`}
                  aria-expanded={!isCollapsed}
                  onClick={() => {
                    setExpandedGroups((current) => current.includes(group.key)
                      ? current.filter((key) => key !== group.key)
                      : [...current, group.key]);
                  }}
                >
                  {isCollapsed ? <ChevronRight size={11} aria-hidden="true" /> : <ChevronDown size={11} aria-hidden="true" />}
                  <span className="dsh-invest-wizard-source-group-name">{group.label}</span>
                  <span className="dsh-invest-wizard-source-group-count">{group.rows.length}</span>
                </button>
                {group.rows.length > 1 && group.rows.length <= 20 && !isCollapsed ? (
                  <button
                    type="button"
                    className="dsh-invest-wizard-source-group-toggle"
                    data-testid={`wizard-source-group-toggle-${safeKey}`}
                    onClick={() => {
                      const ids = group.rows.map((row) => row.id);
                      onChange(allSelected ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
                    }}
                  >
                    {t(allSelected ? 'trading.wizard.sources.group.clear' : 'trading.wizard.sources.group.selectAll')}
                  </button>
                ) : null}
              </div>
              {isCollapsed ? null : (
                <div className="dsh-invest-wizard-source-list">{group.rows.map((row) => renderRow(row, showMode))}</div>
              )}
            </div>
          );
        })}
      </div>

    </>
  );
}
