// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 已连接 agent session 的目录切片：读宿主会话列表、缓存同一份快照、服务撤下后退回 id。
 *
 * 这条接缝是「标题末尾的已连接菜单」有名字可显示的唯一来源；它不发请求，所以
 * 缓存身份直接决定 `useSyncExternalStore` 会不会空转。
 * @module tests/client/session-directory
 */

import { expect, it } from 'vitest';
import {
  agentSessionInfos,
  installSessionDirectory,
  subscribeAgentSessions,
} from '../../src/client/session-directory.ts';
import type { SessionsSnapshotLike } from '../../src/client/types.ts';

it('reads titles/status from the host session list and keeps the row identity until it changes', () => {
  let snapshot: SessionsSnapshotLike = {
    byId: {
      'agent-1': { displayTitle: '主策略会话', running: true, updatedAt: 10 },
      'agent-2': { title: '研究会话' },
    },
  };
  let emit = (): void => { /* 未订阅时无事可做 */ };
  const dispose = installSessionDirectory({
    list: {
      getSnapshot: () => snapshot,
      subscribe: (listener: () => void) => { emit = listener; return () => { emit = () => {}; }; },
    },
  });

  const rows = agentSessionInfos(['agent-1', 'agent-2', 'agent-missing']);
  expect(rows).toEqual([
    { sessionId: 'agent-1', title: '主策略会话', running: true, updatedAt: 10 },
    { sessionId: 'agent-2', title: '研究会话' },
    { sessionId: 'agent-missing' },
  ]);
  // useSyncExternalStore 的判据：快照没换，就必须返回同一个引用。
  expect(agentSessionInfos(['agent-1', 'agent-2', 'agent-missing'])).toBe(rows);

  const notified: number[] = [];
  const off = subscribeAgentSessions(() => { notified.push(1); });
  snapshot = { byId: { 'agent-1': { displayTitle: '主策略会话（改）', running: false } } };
  emit();
  expect(notified).toHaveLength(1);
  expect(agentSessionInfos(['agent-1'])[0]).toMatchObject({ title: '主策略会话（改）', running: false });
  off();
  dispose();

  // 服务走了：只剩 id，但调用方仍能画（菜单不消失，只是少了补充信息）。
  expect(agentSessionInfos(['agent-1'])).toEqual([{ sessionId: 'agent-1' }]);
});

it('treats an unrecognized service shape as absent instead of throwing', () => {
  const dispose = installSessionDirectory({ list: {} });
  expect(agentSessionInfos(['agent-1'])).toEqual([{ sessionId: 'agent-1' }]);
  dispose();
  expect(agentSessionInfos(['agent-1'])).toEqual([{ sessionId: 'agent-1' }]);
});
