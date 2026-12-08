// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 首跑引导的「开新会话 + 预填 prompt」流程。
 *
 * 走宿主公开的 `uiWorkspace.startSession`：它创建/复用一个空白会话、把 prompt
 * 预填进输入框并切过去，和宿主调度插件用的是同一个口子。`whenDraftExists`
 * 必须显式给 `append`：旧宿主默认 `keep`，会在空白会话已有草稿时把 prompt 丢掉。
 *
 * 这条口子返回 void、失败只进宿主 toast，所以这里**不能**断言「prompt 真的进框」；
 * 能保证的是工作区先解析成功、调用没有同步抛错。状态写在调用之后——最坏情况是
 * 状态写了但会话没开，用户从入口重开一次即可。
 *
 * @module dsh-invest/client/onboarding-flow
 */

import type { OnboardingAnswers, OnboardingTemplate } from '../shared/onboarding.ts';
import type { OnboardingApi } from './onboarding-api.ts';
import type { Translate } from './i18n.ts';

/** 流程依赖的宿主服务面（全部结构类型，运行期再证形状）。 */
export interface OnboardingServices {
  readonly uiWorkspace: {
    /** 打开（或复用）一个空白会话，并把 prompt 预填进去。 */
    startSession(workspaceId?: string, options?: {
      prompt?: string;
      whenDraftExists?: 'append' | 'replace' | 'keep';
    }): void;
    /** 只建/复用空白会话、不导航（新版宿主才有）。 */
    connectWorkspace?(workspaceId: string): Promise<string>;
    /** 把主列切到某个会话（新版宿主才有）。 */
    openSession?(target: string): void;
    pickDirectory?(): Promise<string | null>;
  };
  /**
   * 可观察的草稿初始化面。0.2.2-rc.3 的 `conversation` 根服务带 `input`；
   * 0.2.0-rc.2 没有，所以整组可选。
   */
  readonly conversation?: {
    readonly input: {
      requestDraftInitialization(
        binding: unknown,
        options: { prompt: string; whenDraftExists: 'append' },
      ): 'applied' | 'preserved' | 'blocked';
    };
  };
  /** 会话引用面（与 `conversation` 配套）。 */
  readonly sessions?: {
    retain(id: string, options: { source: string }): {
      ready: Promise<unknown>;
      binding: unknown;
      release(): void;
    };
  };
  readonly workspaces: {
    readonly list: {
      getSnapshot(): { items: readonly { workspaceId: string; path: string; title: string }[] };
    };
    initializeDefault(): Promise<{ workspaceId: string } | undefined>;
    create(input: { path: string }): Promise<{ workspaceId: string }>;
  };
  /**
   * 确认 prompt 真的落进了输入框。`startSession` 返回 void，失败只进宿主 toast，
   * 所以成功与否只能从界面确认；注入是为了测试。
   */
  readonly verifyPrefill?: (prompt: string) => Promise<boolean>;
}

/** 流程入参。 */
export interface OnboardingFlowInput {
  readonly services: OnboardingServices;
  readonly api: OnboardingApi;
  readonly prompt: string;
  readonly answers?: OnboardingAnswers;
  /** 这次从哪张模板卡进来；写进 `onboarding.json` 的 templates。 */
  readonly templates?: readonly OnboardingTemplate[];
  readonly workspaceId?: string;
  readonly workspacePath?: string;
  readonly t: Translate;
  readonly verifyPrefill?: (prompt: string) => Promise<boolean>;
}

/**
 * 从界面确认 prompt 是否真的进了 composer。只读 DOM，不改它；最多等约 1.2 秒。
 * @param prompt - 刚提交的引导文本。
 * @returns 输入框里出现了这段文本的前 20 个字。
 */
async function verifyComposer(prompt: string): Promise<boolean> {
  const needle = prompt.slice(0, 20);
  if (typeof document === 'undefined') return false;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const editor = document.querySelector('[data-input-scroll] [contenteditable="true"]');
    if (editor !== null && (editor.textContent ?? '').includes(needle)) return true;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  return false;
}

/**
 * 解析目标工作区：显式 id → 路径精确匹配 → 宿主默认工作区。
 * @param input - 流程入参。
 * @returns 工作区 id；一个都没有时 undefined。
 */
