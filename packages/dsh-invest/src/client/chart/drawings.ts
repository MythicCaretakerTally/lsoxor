// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 画线落盘:防抖 + 撞车重试。
 *
 * 拖动一根趋势线在 Vela 里是每帧一次 `drawings` 变化,直接写文件会让一次 10 秒的
 * 拖动变成几百个版本 —— 每个版本都要重写整个 `drawings[]`。所以这里攒到「停下来
 * 1 秒」再提交一次,而 `flush()` 给退出/切页留一个立即落盘的出口。
 *
 * 提交是**整块替换**:画线的身份(id)由画布给,增量合并会让"删掉一根线"表达不出来。
 * 整块替换唯一怕的是"两个写者各拿一份旧快照互相覆盖",而本设计只有**一个执行者**
 * (宿主把新连接认作 owner,旧页面的 `documents.commit` 直接短路成 `superseded`)。
 * 所以这里不做按 id 合并,也不需要在客户端"合并别人的改动"—— 撞车时的重读重提
 * 只是把那个唯一写者的锚更新到最新。
 *
 * 撞车(stale-revision)的处理刻意只做一次重读+重提:另一个标签页在**被接管前**
 * 仍可能写一手,无限重试会变成两个页面互相顶掉对方。第二次仍撞车就上报,让用户
 * 看见"没保存"。
 *
 * @module dsh-invest/client/chart/drawings
 */

import type { Drawing } from '../../shared/document.ts';
import { describeError } from '../../shared/errors.ts';
import type { DocumentsClient } from '../shell.ts';
import type { ChartController } from './controller.ts';

/** 一次同步失败的上报形状。`code` 来自文档客户端的失败码,异常折成 `unknown`。 */
export interface DrawingSyncError {
  code: string;
  message: string;
}

/** 同步所需的依赖。 */
export interface DrawingSyncDeps {
  readonly controller: ChartController;
  readonly documents: DocumentsClient;
  /** 静默多久后提交;缺省 1000ms(计划 04 的全局约束)。 */
  readonly debounceMs?: number;
  /** 失败上报(状态行/日志)。失败不是异常:`flush()` 不会因此拒绝。 */
  readonly onError?: (error: DrawingSyncError) => void;
}

/** 画线同步。 */
export interface DrawingSync {
  /** 订阅画线变化并开始防抖;重复调用无副作用。 */
  start(): void;
  /** 退订并清掉计时器与未提交的变化(页面卸载后再也送不出去)。 */
  stop(): void;
  /** 立刻提交当前未保存的画线;没有变化时是空操作。 */
  flush(): Promise<void>;
  /**
   * 接受宿主侧写入的一份新快照:换画布、把 revision 锚移到它,并丢掉还没提交的
   * 本地改动。远程写入与本地编辑撞在一起时以远程为准 —— 否则下一次本地提交会拿
   * 旧数组把它覆盖掉。
   */
  adopt(drawings: readonly Drawing[], revision: number): void;
  /** 是否有还没交给提交的变化。 */
  pending(): boolean;
  /** 最近一次成功读/写得到的 revision;还没读过时 undefined。 */
  revision(): number | undefined;
}

/** 1 秒:比一次拖动的停顿更长,比"用户以为丢了"更短。 */
const DEFAULT_DEBOUNCE_MS = 1000;

/**
 * 造一个画线同步器。
 * @param deps - 控制器、文档客户端、防抖时长与失败上报。
 * @returns 同步器。
 */
export function createDrawingSync(deps: DrawingSyncDeps): DrawingSync {
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  let started = false;
  let unsubscribe: (() => void) | undefined;
  /** 尚未交给提交的最新画线;undefined = 没有待提交的变化。 */
  let latest: Drawing[] | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cachedRevision: number | undefined;
  /**
   * 提交串行化:两次 flush 重叠时不该用同一个 revision 撞自己。
   * `commit` 永不拒绝,所以这条链总是 resolve —— 一次失败不会让后续保存永远排队。
   */
  let queued: Promise<void> = Promise.resolve();

  /**
   * 上报一次失败。
   *
   * 上报者自己抛错不能毒化队列:它的职责是"让人看见",不是"决定能不能继续"。
   * 一次抛错就让后续所有保存静默消失,是比丢一次画线严重得多的问题。
   */
  function report(error: DrawingSyncError): void {
    try {
      deps.onError?.(error);
    } catch {
      // 吞掉:队列必须继续。
    }
  }

  /** 落一次盘。永不拒绝:失败走 `report`,`queued` 因此总是 resolve。 */
  async function commit(drawings: Drawing[]): Promise<void> {
    try {
      let revision = cachedRevision;
      if (revision === undefined) {
        revision = (await deps.documents.read()).revision;
        cachedRevision = revision;
      }
      let result = await deps.documents.commit({ drawings }, revision);
      if (!result.ok && result.code === 'stale-revision' && 'revision' in result) {
        // 重读而不是用失败结果里的 revision:那一份是"拒绝时的快照",
        // 而重读拿到的是"现在能写进去的锚",两者在持续编辑时经常不同。
        cachedRevision = (await deps.documents.read()).revision;
        result = await deps.documents.commit({ drawings }, cachedRevision);
      }
      if (result.ok) {
        cachedRevision = result.revision;
        return;
      }
      report({
        code: result.code,
        message: 'revision' in result
          ? `revision 冲突(revision ${String(result.revision)})`
          : result.message,
      });
    } catch (error) {
      // 读文档也能抛(HTTP 层)。一次没落盘不是"同步器坏了",所以只上报。
      report({ code: 'unknown', message: describeError(error) });
    }
  }

  /** 重置防抖计时器。 */
  function schedule(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void api.flush();
    }, debounceMs);
  }

  const api: DrawingSync = {
    start() {
      if (started) return;
      started = true;
      unsubscribe = deps.controller.onDrawingsChange((drawings) => {
        latest = drawings;
        schedule();
      });
    },

    stop() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (started) {
        started = false;
        unsubscribe?.();
        unsubscribe = undefined;
      }
      // 页面卸载后没有任何路径能把它送出去;留着只会让下一次挂载把旧快照写回去。
      latest = undefined;
    },

    flush() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (!started || latest === undefined) return queued;
      const drawings = latest;
      latest = undefined;
      queued = queued.then(() => commit(drawings));
      return queued;
    },

    adopt(drawings, revision) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      latest = undefined;
      cachedRevision = revision;
      deps.controller.setDrawings([...drawings]);
    },

    pending: () => latest !== undefined,

    revision: () => cachedRevision,
  };

  return api;
}
