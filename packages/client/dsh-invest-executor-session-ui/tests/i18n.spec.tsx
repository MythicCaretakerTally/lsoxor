import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { createSessionUiState, translatorFor } from '../src/index.ts';
import { ChatView } from '../src/ChatView.tsx';
import { RecordsView } from '../src/RecordsView.tsx';
import { SessionHeader } from '../src/SessionHeader.tsx';
import { TradeView } from '../src/TradeView.tsx';
import { ViewTabs } from '../src/ViewTabs.tsx';
import { sessionView } from './helpers.ts';

/*
 * 中英文各渲染一次，钉住「界面文案跟着 t 变」，而不是只钉中文。
 * 业务数据（会话标题、审批理由）来自 fixture，不属于界面文案，不做断言。
 */
describe('executor session UI 的双语', () => {
  test('视图页签与对话密度菜单', () => {
    const en = renderToStaticMarkup(
      <ViewTabs t={translatorFor('en')} active="chat" chatMode="balanced" onView={() => {}} onChatMode={() => {}} />,
    );
    for (const label of ['Chat', 'Trajectory', 'Trading', 'Order history', 'Fill history']) expect(en).toContain(label);
    expect(en).not.toContain('对话');
    expect(en).toContain('Chat display mode');

    const zh = renderToStaticMarkup(
      <ViewTabs t={translatorFor('zh')} active="chat" chatMode="balanced" onView={() => {}} onChatMode={() => {}} />,
    );
    expect(zh).toContain('交易详情');
  });

  test('交易详情的 KPI 与权益曲线占位', () => {
    const en = renderToStaticMarkup(<TradeView t={translatorFor('en')} view={sessionView()} />);
    expect(en).toContain('Portfolio equity');
    expect(en).toContain('Unrealized PnL');
    expect(en).toContain('Waiting for the equity series');
    expect(en).not.toContain('组合权益');

    const zh = renderToStaticMarkup(<TradeView t={translatorFor('zh')} view={sessionView()} />);
    expect(zh).toContain('组合权益');
    expect(zh).toContain('等待权益序列数据');
  });

  test('会话状态徽标与账户筛选', () => {
    const view = sessionView();
    const ui = createSessionUiState({
      executorIds: view.executors.map((entry) => entry.executorId),
      accountIds: view.accounts.map((entry) => entry.accountId),
    });
    const en = renderToStaticMarkup(<SessionHeader t={translatorFor('en')} view={view} onBack={() => {}} />);
    expect(en).toContain('No agent');
    expect(en).toContain('Copy session summary');
    expect(en).toContain('title="Back"');
    expect(en).not.toContain('已连接到当前会话');
  });
});

describe('对话与记录页的双语', () => {
  test('对话页的系统通知、字段名与折叠提示', () => {
    const en = renderToStaticMarkup(
      <ChatView t={translatorFor('en')} view={sessionView()} mode="balanced" onMode={() => {}} />,
    );
    expect(en).toContain('Executor session started');
    expect(en).toContain('Pending approval');
    expect(en).not.toContain('执行会话运行中');

    const zh = renderToStaticMarkup(
      <ChatView t={translatorFor('zh')} view={sessionView()} mode="balanced" onMode={() => {}} />,
    );
    expect(zh).toContain('执行会话已启动');
  });

  test('订单历史的表头、筛选器与行文案', () => {
    const view = sessionView();
    const en = renderToStaticMarkup(
      <RecordsView t={translatorFor('en')} view={view} kind="orders" filters={{}} onFilters={() => {}} />,
    );
    expect(en).toContain('Order history');
    expect(en).toContain('Status');
    expect(en).toContain('Buy');
    expect(en).not.toContain('订单历史');

    const zh = renderToStaticMarkup(
      <RecordsView t={translatorFor('zh')} view={view} kind="orders" filters={{}} onFilters={() => {}} />,
    );
    expect(zh).toContain('订单历史');
    expect(zh).toContain('方向');
  });
});
