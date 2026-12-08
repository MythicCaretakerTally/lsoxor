/**
 * 目录源的仲裁：把 scene 的 utility/熔断算法套到 CatalogSource 上。
 *
 * 只做纯选择；样本、熔断状态与上一代行数由 Store 提供，避免再写一套评分。
 *
 * @module dsh-invest/host/catalog/arbiter
 */

import type { CatalogField, CatalogSource, CatalogSlotDecl } from '../../shared/invest/catalog.ts';
import type { SceneSample } from '../../shared/invest/scene.ts';
import { select, type CandidateInput } from '../invest/scenes/select.ts';

/** Store 提供给仲裁器的最小账本。 */
export interface CatalogLedger {
  samples(slot: string, source: string): readonly SceneSample[];
  state(slot: string, source: string): {
    readonly breakerUntil?: number;
    readonly demoteUntil?: number;
    readonly probation?: boolean;
  };
  lastRows(slot: string, source: string): number | undefined;
}

/** 一次选择的结果。 */
export interface CatalogChoice {
  readonly source: CatalogSource;
  readonly reason: string;
  readonly degraded: boolean;
  readonly missing: readonly CatalogField[];
}

/** 仲裁器。 */
export interface CatalogArbiter {
  order(
    slot: CatalogSlotDecl,
    sources: readonly CatalogSource[],
    needs: readonly CatalogField[],
    now: number,
  ): Promise<readonly CatalogSource[]>;
  choose(
    slot: CatalogSlotDecl,
    sources: readonly CatalogSource[],
    needs: readonly CatalogField[],
    now: number,
  ): Promise<CatalogChoice | undefined>;
}

/** 构造参数。 */
export interface CatalogArbiterOptions {
  readonly ledger: CatalogLedger;
}

/** `provides` 是否覆盖 `needs`。 */
function covers(source: CatalogSource, needs: readonly CatalogField[]): boolean {
  return needs.every((field) => source.provides.includes(field));
}

/** 一个源的先验质量：覆盖度归一，缺行数时 0.6。 */
function priorOf(rows: number | undefined, maxRows: number): number {
  if (rows === undefined || maxRows <= 0) return 0.6;
  return 0.6 + 0.4 * Math.min(1, rows / maxRows);
}

/**
 * 造一个目录仲裁器。
 * @param options - 账本与时钟。
 * @returns 选择面。
 */
export function createCatalogArbiter(options: CatalogArbiterOptions): CatalogArbiter {
  const ledger = options.ledger;

  const candidatesOf = async (
    slot: CatalogSlotDecl,
    sources: readonly CatalogSource[],
    needs: readonly CatalogField[],
  ): Promise<{ usable: readonly CatalogSource[]; missing: readonly CatalogField[] }> => {
    const missing = new Set<CatalogField>();
    const usable: CatalogSource[] = [];
    for (const source of sources) {
      if (source.supports?.(slot) === false) continue;
      try {
        if (source.available !== undefined && await source.available() === false) continue;
      } catch {
        continue;
      }
      if (!covers(source, needs)) {
        for (const field of needs) if (!source.provides.includes(field)) missing.add(field);
        continue;
      }
      usable.push(source);
    }
    return { usable, missing: [...missing] };
  };

  const ordered = async (
    slot: CatalogSlotDecl,
    sources: readonly CatalogSource[],
    needs: readonly CatalogField[],
    at: number,
  ): Promise<readonly CatalogSource[]> => {
    const { usable } = await candidatesOf(slot, sources, needs);
    if (usable.length === 0) return [];
    const rows = usable.map((source) => ledger.lastRows(slot.id, source.id));
    const maxRows = Math.max(0, ...rows.map((value) => value ?? 0));
    const inputs: CandidateInput[] = usable.map((source, index) => {
      const state = ledger.state(slot.id, source.id);
      return {
        source: source.id,
        order: source.priority,
        prior: priorOf(rows[index], maxRows),
        samples: ledger.samples(slot.id, source.id),
        ...(state.breakerUntil === undefined ? {} : { breakerUntil: state.breakerUntil }),
        ...(state.demoteUntil === undefined ? {} : { demoteUntil: state.demoteUntil }),
        ...(state.probation === undefined ? {} : { probation: state.probation }),
      };
    });
    const decision = select(inputs, { now: at, budgetMs: 120_000 });
    if (decision === undefined) return [];
    const byId = new Map(usable.map((source) => [source.id, source]));
    const chosenSource = byId.get(decision.source);
    const orderedSources = [
      ...(chosenSource === undefined ? [] : [chosenSource]),
      ...decision.candidates.flatMap((view) => {
        if (view.source === decision.source) return [];
        const source = byId.get(view.source);
        return source === undefined ? [] : [source];
      }),
    ];
    /*
     * 被熔断/软降级挡住的源排在最后：正常刷新不会试它们，但回退链与诊断
     * 仍需要知道「还有谁」。
     */
    const chosen = new Set(orderedSources.map((source) => source.id));
    const rest = [...usable]
      .filter((source) => !chosen.has(source.id))
      .sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id));
    return [...orderedSources, ...rest];
  };

  return {
    order: (slot, sources, needs, at) => ordered(slot, sources, needs, at),
    async choose(slot, sources, needs, at) {
      const list = await ordered(slot, sources, needs, at);
      if (list.length > 0) {
        return { source: list[0]!, reason: 'selected', degraded: false, missing: [] };
      }
      const available: CatalogSource[] = [];
      for (const source of sources) {
        if (source.supports?.(slot) === false) continue;
        try {
          if (source.available !== undefined && await source.available() === false) continue;
        } catch {
          continue;
        }
        available.push(source);
      }
      const fallback = available
        .sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id))[0];
      if (fallback === undefined) return undefined;
      const missing = needs.filter((field) => !fallback.provides.includes(field));
      return { source: fallback, reason: 'degraded', degraded: true, missing };
    },
  };
}
