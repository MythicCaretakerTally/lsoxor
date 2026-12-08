// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选文档 kind：一份工作区（或全局）自选，宿主在文件变化时推整份文档。
 *
 * 变更来源有两个：`WatchlistService.subscribe` 覆盖服务内写入，`watchScope` 覆盖
 * 另一个进程直接改 `watchlist.json`。两者都只触发一次去抖后的重读与推送。
 *
 * @module dsh-invest/host/mux/kinds/watchlist
 */

import type { KindInfo } from '../../../shared/mux/wire.ts';
import type {
  WatchlistDocument,
  WatchlistDocumentDelta,
  WatchlistHostService,
  WatchlistScope,
} from '../../../shared/watchlist.ts';
import type { WatchlistFieldDecl } from '../../../shared/watchlist-fields.ts';
import type { MuxPlanner } from '../broker.ts';
import type { MuxHandle, MuxSink } from '../server.ts';

/** kind 目录项。 */
export const WATCHLIST_KIND_INFO: KindInfo = {
  id: 'watchlist',
  title: { zh: '自选文档', en: 'Watchlist document' },
  key: 'structured',
  delivery: 'latest',
  version: 1,
};

/** 归一后的 key。 */
export interface WatchlistKey {
  /** 只写全局自选时给 `global`；缺省按会话解析工作区。 */
  readonly scope?: 'global';
  /** 页面声明的工作区绝对路径；缺省按会话解析。 */
  readonly workspace?: string;
  /** 只要增量帧；不参与身份。 */
  readonly delta?: true;
}

/** 规划器依赖。 */
export interface WatchlistPlannerOptions {
  readonly service: WatchlistHostService;
  /** 按浏览器会话解析工作区；给了显式路径时用它。 */
  readonly workspaceOf?: (sessionId: string | undefined, workspace?: string) => Promise<string | undefined>;
  /** 文件级变更监听（外部编辑）；服务内写入由 `service.subscribe` 覆盖。 */
  readonly watchScope?: (scope: WatchlistScope, listener: () => void) => () => void;
  /** 字段目录；随文档帧下发，供表头增量使用。 */
  readonly fields?: () => readonly WatchlistFieldDecl[];
}

/** 文档帧的上游形状。 */
interface WatchlistInputFrame {
  readonly document: WatchlistDocument;
  readonly revision: number;
  readonly source: 'file' | 'backup' | 'default';
}

function inputFrameOf(payload: unknown): WatchlistInputFrame | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const row = payload as Record<string, unknown>;
  const document = row['document'];
  const revision = row['revision'];
  const source = row['source'];
  if (typeof document !== 'object' || document === null) return undefined;
  if (typeof revision !== 'number' || !Number.isFinite(revision)) return undefined;
  if (source !== 'file' && source !== 'backup' && source !== 'default') return undefined;
  return { document: document as WatchlistDocument, revision, source };
}

/** 文档变化是否大到值得整份发。 */
const WATCHLIST_DELTA_MIN_ROWS = 32;

/**
 * 把完整文档帧投影成增量帧。
 *
 * 每个订阅者一份：首帧与 revision 回退发完整文档；之后只带变化的 items/groups/
 * view。字段目录随首帧下发，变化时再带一次。
 * @param options - 字段目录 getter。
 * @returns 投影函数；输入不是文档帧时原样返回。
 */
