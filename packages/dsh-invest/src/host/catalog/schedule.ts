// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把 catalog 的自动刷新投影成一条「应用内置」定时任务声明。
 *
 * 注册到 core 的 `ctx.investSchedule.declare`，由它只读展示；刷新仍由
 * {@link CatalogCoordinator} 自己的 timer 驱动。
 *
 * @module dsh-invest/host/catalog/schedule
 */

import type { CatalogCadence, CatalogSlotDecl, CatalogSlotState } from '../../shared/invest/catalog.ts';
import type { LocalizedText } from '../../shared/locale.ts';
import { instantOf } from '../schedule/instant.ts';
import type {
  ScheduleChild,
  ScheduleProjection,
  ScheduleRunView,
  ScheduleStatus,
} from '../schedule/types.ts';
import type { CatalogService } from './service.ts';

const TITLE: LocalizedText = { zh: '目录自动更新', en: 'Catalog refresh' };
const CADENCE: LocalizedText = {
  zh: '按市场节奏：收盘后 / 1 天',
  en: 'Per market: after close / 1d',
};

/** 节奏的展示文本。 */
function cadenceText(cadence: CatalogCadence): LocalizedText {
  if (cadence.kind === 'static') return { zh: '静态，不自动刷新', en: 'Static, no auto refresh' };
  if (cadence.kind === 'demand') return { zh: '按需刷新', en: 'On demand' };
  if (cadence.kind === 'daily') {
    const period = cadence.period ?? 'day';
    if (period === 'week') {
      return { zh: '每周最后一个交易日收盘后', en: 'After the last close of the week' };
    }
    if (period === 'month') {
      return { zh: '每月最后一个交易日收盘后', en: 'After the last close of the month' };
    }
    return {
      zh: `${cadence.close} 后 ${String(Math.round(cadence.delayMs / 60_000))} 分钟（${cadence.timezone}）`,
      en: `${String(Math.round(cadence.delayMs / 60_000))} min after ${cadence.close} (${cadence.timezone})`,
    };
  }
  const hours = cadence.softTtlMs / 3_600_000;
  return hours >= 24
    ? { zh: `每 ${String(Math.round(hours / 24))} 天`, en: `Every ${String(Math.round(hours / 24))} day(s)` }
    : { zh: `每 ${String(Math.round(hours))} 小时`, en: `Every ${String(Math.round(hours))} hour(s)` };
}

/** 一个 slot 的运行摘要。 */
function runOf(slot: CatalogSlotState | undefined): ScheduleRunView | undefined {
  if (slot === undefined) return undefined;
  const at = instantOf(slot.indexedAt);
  if (at === undefined) return undefined;
  const error = slot.lastError?.message;
  return {
    at,
    ok: slot.state !== 'failed',
    ...(error === undefined ? {} : { error }),
  };
}

/** 暂停自动刷新时给用户的下一步。 */
function blockedText(code: string | undefined): LocalizedText {
  if (code === 'unconfigured') {
    return { zh: '缺少凭据，已暂停自动刷新', en: 'Missing credential; auto refresh paused' };
  }
  if (code === 'unauthorized') {
    return { zh: '凭据无效，已暂停自动刷新', en: 'Credential rejected; auto refresh paused' };
  }
  if (code === 'forbidden') {
    return { zh: '凭据无权限，已暂停自动刷新', en: 'Credential lacks permission; auto refresh paused' };
  }
  if (code === 'bad-args') {
    return { zh: '接口参数不匹配，已暂停自动刷新', en: 'Source rejected the request parameters; auto refresh paused' };
  }
  return { zh: '源不支持该目录，已暂停自动刷新', en: 'Source does not cover this catalog; auto refresh paused' };
}

/** 一个 slot 的声明子项。 */
function childOf(declaration: CatalogSlotDecl, slot: CatalogSlotState | undefined): ScheduleChild {
  const nextAt = instantOf(slot?.nextRefreshAt);
  const lastRun = runOf(slot);
  const detail: LocalizedText = slot === undefined
    ? { zh: '等待首次刷新', en: 'Waiting for first refresh' }
    : slot.blocked === true
      ? blockedText(slot.lastError?.code)
      : slot.generation <= 0
      ? slot.state === 'failed'
        ? { zh: '首次刷新失败', en: 'First refresh failed' }
        : { zh: '等待首次刷新', en: 'Waiting for first refresh' }
      : slot.failures !== undefined && slot.failures > 0
        ? {
          zh: `${String(slot.rows)} 行 · 失败 ${String(slot.failures)} 次`,
          en: `${String(slot.rows)} rows · ${String(slot.failures)} failure(s)`,
        }
        : { zh: `${String(slot.rows)} 行`, en: `${String(slot.rows)} rows` };
  return {
    id: declaration.id,
    title: declaration.title,
    cadence: cadenceText(declaration.cadence),
    status: slot?.blocked === true ? 'paused' : slot?.state === 'failed' ? 'error' : 'active',
    ...(nextAt === undefined ? {} : { nextAt }),
    ...(lastRun === undefined ? {} : { lastRun }),
    detail,
  };
}

/**
 * 造一条 catalog 的声明。
 *
 * 子项来自**已注册的 slot 声明**（provider 注册后立刻可见），持久状态只用来补
 * 下次时点、上次结果与行数 —— 不能只读 `catalog.sqlite` 的 slot 表，那张表要等
 * 第一次刷新成功才有行。
 *
 * @param catalog - 目录服务面。
 * @returns 声明；读取时现查 slot 声明与状态。
 */
export function catalogScheduleDeclaration(catalog: CatalogService): ScheduleProjection {
  // 一次列表会问 status / nextAt / lastRun / children；1 秒内复用同一份快照。
  let cachedAt = 0;
  let cachedDecls: readonly CatalogSlotDecl[] = [];
  let cachedStates: ReadonlyMap<string, CatalogSlotState> = new Map();
  const snapshot = (): {
    readonly decls: readonly CatalogSlotDecl[];
    readonly states: ReadonlyMap<string, CatalogSlotState>;
  } => {
    const now = Date.now();
    if (now - cachedAt < 1_000) return { decls: cachedDecls, states: cachedStates };
    cachedDecls = catalog.slotDecls();
    cachedStates = new Map(catalog.slots().map((slot) => [slot.id, slot]));
    cachedAt = now;
    return { decls: cachedDecls, states: cachedStates };
  };

  return {
    id: 'core:catalog:refresh',
    owner: 'dsh-invest',
    origin: 'built-in',
    title: TITLE,
    cadence: CADENCE,
    status: () => {
      if (!catalog.available()) return 'disabled';
      const states = [...snapshot().states.values()];
      if (states.some((slot) => slot.state === 'failed' && slot.blocked !== true)) return 'error';
      return states.some((slot) => slot.state === 'failed') ? 'paused' : 'active';
    },
    nextAt: () => {
      let next: number | undefined;
      for (const slot of snapshot().states.values()) {
        const at = slot.nextRefreshAt;
        if (at === undefined || !Number.isFinite(at)) continue;
        next = next === undefined ? at : Math.min(next, at);
      }
      return instantOf(next);
    },
    lastRun: () => {
      let latest: ScheduleRunView | undefined;
      for (const slot of snapshot().states.values()) {
        const run = runOf(slot);
        if (run === undefined) continue;
        if (latest === undefined || run.at > latest.at) latest = run;
      }
      return latest;
    },
    children: () => {
      const { decls, states } = snapshot();
      return decls.map((declaration) => childOf(declaration, states.get(declaration.id)));
    },
  };
}
