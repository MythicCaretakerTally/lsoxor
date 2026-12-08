/**
 * 每帧批处理:把高频事件压成"每帧最多写一次"。
 *
 * ## 为什么必须有它
 *
 * 窗口管理器里所有跟随指针的东西(拖动、缩放、分隔线、画布平移)都面对同一个陷阱:
 * `pointermove` 的频率高于帧率,而每次都 `setState` 或写 DOM 会得到**每帧多次布局**。
 * 既有实现为此返工过三处(分隔线、面板高度、中列跟踪),最后把模式固化成
 * "**ref + 直写 DOM + 每帧一次 + 松手提交 store**"。
 *
 * 这个模块就是其中"每帧一次"那一段,其余三段由调用方负责。
 *
 * ## 三个方法各自的语义(都很容易被写错)
 *
 * - `schedule(v)`:**覆盖**尚未提交的值。连调十次只会提交最后一次 —— 中间那些是
 *   "指针路过的地方",不是需要被看见的状态;
 * - `flush()`:**立刻**提交并取消已排的那一帧。松手时用它,否则最后一个位置会等下一帧
 *   才落地,表现为"松手后窗口又挪了一下";
 * - `cancel()`:**丢掉**尚未提交的值,并且**不提交**。中断路径用它
 *   (`pointercancel` / `lostpointercapture`),因为那时"用户想要的最后一个位置"根本不存在 ——
 *   把它提交上去才是错的。
 *
 * 调度器**必须注入**(没有默认值):默认值会让这个模块绑死在 `requestAnimationFrame` 上,
 * 于是"每帧一次"这条性质只能在真浏览器里被验证,而它是这个模块存在的全部理由。
 *
 * @module dsh-invest/client/frame-batch
 */

/** 帧调度器。生产上传 `requestAnimationFrame` / `cancelAnimationFrame`。 */
export interface FrameScheduler {
  /** 排一帧。 */
  request(callback: () => void): number;
  /** 取消一帧。 */
  cancel(handle: number): void;
}

/**
 * 每帧批处理器。
 * @typeParam T - 被批处理的值(通常是一个几何对象)。
 */
export interface FrameBatcher<T> {
  /** 记下最新值;若还没有排帧,排一帧。 */
  schedule(value: T): void;
  /** 立刻提交尚未提交的值(没有则什么都不做),并取消已排的帧。 */
  flush(): void;
  /** 丢掉尚未提交的值,且**不提交**。 */
  cancel(): void;
  /** 是否有尚未提交的值(诊断与测试用)。 */
  hasPending(): boolean;
}

/**
 * 造一个每帧批处理器。
 * @typeParam T - 值类型。
 * @param commit - 拿到值之后做什么(通常是写 DOM style)。
 * @param scheduler - 帧调度器。
 * @returns 批处理器。
 */
export function createFrameBatcher<T>(
  commit: (value: T) => void,
  scheduler: FrameScheduler,
): FrameBatcher<T> {
  let handle: number | undefined;
  let pending: { readonly value: T } | undefined;

  const run = (): void => {
    handle = undefined;
    const next = pending;
    pending = undefined;
    // 先清 pending 再 commit:commit 里若再 schedule(很常见),它会排新的一帧,
    // 而不是被这里的清理顺手取消掉。
    if (next !== undefined) commit(next.value);
  };

  const dropScheduled = (): void => {
    if (handle === undefined) return;
    scheduler.cancel(handle);
    handle = undefined;
  };

  return {
    schedule(value) {
      pending = { value };
      // 已经排了就不再排:这就是"每帧最多一次"的落点。
      if (handle === undefined) handle = scheduler.request(run);
    },
    flush() {
      dropScheduled();
      run();
    },
    cancel() {
      dropScheduled();
      pending = undefined;
    },
    hasPending: () => pending !== undefined,
  };
}
