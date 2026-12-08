// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 前端订阅平面（mux）的默认值与上限：**唯一真源**。
 *
 * 这些数字同时被宿主与浏览器读，所以只写在这里。任何一个在别处硬编码（尤其是
 * 测试里另写一份）都会让「宿主按 2 MiB 放行、客户端按 1 MiB 截断」这种事故
 * 只在线上出现。
 *
 * 选值的依据见 `docs/websocket/next.html` §18 与落地规格 §7：
 *  · 心跳 15s：交易界面没有终端那种交互延迟要求，2s 会让笔记本电池与移动网络
 *    付出明显代价；
 *  · 连续丢 2 次才 terminate：一次抖动不该把用户的盘面打断；
 *  · 控制/数据分层水位：控制帧积压说明对端不读了，数据帧积压只该降级。
 *
 * @module dsh-invest/shared/mux/limits
 */

/** 信封版本。整条 socket 一个；与单条 dataset 的 `schemaVersion` 是两件事。 */
export const MUX_PROTOCOL = 2;

/** 宿主发 Ping 的间隔。 */
export const MUX_HEARTBEAT_INTERVAL_MS = 15_000;

/** 连续多少个心跳周期没有任何活动就判定对端已死。 */
export const MUX_MAX_MISSED_HEARTBEATS = 2;

/** 一条连接上同时允许的逻辑订阅数。行情页 20 张卡、图表 16 格都远低于它。 */
export const MUX_MAX_SUBSCRIPTIONS = 256;

/** 单个下行帧的序列化上限。超了就只关这条订阅，不断连接。 */
export const MUX_MAX_FRAME_BYTES = 2 * 1024 * 1024;

/** 控制帧的本地缓冲高水位：超过说明对端根本没在读。 */
export const MUX_CONTROL_HIGH_WATER_BYTES = 256 * 1024;

/** 数据帧的本地缓冲高水位：超过就丢中间帧（latest）或降级该订阅（journal）。 */
export const MUX_DATA_HIGH_WATER_BYTES = 1024 * 1024;

/** 每轮泵最多连续写多少条数据帧；之后回头看一眼前面的控制队列。 */
export const MUX_DATA_FRAMES_PER_TICK = 8;

/** `journal` 语义下每条订阅的待发上限；溢出转 `down`，不静默丢。 */
export const MUX_MAX_QUEUE = 64;

/** 从 `open` 到收到 `ready` 的握手上限。超时按一次失败的物理尝试处理。 */
export const MUX_HANDSHAKE_TIMEOUT_MS = 15_000;

/** 客户端重连参数：500ms 起步、10s 封顶、±20% 抖动（与 harness 同量级）。 */
export const MUX_RECONNECT = { baseMs: 500, maxMs: 10_000, jitter: 0.2 } as const;

/** 连续失败多少次之后停止重连并报 `down`（旧宿主上没有 mux 时不该永远重试）。 */
export const MUX_MAX_ATTEMPTS = 5;

/** `ready` 帧里下发的连接级上限；客户端据此做本地节流与提示。 */
export interface MuxLimits {
  readonly maxSubscriptions: number;
  readonly maxFrameBytes: number;
  readonly controlHighWaterBytes: number;
  readonly dataHighWaterBytes: number;
  readonly dataFramesPerTick: number;
  readonly maxQueue: number;
}

/** 上限的默认值。 */
export const DEFAULT_MUX_LIMITS: MuxLimits = {
  maxSubscriptions: MUX_MAX_SUBSCRIPTIONS,
  maxFrameBytes: MUX_MAX_FRAME_BYTES,
  controlHighWaterBytes: MUX_CONTROL_HIGH_WATER_BYTES,
  dataHighWaterBytes: MUX_DATA_HIGH_WATER_BYTES,
  dataFramesPerTick: MUX_DATA_FRAMES_PER_TICK,
  maxQueue: MUX_MAX_QUEUE,
};
