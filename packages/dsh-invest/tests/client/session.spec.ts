// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 会话 id 持有者:请求头必须在**调用时**读它。
 *
 * 这里钉的是三条:合法值进出、非法值当作没有、`withSessionHeader` 不写空头。
 * 跨标签页隔离靠的是「每个页面一份模块实例」,不是这个模块的代码。
 * @module tests/client/session
 */

import { afterEach, describe, expect, test } from 'vitest';
import {
  getSessionId,
  identityOf,
  requestIdentity,
  setRequestLocale,
  rememberSessionWorkspace,
  setRequestWorkspace,
  setSessionId,
  withSessionHeader,
  workspaceOfSession,
} from '../../src/client/session.ts';
import { LOCALE_HEADER, SESSION_HEADER, WORKSPACE_HEADER, decodeWorkspaceHeader, encodeWorkspaceHeader } from '../../src/shared/session.ts';

afterEach(() => {
  setSessionId(undefined);
  setRequestLocale(undefined);
  setRequestWorkspace(undefined);
  localStorage.clear();
});

describe('setSessionId / getSessionId', () => {
  test('收下非空字符串', () => {
    setSessionId('session-a');
    expect(getSessionId()).toBe('session-a');
    setSessionId(' session-b ');
    expect(getSessionId()).toBe(' session-b ');
  });

  test('非字符串/空白都当作没有会话', () => {
    for (const value of [undefined, null, 1, {}, '']) {
      setSessionId('session-a');
      setSessionId(value);
      expect(getSessionId(), String(value)).toBeUndefined();
    }
    setSessionId('   ');
    expect(getSessionId()).toBeUndefined();
  });
});

describe('identityOf / requestIdentity', () => {
  test('会话是主维度,工作区是同一会话内的补充', () => {
    expect(identityOf('session-a', '/ws/a')).toBe('session-a|/ws/a');
    // 同一会话、工作区晚到:键不同,缓存必须重读。
    expect(identityOf('session-a', '/ws/a2')).not.toBe(identityOf('session-a', '/ws/a'));
    expect(identityOf(undefined, undefined)).toBe('|');
  });

  test('requestIdentity 读的是当前持有者', () => {
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    expect(requestIdentity()).toBe('session-a|/ws/a');
    setSessionId(undefined);
    expect(requestIdentity()).toBe('|/ws/a');
    setRequestWorkspace(undefined);
    expect(requestIdentity()).toBe('|');
  });
});

describe('session workspace cache', () => {
  test('remembers per session and ignores empty values', () => {
    rememberSessionWorkspace('session-a', '/ws/a');
    rememberSessionWorkspace('session-b', '/ws/b');
    expect(workspaceOfSession('session-a')).toBe('/ws/a');
    expect(workspaceOfSession('session-b')).toBe('/ws/b');
    expect(workspaceOfSession('missing')).toBeUndefined();
    rememberSessionWorkspace('session-a', '');
    rememberSessionWorkspace(undefined, '/ws/x');
    expect(workspaceOfSession('session-a')).toBe('/ws/a');
    expect(workspaceOfSession(undefined)).toBeUndefined();
  });
});

describe('withSessionHeader', () => {
  test('没有会话时原样返回(不写空头)', () => {
    const headers = { 'content-type': 'application/json' };
    expect(withSessionHeader(headers)).toBe(headers);
    expect(withSessionHeader()).toEqual({});
  });

  test('有会话时补上会话头,且不改原对象', () => {
    const headers = { 'x-dsh-invest-epoch': '3' };
    setSessionId('session-a');
    expect(withSessionHeader(headers)).toEqual({
      'x-dsh-invest-epoch': '3',
      [SESSION_HEADER]: 'session-a',
    });
    expect(headers).toEqual({ 'x-dsh-invest-epoch': '3' });
  });

  test('语言也随请求带出去:Host 的审批面板靠它只出一种语言', () => {
    setRequestLocale('zh-CN');
    // 没有会话 id 也要带语言:审批可能发生在会话头还没到的第一帧。
    expect(withSessionHeader()).toEqual({ [LOCALE_HEADER]: 'zh-CN' });
    setSessionId('session-a');
    expect(withSessionHeader()).toEqual({
      [SESSION_HEADER]: 'session-a',
      [LOCALE_HEADER]: 'zh-CN',
    });
    setRequestLocale(undefined);
    expect(withSessionHeader()).toEqual({ [SESSION_HEADER]: 'session-a' });
  });

  test('工作区头只在有值时才带:会话服务缺席时 Host 仍能选对目录', () => {
    setRequestWorkspace('/Users/you/project');
    expect(withSessionHeader()).toEqual({ [WORKSPACE_HEADER]: '/Users/you/project' });
    setSessionId('session-a');
    expect(withSessionHeader()).toEqual({
      [SESSION_HEADER]: 'session-a',
      [WORKSPACE_HEADER]: '/Users/you/project',
    });
    setRequestWorkspace('');
    setSessionId(undefined);
    expect(withSessionHeader()).toEqual({});
  });

  test('工作区含中文时编成可放进请求头的值,且能还原', () => {
    const workspace = '/Users/张三/项目';
    setRequestWorkspace(workspace);
    const headers = withSessionHeader();
    expect(headers[WORKSPACE_HEADER]).toBe(`enc:${encodeURIComponent(workspace)}`);
    expect(() => new Headers(headers)).not.toThrow();
    expect(decodeWorkspaceHeader(headers[WORKSPACE_HEADER])).toBe(workspace);
  });

  test('旧客户端的原样工作区头仍能读;坏掉的编码退回原值', () => {
    expect(decodeWorkspaceHeader('/ws/张三')).toBe('/ws/张三');
    expect(decodeWorkspaceHeader('enc:%E5')).toBe('enc:%E5');
    expect(decodeWorkspaceHeader('')).toBeUndefined();
  });

  test('空白/非字符串语言不写头', () => {
    for (const value of [undefined, null, 1, {}, '', '   ']) {
      setRequestLocale(value);
      expect(withSessionHeader()).toEqual({});
    }
  });
});
