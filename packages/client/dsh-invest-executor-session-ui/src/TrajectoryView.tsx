// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import { useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  buildTrajectoryModel,
  buildTrajectoryTimeline,
  filterTrajectoryModel,
  formatClockTime,
  formatDelta,
  formatSpan,
  prettyData,
  reasonLabel,
  searchTokens,
  TRAJECTORY_FILTERS,
  trajectoryCategoryLabel,
  trajectoryFilterLabel,
  type TrajectoryFilterDef,
  type TrajectoryFilterId,
  type TrajectoryGroupModel,
  type TrajectoryRowModel,
} from './trajectory-model.ts';
import { createTrajectoryCopy, eventTitle, fill, type TrajectoryCopy } from './trajectory-copy.ts';
import { fallbackTranslate, type Translate } from './i18n.ts';

export interface TrajectoryViewProps {
  readonly view: ExecutorSessionView;
  /** 调用方的语言面；缺席时退回本包默认语言。 */
  readonly t?: Translate;
}

type FocusTarget =
  | { readonly kind: 'row'; readonly seq: number }
  | { readonly kind: 'group'; readonly id: string };

function Highlight({ text, tokens }: { readonly text: string; readonly tokens: readonly string[] }): ReactElement {
  if (text === '' || tokens.length === 0) return <>{text}</>;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  for (const token of tokens) {
    if (token === '') continue;
    const index = lower.indexOf(token, cursor);
    if (index < 0) continue;
    if (index > cursor) parts.push(text.slice(cursor, index));
    parts.push(<mark key={`mark-${String(key)}`}>{text.slice(index, index + token.length)}</mark>);
    key += 1;
    cursor = index + token.length;
  }
  if (parts.length === 0) return <>{text}</>;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function countFor(def: TrajectoryFilterDef, model: ReturnType<typeof buildTrajectoryModel>): number {
  if (def.categories === null) return model.rows;
  return def.categories.reduce((sum, category) => sum + model.categories[category], 0);
}

function groupSpan(group: TrajectoryGroupModel, copy: TrajectoryCopy): readonly string[] {
  const parts: string[] = [
    `${formatClockTime(group.startTime)} → ${formatClockTime(group.endTime)}`,
  ];
  if (group.endTime > group.startTime) parts.push(fill(copy.span, { span: formatSpan(group.endTime - group.startTime) }));
  if (group.rows.length === 0) parts.push(copy.reason['heartbeat']!);
  else parts.push(fill(group.rows.length === 1 ? copy.groupCountOne : copy.groupCount, { count: group.rows.length }));
  if (group.trigger !== undefined) parts.push(group.trigger);
  const reason = reasonLabel(copy, group.reason);
  if (reason !== '' && !(group.rows.length === 0 && reason === copy.reason['heartbeat'])) parts.push(reason);
  if (group.errorCount > 0) parts.push(fill(group.errorCount === 1 ? copy.errorCountOne : copy.errorCount, { count: group.errorCount }));
  return parts;
}

function StatusChip({ status }: { readonly status: NonNullable<TrajectoryRowModel['status']> }): ReactElement {
  return <span className="dsh-invest-executor-session-trajectory-status" data-trajectory-status data-tone={status.tone}>{status.label}</span>;
}

export function TrajectoryView({ view, t }: TrajectoryViewProps): ReactElement {
  const translate = t ?? fallbackTranslate;
  const copy = createTrajectoryCopy(translate);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<TrajectoryFilterId>('all');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [expandedRows, setExpandedRows] = useState<ReadonlySet<string>>(new Set());
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const rowRefs = useRef(new Map<number, HTMLLIElement>());
  const groupRefs = useRef(new Map<string, HTMLElement>());
  const detailPrefix = useId().replace(/[^a-zA-Z0-9_-]/gu, '');
  const searchId = `${detailPrefix}-search`;

  const model = useMemo(() => buildTrajectoryModel(view, translate), [view, translate]);
  const filtered = useMemo(
    () => filterTrajectoryModel(model, { query, category, onlyIssues }),
    [model, query, category, onlyIssues],
  );
  const timeline = useMemo(() => buildTrajectoryTimeline(filtered.groups), [filtered]);
  const tokens = useMemo(() => searchTokens(query), [query]);
  const filterActive = tokens.length > 0 || category !== 'all' || onlyIssues;
  const groupOfRow = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of filtered.groups) for (const row of group.rows) map.set(row.id, group.id);
    return map;
  }, [filtered]);

  const isCollapsed = (group: TrajectoryGroupModel): boolean => collapsedGroups.get(group.id) ?? group.rows.length === 0;
  const allCollapsed = filtered.groups.length > 0 && filtered.groups.every((group) => isCollapsed(group));
  const lastSeq = filtered.groups.flatMap((group) => group.rows).at(-1)?.seq;

  useEffect(() => {
    const node = scrollRef.current;
    if (node === null) return;
    if (filterActive) {
      node.scrollTop = 0;
      stickToBottom.current = false;
      return;
    }
    if (stickToBottom.current) node.scrollTop = node.scrollHeight;
  }, [lastSeq, filterActive, filtered.rows]);

  useEffect(() => {
    if (focusTarget === null) return;
    const node = focusTarget.kind === 'row'
      ? rowRefs.current.get(focusTarget.seq)
      : groupRefs.current.get(focusTarget.id);
    if (node !== undefined && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    setFocusTarget(null);
  }, [focusTarget, filtered]);

  const setGroupOpen = (groupId: string, open: boolean): void => {
    setCollapsedGroups((current) => {
      const next = new Map(current);
      next.set(groupId, !open);
      return next;
    });
  };

  const toggleRow = (row: TrajectoryRowModel, groupId: string): void => {
    setSelectedSeq(row.seq);
    setGroupOpen(groupId, true);
    setExpandedRows((current) => {
      const next = new Set(current);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
  };

  const selectTimelineRow = (row: TrajectoryRowModel): void => {
    const groupId = groupOfRow.get(row.id);
    setSelectedSeq(row.seq);
    if (groupId !== undefined) setGroupOpen(groupId, true);
    setExpandedRows((current) => new Set(current).add(row.id));
    setFocusTarget({ kind: 'row', seq: row.seq });
  };

  const selectTimelineGroup = (groupId: string): void => {
    setGroupOpen(groupId, true);
    setFocusTarget({ kind: 'group', id: groupId });
  };

  const toggleAll = (): void => {
    const open = allCollapsed;
    setCollapsedGroups((current) => {
      const next = new Map(current);
      for (const group of filtered.groups) next.set(group.id, !open);
      return next;
    });
  };

  const clearFilters = (): void => {
    setQuery('');
    setCategory('all');
    setOnlyIssues(false);
    stickToBottom.current = true;
  };

  const detailId = (row: TrajectoryRowModel): string => `${detailPrefix}-detail-${String(row.seq)}`;
  const hasRows = filtered.groups.length > 0;
  const startTime = filtered.startTime;
  const endTime = filtered.endTime;

  return (
    <section
      className="dsh-invest-executor-session-pane dsh-invest-executor-session-trajectory"
      data-trajectory
      aria-label={copy.title}
    >
      <header className="dsh-invest-executor-session-trajectory-head">
        <div className="dsh-invest-executor-session-trajectory-head-main">
          <h2>{copy.title}</h2>
          <span data-trajectory-seq>{fill(copy.readSeq, { seq: view.asOfSeq })}</span>
        </div>
        <div className="dsh-invest-executor-session-trajectory-head-facts" aria-live="polite">
          <span data-trajectory-count>
            {filterActive
              ? fill(copy.matchCount, { count: filtered.rows, total: model.rows })
              : fill(model.rows === 1 ? copy.eventCountOne : copy.eventCount, { count: model.rows })}
          </span>
          <span data-trajectory-error-count data-tone={filtered.errors > 0 ? 'bad' : 'ok'}>
            {fill(filtered.errors === 1 ? copy.errorCountOne : copy.errorCount, { count: filtered.errors })}
          </span>
          {filtered.warnings > 0 ? <span data-trajectory-warn-count>{fill(filtered.warnings === 1 ? copy.warnCountOne : copy.warnCount, { count: filtered.warnings })}</span> : null}
          <span data-trajectory-span>
            {fill(copy.span, { span: filtered.rows < 2 ? copy.dash : formatSpan(filtered.spanMs) })}
          </span>
          {hasRows ? (
            <button
              className="dsh-invest-executor-session-trajectory-collapse"
              type="button"
              data-trajectory-collapse-all
              aria-pressed={allCollapsed}
              onClick={toggleAll}
            >
              {allCollapsed ? copy.expandAll : copy.collapseAll}
            </button>
          ) : null}
        </div>
      </header>

      {model.fromActivity ? null : (
        <p className="dsh-invest-executor-session-trajectory-fallback" data-trajectory-fallback>
          {copy.fallback}
        </p>
      )}

      <div className="dsh-invest-executor-session-trajectory-tools">
        <div className="dsh-invest-executor-session-trajectory-search">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3 3" />
          </svg>
          <input
            id={searchId}
            type="search"
            data-trajectory-search
            aria-label={copy.search}
            placeholder={copy.searchPlaceholder}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          {query === '' ? null : (
            <button
              className="dsh-invest-executor-session-trajectory-search-clear"
              type="button"
              data-trajectory-search-clear
              aria-label={copy.clearSearch}
              onClick={() => setQuery('')}
            >
              ×
            </button>
          )}
        </div>
        <div className="dsh-invest-executor-session-trajectory-filters" role="group" aria-label={copy.eventTypes}>
          {TRAJECTORY_FILTERS.map((def) => (
            <button
              key={def.id}
              className="dsh-invest-executor-session-trajectory-filter"
              type="button"
              data-trajectory-filter={def.id}
              aria-pressed={category === def.id}
              onClick={() => setCategory(def.id)}
            >
              {trajectoryFilterLabel(copy, def.id)}
              <span>{countFor(def, model)}</span>
            </button>
          ))}
          <button
            className="dsh-invest-executor-session-trajectory-filter dsh-invest-executor-session-trajectory-filter-issue"
            type="button"
            data-trajectory-only-issues
            aria-pressed={onlyIssues}
            onClick={() => setOnlyIssues((current) => !current)}
          >
            {copy.issues}
            <span>{model.errors}</span>
          </button>
        </div>
        {filterActive ? (
          <button
            className="dsh-invest-executor-session-trajectory-clear"
            type="button"
            data-trajectory-clear
            onClick={clearFilters}
          >
            {copy.clearFilters}
          </button>
        ) : null}
      </div>

      {timeline.length > 0 ? (
        <div className="dsh-invest-executor-session-trajectory-timeline" data-trajectory-timeline>
          <div className="dsh-invest-executor-session-trajectory-timeline-head">
            <span>{copy.overview}</span>
            <span data-trajectory-timeline-start>{startTime === null ? '—' : formatClockTime(startTime)}</span>
            <span aria-hidden="true">→</span>
            <span data-trajectory-timeline-end>{endTime === null ? '—' : formatClockTime(endTime)}</span>
          </div>
          <div className="dsh-invest-executor-session-trajectory-track" role="group" aria-label={copy.timelineLabel}>
            {timeline.map((item, index) => item.kind === 'row' ? (
              <button
                key={`${item.row.id}:${String(index)}`}
                className="dsh-invest-executor-session-trajectory-segment"
                type="button"
                data-trajectory-segment
                data-category={item.row.category}
                data-tone={item.row.tone}
                data-selected={selectedSeq === item.row.seq || undefined}
                aria-pressed={selectedSeq === item.row.seq}
                title={`#${String(item.row.seq)} ${formatClockTime(item.row.time)} ${item.row.title}${item.row.summary === '' ? '' : ` · ${item.row.summary}`}`}
                aria-label={`#${String(item.row.seq)} ${item.row.title}`}
                style={{ flexGrow: item.weight }}
                onClick={() => selectTimelineRow(item.row)}
              />
            ) : (
              <button
                key={`${item.groupId}:${String(index)}`}
                className="dsh-invest-executor-session-trajectory-segment"
                type="button"
                data-trajectory-segment
                data-trajectory-segment-group
                data-category={item.category}
                data-tone={item.tone}
                title={`${item.title} · ${item.count === 0 ? copy.reason['heartbeat']! : fill(copy.groupCount, { count: item.count })}`}
                aria-label={item.title}
                style={{ flexGrow: item.weight }}
                onClick={() => selectTimelineGroup(item.groupId)}
              />
            ))}
          </div>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        className="dsh-invest-executor-session-trajectory-scroll"
        data-trajectory-scroll
        onScroll={() => {
          const node = scrollRef.current;
          if (node === null) return;
          stickToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
        }}
      >
        {!hasRows ? (
          <div className="dsh-invest-executor-session-trajectory-empty" data-trajectory-empty>
            <b>{model.rows === 0 ? copy.emptyTitle : copy.emptyFilterTitle}</b>
            <span>{model.rows === 0 ? copy.emptyBody : copy.emptyFilterBody}</span>
            {filterActive ? (
              <button className="dsh-invest-executor-session-trajectory-empty-action" type="button" onClick={clearFilters}>
                {copy.clearAction}
              </button>
            ) : null}
          </div>
        ) : filtered.groups.map((group) => {
          const collapsed = isCollapsed(group);
          const span = groupSpan(group, copy);
          return (
            <section
              key={group.id}
              className="dsh-invest-executor-session-trajectory-group"
              data-trajectory-group
              data-trajectory-turn={group.kind === 'turn' ? group.turn ?? undefined : undefined}
              data-kind={group.kind}
            >
              <header
                className="dsh-invest-executor-session-trajectory-group-head"
                data-trajectory-group-head
                ref={(node) => {
                  if (node === null) groupRefs.current.delete(group.id);
                  else groupRefs.current.set(group.id, node);
                }}
              >
                <button
                  className="dsh-invest-executor-session-trajectory-group-toggle"
                  type="button"
                  aria-expanded={!collapsed}
                  onClick={() => setGroupOpen(group.id, collapsed)}
                >
                  <span className="dsh-invest-executor-session-trajectory-chevron" aria-hidden="true">›</span>
                  <b>{group.title}</b>
                  <span className="dsh-invest-executor-session-trajectory-group-meta">
                    {span.map((part) => <span key={part}>{part}</span>)}
                  </span>
                </button>
              </header>
              {collapsed ? null : group.rows.length === 0 ? (
                <p className="dsh-invest-executor-session-trajectory-group-empty" data-trajectory-group-empty>
                  {copy.groupEmpty}
                </p>
              ) : (
                <ol className="dsh-invest-executor-session-trajectory-list">
                  {group.rows.map((row, index) => {
                    const before = index === 0 ? group.startTime : group.rows[index - 1]!.time;
                    const delta = row.time - before;
                    const expanded = expandedRows.has(row.id);
                    const selected = selectedSeq === row.seq;
                    const facts = row.facts;
                    return (
                      <li
                        key={row.id}
                        ref={(node) => {
                          if (node === null) rowRefs.current.delete(row.seq);
                          else rowRefs.current.set(row.seq, node);
                        }}
                        className="dsh-invest-executor-session-trajectory-row"
                        data-trajectory-row
                        data-category={row.category}
                        data-tone={row.tone}
                        data-selected={selected || undefined}
                        data-expanded={expanded || undefined}
                      >
                        <button
                          className="dsh-invest-executor-session-trajectory-row-toggle"
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={detailId(row)}
                          onClick={() => toggleRow(row, group.id)}
                        >
                          <span className="dsh-invest-executor-session-trajectory-row-head">
                            <span className="dsh-invest-executor-session-trajectory-seq" data-trajectory-seq>#{row.seq}</span>
                            <time className="dsh-invest-executor-session-trajectory-time" data-trajectory-time>
                              {formatClockTime(row.time)}
                            </time>
                            <span className="dsh-invest-executor-session-trajectory-delta" data-trajectory-delta>
                              {delta > 0 ? formatDelta(delta) : copy.dash}
                            </span>
                            <span className="dsh-invest-executor-session-trajectory-tag" data-trajectory-tag data-category={row.category}>
                              {trajectoryCategoryLabel(copy, row.category)}
                            </span>
                            <span className="dsh-invest-executor-session-trajectory-title" data-trajectory-type>
                              <Highlight text={row.title} tokens={tokens} />
                            </span>
                            {row.status === undefined ? null : <StatusChip status={row.status} />}
                            <span className="dsh-invest-executor-session-trajectory-row-chevron" aria-hidden="true">›</span>
                          </span>
                          <span className="dsh-invest-executor-session-trajectory-row-body">
                            <span className="dsh-invest-executor-session-trajectory-detail" data-trajectory-detail>
                              <Highlight text={row.summary === '' ? copy.dash : row.summary} tokens={tokens} />
                            </span>
                            {eventTitle(copy, row.type) === row.title ? null : (
                              <span className="dsh-invest-executor-session-trajectory-raw-type" data-trajectory-event-type title={row.type}>
                                {eventTitle(copy, row.type)}
                              </span>
                            )}
                          </span>
                        </button>
                        {expanded ? (
                          <div className="dsh-invest-executor-session-trajectory-detail-panel" id={detailId(row)} data-trajectory-detail-panel>
                            {facts.length === 0 && row.body === undefined ? (
                              <p className="dsh-invest-executor-session-trajectory-no-facts">{copy.noFacts}</p>
                            ) : (
                              <dl className="dsh-invest-executor-session-trajectory-facts">
                                {facts.map((fact, factIndex) => (
                                  <div key={`${row.id}:${String(factIndex)}`} data-trajectory-fact>
                                    <dt>{fact.label}</dt>
                                    <dd>{fact.value}</dd>
                                  </div>
                                ))}
                              </dl>
                            )}
                            {row.body === undefined ? null : <p className="dsh-invest-executor-session-trajectory-body">{row.body}</p>}
                            {row.data === undefined || row.data === null ? null : (
                              <details className="dsh-invest-executor-session-trajectory-raw">
                                <summary>{copy.rawJson}</summary>
                                <pre data-trajectory-raw>{prettyData(row.data)}</pre>
                              </details>
                            )}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