async function resolveWorkspace(input: OnboardingFlowInput): Promise<string | undefined> {
  if (input.workspaceId !== undefined && input.workspaceId !== '') return input.workspaceId;
  const items = input.services.workspaces.list.getSnapshot().items;
  if (input.workspacePath !== undefined && input.workspacePath !== '') {
    const hit = items.find((item) => item.path === input.workspacePath);
    if (hit !== undefined) return hit.workspaceId;
  }
  return (await input.services.workspaces.initializeDefault())?.workspaceId;
}

/**
 * 开一个新会话并把 prompt 预填进去。
 * @param input - 流程入参。
 * @returns 成功，或一句可以直接显示给用户的原因。
 */
export async function prefillOnboardingSession(
  input: OnboardingFlowInput,
): Promise<{ ok: true; prefill: 'verified' | 'unverified' } | { ok: false; message: string }> {
  const { t } = input;
  let workspaceId: string | undefined;
  try {
    workspaceId = await resolveWorkspace(input);
  } catch {
    return { ok: false, message: t('onboarding.error.workspace') };
  }
  if (workspaceId === undefined) return { ok: false, message: t('onboarding.error.workspace') };

  /*
   * 新版宿主（>=0.2.2-rc.3）有 `conversation.input`：先建会话、retain 出 binding、
   * 把 prompt 初始化进草稿，再导航。结果是 `applied/preserved/blocked`，可判断。
   */
  const { uiWorkspace, conversation, sessions } = input.services;
  if (conversation !== undefined && sessions !== undefined && uiWorkspace.connectWorkspace !== undefined
    && uiWorkspace.openSession !== undefined) {
    let sessionId: string;
    try {
      sessionId = await uiWorkspace.connectWorkspace(workspaceId);
    } catch {
      return { ok: false, message: t('onboarding.error.connect') };
    }
    const reference = sessions.retain(sessionId, { source: 'dshInvestOnboarding' });
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      try { reference.release(); } catch { /* 释放失败不盖住原因 */ }
    };
    try {
      await reference.ready;
    } catch {
      release();
      return { ok: false, message: t('onboarding.error.connect') };
    }
    let prepared: 'applied' | 'preserved' | 'blocked';
    try {
      prepared = conversation.input.requestDraftInitialization(reference.binding, {
        prompt: input.prompt,
        whenDraftExists: 'append',
      });
    } catch {
      release();
      return { ok: false, message: t('onboarding.error.prefill') };
    }
    if (prepared !== 'applied') {
      release();
      return { ok: true, prefill: 'unverified' };
    }
    uiWorkspace.openSession(sessionId);
    release();
    try {
      await input.api.update({
        status: 'started',
        ...(input.answers === undefined ? {} : { answers: input.answers }),
        ...(input.templates === undefined ? {} : { templates: input.templates }),
      });
    } catch {
      return { ok: true, prefill: 'verified' };
    }
    return { ok: true, prefill: 'verified' };
  }

  /*
   * 旧版宿主（0.2.0-rc.2）没有草稿初始化面：退回 `startSession`，再从输入框确认。
   */
  try {
    uiWorkspace.startSession(workspaceId, {
      prompt: input.prompt,
      whenDraftExists: 'append',
    });
  } catch {
    return { ok: false, message: t('onboarding.error.connect') };
  }

  /*
   * `startSession` 不返回结果，失败也只弹宿主 toast。能不能写 `started`，取决于
   * 输入框里到底有没有这段 prompt —— 看不到就不写，让调用方保留弹窗给兜底。
   */
  const verify = input.verifyPrefill ?? ((prompt: string) => verifyComposer(prompt));
  let verified = false;
  try {
    verified = await verify(input.prompt);
  } catch {
    verified = false;
  }
  if (!verified) return { ok: true, prefill: 'unverified' };

  try {
    await input.api.update({
      status: 'started',
      ...(input.answers === undefined ? {} : { answers: input.answers }),
      ...(input.templates === undefined ? {} : { templates: input.templates }),
    });
  } catch {
    /*
     * 会话已经开了、prompt 也在输入框里。这时把流程判失败会让用户再点一次，
     * 于是多出第二个会话。状态没写进去的代价只是下次打开再弹一遍。
     */
    return { ok: true, prefill: 'verified' };
  }
  return { ok: true, prefill: 'verified' };
}
