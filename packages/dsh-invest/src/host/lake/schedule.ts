// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 把行情湖的同步循环投影成一条「应用内置」定时任务声明。
 *
 * 调度仍由 {@link LakeRuntime} 的 5 分钟兜底 timer 与即时 kick 驱动；这里只读下一拍与上一拍结果。
 *
 * @module dsh-invest/host/lake/schedule
 */

import type { LocalizedText } from '../../shared/locale.ts';
import { instantOf } from '../schedule/instant.ts';
import type {
  ScheduleChild,
  ScheduleProjection,
  ScheduleRunView,
  ScheduleStatus,
} from '../schedule/types.ts';
import type { LakeRuntime } from './index.ts';

const TITLE: LocalizedText = { zh: '行情湖同步', en: 'Market lake sync' };
const CADENCE: LocalizedText = {
  zh: '新 Intent / 重试立即触发，5 分钟兜底',
  en: 'Kicked by new intents and retries; 5-minute fallback',
};

/** 造一条行情湖同步的声明。 */
export function lakeScheduleDeclaration(lake: () => LakeRuntime | undefined): ScheduleProjection {
  return {
    id: 'core:lake:sync',
    owner: 'dsh-invest',
    origin: 'built-in',
    title: TITLE,
    cadence: CADENCE,
    status: (): ScheduleStatus => {
      const runtime = lake();
      if (runtime === undefined) return 'disabled';
      const status = runtime.schedule();
      if (!status.started) return 'paused';
      return status.readOnly ? 'paused' : 'active';
    },
    nextAt: () => instantOf(lake()?.schedule().nextAt),
    lastRun: (): ScheduleRunView | undefined => {
      const status = lake()?.schedule();
      const run = status?.lastRun;
      if (run === undefined) return undefined;
      return {
        at: new Date(run.at).toISOString(),
        ok: run.ok,
        ...(run.error === undefined ? {} : { error: run.error }),
      };
    },
  };
}
