// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 创造模式入口:有 `uiWorkspace.startSession` 才成立，且落位参数固定。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUiWorkspace, startCreatorSession } from '../../src/client/navigation.ts';

afterEach(() => {
  setUiWorkspace(undefined);
});

describe('startCreatorSession', () => {
  it('没有 uiWorkspace 时返回 false，调用方可以换一条路', () => {
    expect(startCreatorSession('写一个页面')).toBe(false);
  });

  it('新建空白任务、选创造模式，并把提示词预填进输入框', () => {
    const startSession = vi.fn();
    setUiWorkspace({ startSession });
    expect(startCreatorSession('给投资面板加一个复盘页')).toBe(true);
    expect(startSession).toHaveBeenCalledWith(undefined, {
      prompt: '给投资面板加一个复盘页',
      whenDraftExists: 'append',
      agentPreset: 'cordis',
    });
  });

  it('宿主抛错时返回 false，不把异常带进点击处理器', () => {
    setUiWorkspace({
      startSession: () => { throw new Error('unavailable'); },
    });
    expect(startCreatorSession('写一个页面')).toBe(false);
  });
});
