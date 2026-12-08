// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHostApproval } from '../../../src/host/trading/approval.ts';
import { resetApprovalLocaleForTests, setApprovalLocale } from '../../../src/host/trading/approval-locale.ts';

const request = { kind: 'order' as const, executorSessionId: 'r1', executorSessionName: 'Executor Session 1', accountLabel: 'Paper', riskRuleId: 'human-approval', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 1, limitPrice: 2 };
const APPROVE = '批准本次';
const REJECT = '拒绝';

describe('host approval bridge', () => {
  beforeEach(() => { setApprovalLocale('zh-CN'); });
  afterEach(() => { resetApprovalLocaleForTests(); });

  it('maps allowed/rejected/cancelled and sends a bounded reason', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const approval = { async request(req: Record<string, unknown>) { calls.push(req); return calls.length === 1 ? 'allowed-once' : calls.length === 2 ? 'rejected' : 'cancelled'; } };
    const bridge = createHostApproval(approval, { get: (id: string) => (id === 's1' ? { id } : undefined) });
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('allowed-once');
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('rejected');
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    expect(String(calls[0]?.['reason'])).toContain('BTC/USDT');
    expect(calls[0]?.['toolName']).toBe('invest_action');
  });

  it('describes a market request without a limit price', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const bridge = createHostApproval({ async request(req: Record<string, unknown>) { calls.push(req); return 'allowed-once'; } }, { get: () => ({}) });
    await expect(bridge({ kind: 'order' as const, executorSessionId: 'r1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 1, type: 'market', referencePrice: 60000 }, { sessionId: 's1' })).resolves.toBe('allowed-once');
    expect(String(calls[0]?.['reason'])).toContain('market ~60000');
  });

  it('describes a live autonomous executorSession start', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const bridge = createHostApproval({ async request(req: Record<string, unknown>) { calls.push(req); return 'allowed-once'; } }, { get: () => ({}) });
    await expect(bridge({ kind: 'session-start', executorSessionId: 'session_1', execution: 'live' }, { sessionId: 's1' })).resolves.toBe('allowed-once');
    expect(String(calls[0]?.['reason'])).toContain('full-access live executorSession session_1');
  });

  it('fails closed without session, agent or usable service', async () => {
    const bridge = createHostApproval({ async request() { return 'allowed-once'; } }, { get: () => undefined });
    await expect(bridge(request)).resolves.toBe('unavailable');
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    const broken = createHostApproval({ async request() { throw new Error('x'); } }, { get: () => ({}) });
    await expect(broken(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    const noService = createHostApproval(undefined, undefined);
    await expect(noService(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    const weird = createHostApproval({ async request() { return 'maybe'; } }, { get: () => ({}) });
    await expect(weird(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    const throwingGet = createHostApproval({ async request() { return 'allowed-once'; } }, { get() { throw new Error('x'); } });
    await expect(throwingGet(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('unavailable');
  });
  it('asks through userQuestions and maps one selected option', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const questions = {
      async ask(req: Record<string, unknown>) {
        calls.push(req);
        return { answers: [{ id: 'trade-approval', selected: [APPROVE] }] };
      },
    };
    const bridge = createHostApproval({ request: async () => 'rejected' }, { get: () => ({}) }, questions);
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('allowed-once');
    const question = (calls[0]?.['questions'] as Array<Record<string, unknown>>)[0]!;
    const detail = String(question['detail']);
    expect(detail).toContain('BTC/USDT');
    expect(detail).toContain('**买入 · binance:BTC/USDT**');
    expect(detail).toContain('**数量** 1');
    expect(detail).toContain('$2.00');
    expect(detail).toContain('Executor Session 1');
    expect(detail).toContain('Paper');
    // 明细是给人读的字段列表,不是内部 id 日志;批准范围写在块引用里。
    expect(detail).toContain('**买入 · binance:BTC/USDT**');
    expect(detail).toContain('**数量** 1');
    expect(detail).toContain('**执行会话**');
    expect(detail).toContain('只对这一次操作生效');
    expect((question['options'] as Array<{ label: string }>).map((option) => option.label)).toEqual([APPROVE, REJECT]);
    expect((question['options'] as Array<{ description?: string }>)[0]?.description).toContain('仅这一次');
  });

  it('maps reject and refuses custom or multi-select answers', async () => {
    const bridge = (answer: unknown): ReturnType<typeof createHostApproval> => createHostApproval({}, { get: () => ({}) }, {
      async ask() { return { answers: [answer] }; },
    });
    await expect(bridge({ id: 'trade-approval', selected: [REJECT] })(request, { sessionId: 's1' })).resolves.toBe('rejected');
    await expect(bridge({ id: 'trade-approval', selected: [APPROVE], custom: 'yes' })(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    await expect(bridge({ id: 'trade-approval', selected: [APPROVE, REJECT] })(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    await expect(bridge({ id: 'trade-approval', selected: ['other'] })(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    await expect(bridge({ id: 'other', selected: [APPROVE] })(request, { sessionId: 's1' })).resolves.toBe('unavailable');
  });

  it('falls back to approval when no question answerer is available', async () => {
    let asked = 0;
    const approval = { async request() { asked += 1; return 'allowed-once'; } };
    const questions = { async ask() { throw Object.assign(new Error('no provider'), { code: 'NO_PROVIDER' }); } };
    const bridge = createHostApproval(approval, { get: () => ({}) }, questions);
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('allowed-once');
    expect(asked).toBe(1);
  });

  it('does not fall back when the user cancels or the question errors', async () => {
    let asked = 0;
    const approval = { async request() { asked += 1; return 'allowed-once'; } };
    for (const code of ['ASK_CANCELLED', 'ASK_ABORTED', 'DELEGATED_CALLER', 'other']) {
      const questions = { async ask() { throw Object.assign(new Error(code), { code }); } };
      const bridge = createHostApproval(approval, { get: () => ({}) }, questions);
      await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('unavailable');
    }
    expect(asked).toBe(0);
  });

  it('asks a session-start question through userQuestions', async () => {
    let askedQuestion = '';
    const questions = { async ask(req: Record<string, unknown>) {
      const question = (req['questions'] as Array<{ question: string }>)[0]!;
      askedQuestion = question.question;
      return { answers: [{ id: 'trade-approval', selected: [APPROVE] }] };
    } };
    const bridge = createHostApproval({}, { get: () => ({}) }, questions);
    await expect(bridge({ kind: 'session-start', executorSessionId: 'session_1', execution: 'live' }, { sessionId: 's1' })).resolves.toBe('allowed-once');
    expect(askedQuestion).toContain('启动');
    expect(askedQuestion).toContain('实盘');
  });

  it('accepts a late-arriving questions getter', async () => {
    let service: unknown;
    const bridge = createHostApproval({}, { get: () => ({}) }, () => service);
    service = { async ask() { return { answers: [{ id: 'trade-approval', selected: [REJECT] }] }; } };
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('rejected');
  });

  it('honors fallback deny instead of asking approval', async () => {
    let approvalCalls = 0;
    const questions = { async ask() { throw Object.assign(new Error('no provider'), { code: 'NO_PROVIDER' }); } };
    const bridge = createHostApproval({ async request() { approvalCalls += 1; return 'allowed-once'; } }, { get: () => ({}) }, questions);
    await expect(bridge({ ...request, fallback: 'deny' }, { sessionId: 's1' })).resolves.toBe('unavailable');
    expect(approvalCalls).toBe(0);
  });

  it('times out an unanswered question and fails closed', async () => {
    const questions = {
      async ask(req: { signal?: AbortSignal }) {
        return await new Promise((_, reject) => {
          req.signal?.addEventListener('abort', () => reject(Object.assign(new Error('timeout'), { code: 'ASK_ABORTED' })), { once: true });
        });
      },
    };
    const bridge = createHostApproval({}, { get: () => ({}) }, questions);
    await expect(bridge({ ...request, timeoutMs: 1 }, { sessionId: 's1' })).resolves.toBe('unavailable');
  });

  it('uses one language, following the last locale the client reported', async () => {
    setApprovalLocale('en-US');
    let question: Record<string, unknown> | undefined;
    const questions = { async ask(req: Record<string, unknown>) {
      question = (req['questions'] as Array<Record<string, unknown>>)[0]!;
      return { answers: [{ id: 'trade-approval', selected: ['Approve once'] }] };
    } };
    const bridge = createHostApproval({}, { get: () => ({}) }, questions);
    await expect(bridge(request, { sessionId: 's1' })).resolves.toBe('allowed-once');
    const text = [question?.['header'], question?.['question'], question?.['detail'],
      ...(question?.['options'] as Array<{ label: string; description?: string }>).flatMap((option) => [option.label, option.description])]
      .filter((value): value is string => typeof value === 'string').join('\n');
    // 英文页面里不能再夹中文。
    expect(text).not.toMatch(/[\u4e00-\u9fff]/);
    expect(text).toContain('Approve once');
    expect(text).toContain('Approves this one action only');
  });

  it('passes the action signal to the question', async () => {
    const controller = new AbortController();
    let signal: unknown;
    const questions = { async ask(req: Record<string, unknown>) { signal = req['signal']; return { answers: [{ id: 'trade-approval', selected: [REJECT] }] }; } };
    const bridge = createHostApproval({}, { get: () => ({}) }, questions);
    await bridge(request, { sessionId: 's1', signal: controller.signal });
    expect(signal).toBe(controller.signal);
  });
});