export function createWatchlistDeltaProjector(
  options: { readonly fields?: () => readonly WatchlistFieldDecl[] } = {},
): (payload: unknown) => unknown {
  let last: WatchlistDocument | undefined;
  let lastFields = '';
  return (payload) => {
    const frame = inputFrameOf(payload);
    if (frame === undefined) return payload;
    const fields = options.fields?.();
    const fieldsJson = fields === undefined ? '' : JSON.stringify(fields);
    const fieldsChanged = fields !== undefined && fieldsJson !== lastFields;
    if (last === undefined || frame.revision < last.revision) {
      last = frame.document;
      lastFields = fieldsJson;
      return { ...frame, ...(fields === undefined ? {} : { fields }) };
    }
    const diff = diffOf(last, frame.document);
    if (diff === 'full') {
      last = frame.document;
      lastFields = fieldsJson;
      return { ...frame, ...(fields === undefined ? {} : { fields }) };
    }
    const baseRevision = last.revision;
    last = frame.document;
    lastFields = fieldsJson;
    return {
      revision: frame.revision,
      source: frame.source,
      delta: diff === undefined ? { baseRevision } : { ...diff, baseRevision },
      ...(fieldsChanged && fields !== undefined ? { fields } : {}),
    };
  };
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** 差值；undefined = 文档没变，'full' = 变化太大。 */
function diffOf(
  last: WatchlistDocument,
  next: WatchlistDocument,
): WatchlistDocumentDelta | 'full' | undefined {
  const lastItems = new Map(last.items.map((item) => [item.id, item]));
  const nextIds = new Set(next.items.map((item) => item.id));
  const upsertItems = next.items.filter((item) => {
    const previous = lastItems.get(item.id);
    return previous === undefined || !sameJson(previous, item);
  });
  const removeItems = last.items.filter((item) => !nextIds.has(item.id)).map((item) => item.id);
  const lastGroups = new Map(last.groups.map((group) => [group.id, group]));
  const nextGroupIds = new Set(next.groups.map((group) => group.id));
  const upsertGroups = next.groups.filter((group) => {
    const previous = lastGroups.get(group.id);
    return previous === undefined || !sameJson(previous, group);
  });
  const removeGroups = last.groups.filter((group) => !nextGroupIds.has(group.id)).map((group) => group.id);
  const viewChanged = !sameJson(last.view, next.view);
  const rowChanges = upsertItems.length + removeItems.length;
  if (rowChanges > Math.max(WATCHLIST_DELTA_MIN_ROWS, next.items.length / 2)) return 'full';
  const changed = rowChanges > 0 || removeGroups.length > 0 || upsertGroups.length > 0 || viewChanged;
  if (!changed) return undefined;
  const items = upsertItems.length === 0 && removeItems.length === 0
    ? undefined
    : {
      ...(upsertItems.length === 0 ? {} : { upsert: upsertItems }),
      ...(removeItems.length === 0 ? {} : { remove: removeItems }),
    };
  return {
    baseRevision: last.revision,
    ...(items === undefined ? {} : { items }),
    ...(upsertGroups.length === 0 && removeGroups.length === 0
      ? {}
      : {
        groups: {
          ...(upsertGroups.length === 0 ? {} : { upsert: upsertGroups }),
          ...(removeGroups.length === 0 ? {} : { remove: removeGroups }),
        },
      }),
    ...(viewChanged ? { view: next.view } : {}),
  };
}

function badArgs(message: string): never {
  throw Object.assign(new Error(message), { code: 'bad-args' });
}

/**
 * 归一 key。
 * @param raw - 客户端给的值。
 * @returns 规整后的 key；非法时抛 `bad-args`。
 */
export function normalizeWatchlistKey(raw: unknown): WatchlistKey {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) badArgs('key 必须是对象');
  const row = raw as Record<string, unknown>;
  for (const key of Object.keys(row)) {
    if (key !== 'scope' && key !== 'workspace' && key !== 'delta') badArgs(`未知字段 ${key}`);
  }
  if (row['scope'] !== undefined && row['scope'] !== 'global') badArgs('scope 只支持 global');
  const workspace = row['workspace'];
  if (workspace !== undefined && (typeof workspace !== 'string' || workspace.trim() === '')) {
    badArgs('workspace 必须是非空字符串');
  }
  const delta = row['delta'];
  if (delta !== undefined && delta !== true) badArgs('delta 只能是 true');
  return {
    ...(row['scope'] === 'global' ? { scope: 'global' as const } : {}),
    ...(workspace === undefined ? {} : { workspace: (workspace as string).trim() }),
    ...(delta === true ? { delta: true as const } : {}),
  };
}

/**
 * 造自选文档规划器。
 * @param options - 服务、工作区解析与文件监听。
 * @returns 规划器。
 */
export function createWatchlistPlanner(options: WatchlistPlannerOptions): MuxPlanner {
  return async (request) => {
    const key = normalizeWatchlistKey(request.key);
    let scope: WatchlistScope;
    if (key.scope === 'global') {
      scope = { kind: 'global' };
    } else {
      let workspace: string | undefined;
      try {
        workspace = key.workspace === undefined
          ? await options.workspaceOf?.(request.sessionId)
          : await options.workspaceOf?.(request.sessionId, key.workspace);
      } catch {
        workspace = undefined;
      }
      if (workspace === undefined || workspace.trim() === '') {
        throw Object.assign(new Error('拿不到工作区，自选文档无法订阅'), { code: 'bad-args' });
      }
      scope = { kind: 'workspace', workspace };
    }
    const identity = ['watchlist', scope.kind, scope.kind === 'global' ? '' : scope.workspace].join('\u0000');

    return {
      identity,
      ...(key.delta === true
        ? { project: createWatchlistDeltaProjector(options.fields === undefined ? {} : { fields: options.fields }) }
        : {}),
      open: async (sink: MuxSink): Promise<MuxHandle> => {
        let stopped = false;
        let reading = false;
        let rerun = false;
        let debounce: ReturnType<typeof setTimeout> | undefined;

        const read = async (): Promise<void> => {
          if (stopped) return;
          if (reading) {
            rerun = true;
            return;
          }
          reading = true;
          try {
            const result = await options.service.get(scope);
            if (stopped) return;
            if (!result.ok) {
              sink.error('upstream-error', result.message);
              return;
            }
            const fields = options.fields?.();
            sink.push({
              document: result.document,
              revision: result.document.revision,
              source: result.source,
              ...(fields === undefined ? {} : { fields }),
            }, { asOf: Date.now() });
            sink.status('live');
          } finally {
            reading = false;
            if (rerun && !stopped) {
              rerun = false;
              void read();
            }
          }
        };

        const changed = (): void => {
          if (stopped || debounce !== undefined) return;
          debounce = setTimeout(() => {
            debounce = undefined;
            void read();
          }, 80);
        };

        const unsubscribe = options.service.subscribe(scope, changed);
        let unwatch = (): void => { /* 没有文件监听时无事可撤 */ };
        try {
          unwatch = options.watchScope?.(scope, changed) ?? unwatch;
        } catch {
          /* 目录监听不可用时仍保留服务内事件 */
        }
        void read();

        return {
          stop() {
            if (stopped) return;
            stopped = true;
            if (debounce !== undefined) {
              clearTimeout(debounce);
              debounce = undefined;
            }
            unsubscribe();
            unwatch();
          },
          refresh: () => { void read(); },
          mode: 'stream',
          intervalMs: 0,
        };
      },
    };
  };
}
