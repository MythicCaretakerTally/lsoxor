/**
 * 宿主侧的帧导出 —— 契约本身已移到 `src/shared/frames.ts`(浏览器半也要解析,
 * 复制一份必然漂移)。这里保留原路径,历史 import 与测试不需要改。
 * @module dsh-invest/host/channel/frames
 */

export {
  parseClientFrame,
  parseHostFrame,
  serializeHostFrame,
  type ClientFrame,
  type HostFrame,
} from '../../shared/frames.ts';
