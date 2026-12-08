import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { SessionHeader } from '../src/SessionHeader.tsx';
import { ViewTabs } from '../src/ViewTabs.tsx';
import { account, flush, mount, sessionView } from './helpers.ts';

it('renders five tabs without counts and keeps the chat text separate from the chevron', async () => {
  const html = renderToStaticMarkup(<ViewTabs active="chat" chatMode="balanced" onView={() => {}} onChatMode={() => {}} />);
  for (const label of ['对话', '轨迹', '交易详情', '订单历史', '成交历史']) expect(html).toContain(label);
  expect(html).not.toMatch(/对话\s*(·\s*)?\d/);
  expect(html).toContain('data-chat-trigger');
  expect(html).toContain('data-chat-mode-trigger');
  // 没有宿主动作时，不渲染空 More；插件页签本身直接进 tablist。
  expect(html).not.toContain('data-more-trigger');

  const onView = vi.fn();
  const onBrowsePlugins = vi.fn();
  const onCreatePlugin = vi.fn();
  const view = mount(<ViewTabs active="chat" chatMode="balanced" onView={onView} onChatMode={() => {}} onBrowsePlugins={onBrowsePlugins} onCreatePlugin={onCreatePlugin} />);
  await flush(() => { (view.query('[data-chat-trigger]') as HTMLButtonElement).click(); });
  expect(onView).toHaveBeenCalledWith('chat');
  expect(view.query('[data-chat-mode-menu]')).toBeNull();
  await flush(() => { (view.query('[data-chat-mode-trigger]') as HTMLButtonElement).click(); });
  expect(onView).toHaveBeenCalledTimes(1);
  expect(view.query('[data-chat-mode-menu]')).not.toBeNull();
  expect(view.queryAll('[data-chat-mode-option]')).toHaveLength(3);
  await flush(() => { (view.query('[data-more-trigger]') as HTMLButtonElement).click(); });
  const menu = view.query('[data-more-menu]') as HTMLElement;
  expect(menu).not.toBeNull();
  expect(menu.textContent).toContain('浏览更多插件');
  expect(menu.textContent).toContain('创建你的插件');
  const rows = [...menu.querySelectorAll('[role="menuitem"]')];
  await flush(() => { (rows[0] as HTMLButtonElement).click(); });
  expect(onBrowsePlugins).toHaveBeenCalledTimes(1);
  expect(onCreatePlugin).not.toHaveBeenCalled();
  expect(view.query('[data-more-menu]')).toBeNull();
  await flush(() => { (view.query('[data-more-trigger]') as HTMLButtonElement).click(); });
  const rowsAgain = [...(view.query('[data-more-menu]') as HTMLElement).querySelectorAll('[role="menuitem"]')];
  await flush(() => { (rowsAgain[rowsAgain.length - 1] as HTMLButtonElement).click(); });
  expect(onCreatePlugin).toHaveBeenCalledTimes(1);
});

it('offers the collapse timing next to the density modes', async () => {
  const onCollapseTiming = vi.fn();
  const view = mount(<ViewTabs active="chat" chatMode="balanced" collapseTiming="next-input" onView={() => {}} onChatMode={() => {}} onCollapseTiming={onCollapseTiming} />);
  await flush(() => { (view.query('[data-chat-mode-trigger]') as HTMLButtonElement).click(); });
  expect(view.queryAll('[data-chat-collapse-option]')).toHaveLength(2);
  expect(view.query('[data-chat-collapse-option="next-input"]')!.getAttribute('aria-checked')).toBe('true');
  expect(view.query('[data-chat-collapse-option="completion"]')!.getAttribute('aria-checked')).toBe('false');
  await flush(() => { (view.query('[data-chat-collapse-option="completion"]') as HTMLButtonElement).click(); });
  expect(onCollapseTiming).toHaveBeenCalledWith('completion');
  view.unmount();
});

it('copies a digest and downloads the current view', async () => {
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const createObjectURL = vi.fn(() => 'blob:preview');
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
  const view = sessionView();
  const header = mount(<SessionHeader view={view} />);
  await flush(() => { (header.query('[data-header-action="copy"]') as HTMLButtonElement).click(); });
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(String(writeText.mock.calls[0]![0])).toContain('多市场组合');
  expect(String(writeText.mock.calls[0]![0])).toContain('Binance');
  expect(String(writeText.mock.calls[0]![0])).toContain('## 对话');
  await flush(() => { (header.query('[data-header-action="download"]') as HTMLButtonElement).click(); });
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  header.unmount();
});

it('renders the title, accounts, and a status badge without a session summary line', () => {
  const view = sessionView();
  const html = renderToStaticMarkup(<SessionHeader view={view} />);
  expect(html).toContain('多市场组合');
  expect(html).toContain('未连接');
  expect(html).not.toContain('运行中');
  expect(html).not.toContain('data-session-agent-link');
  expect(html).not.toContain('data-account-filter');
  expect(html).toContain('data-header-action="copy"');
  expect(html).toContain('data-header-action="download"');
  expect(html).toContain('<h1');
  expect(html).not.toContain('时钟运行中');
  expect(html).not.toContain('根 bar');
  expect(html).not.toContain('合并');
});

it('opens the linked agent session from the status badge', async () => {
  const view = sessionView();
  const linked = { ...view, link: { status: 'linked' as const, sessionIds: ['agent-1'] } };
  const onOpenAgentSession = vi.fn();
  const tree = mount(
    <SessionHeader
      view={linked}
      onOpenAgentSession={onOpenAgentSession}
    />,
  );
  expect(tree.query('[data-session-agent-link]')?.textContent).toContain('已连接');
  await flush(() => { (tree.query('[data-session-agent-link]') as HTMLButtonElement).click(); });
  expect(onOpenAgentSession).toHaveBeenCalledWith('agent-1');
  tree.unmount();
});

it('jumps to the linked session only when it is not the current one', async () => {
  const view = sessionView();
  const linked = { ...view, link: { status: 'linked' as const, sessionIds: ['agent-1'] } };
  const onOpenAgentSession = vi.fn();
  const tree = mount(
    <SessionHeader view={linked} currentSessionId="agent-1" onOpenAgentSession={onOpenAgentSession} />,
  );
  // 当前会话就是唯一连接：徽标只报状态，不做一次「跳到原地」。
  expect(tree.query('[data-session-agent-current="agent-1"]')).not.toBeNull();
  expect(tree.query('[data-session-agent-link]')).toBeNull();
  expect(tree.query('[data-session-agent-current]')?.getAttribute('title')).toContain('当前 Agent 会话');
  tree.unmount();

  const other = mount(
    <SessionHeader view={linked} currentSessionId="agent-9" onOpenAgentSession={onOpenAgentSession} />,
  );
  await flush(() => { (other.query('[data-session-agent-link="agent-1"]') as HTMLButtonElement).click(); });
  expect(onOpenAgentSession).toHaveBeenCalledWith('agent-1');
  other.unmount();
});

it('lists every linked agent session with status and jumps to the chosen one', async () => {
  const view = sessionView();
  const linked = { ...view, link: { status: 'linked' as const, sessionIds: ['agent-1', 'agent-2'] } };
  const onOpenAgentSession = vi.fn();
  const now = Date.now();
  const tree = mount(
    <SessionHeader
      view={linked}
      currentSessionId="agent-1"
      onOpenAgentSession={onOpenAgentSession}
      agentSessions={[
        { sessionId: 'agent-1', title: '主策略会话', running: true, updatedAt: now - 2 * 60_000 },
        { sessionId: 'agent-2', title: '研究会话', running: false, updatedAt: now - 3 * 60 * 60_000 },
      ]}
    />,
  );
  const trigger = tree.query('[data-session-agent-menu]') as HTMLButtonElement;
  expect(trigger.textContent).toContain('已连接 · 2');
  await flush(() => { trigger.click(); });

  const rows = [...document.body.querySelectorAll('[data-session-agent-row]')];
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain('主策略会话');
  expect(rows[0]?.textContent).toContain('当前会话');
  expect(rows[0]?.textContent).toContain('运行中');
  expect(rows[0]?.textContent).toContain('2 分钟前');
  expect(rows[1]?.textContent).toContain('研究会话');
  expect(rows[1]?.textContent).toContain('空闲');
  expect(rows[1]?.textContent).toContain('3 小时前');

  // 点当前会话：菜单关掉，不切会话。
  const buttons = [...document.body.querySelectorAll('[role="menuitem"]')] as HTMLButtonElement[];
  await flush(() => { buttons[0]!.click(); });
  expect(onOpenAgentSession).not.toHaveBeenCalled();
  expect(document.body.querySelector('[data-session-agent-row]')).toBeNull();

  await flush(() => { trigger.click(); });
  const reopened = [...document.body.querySelectorAll('[role="menuitem"]')] as HTMLButtonElement[];
  await flush(() => { reopened[1]!.click(); });
  expect(onOpenAgentSession).toHaveBeenCalledWith('agent-2');
  tree.unmount();
});

it('opens the linked-session menu on hover', async () => {
  const view = sessionView();
  const linked = { ...view, link: { status: 'linked' as const, sessionIds: ['agent-1', 'agent-2'] } };
  const tree = mount(<SessionHeader view={linked} onOpenAgentSession={() => {}} />);
  const trigger = tree.query('[data-session-agent-menu]') as HTMLButtonElement;
  expect(document.body.querySelector('[data-session-agent-row]')).toBeNull();
  await flush(async () => {
    trigger.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 220));
  });
  expect(document.body.querySelectorAll('[data-session-agent-row]')).toHaveLength(2);
  // 悬停开着的菜单上点一下只把它钉住；再点一下才关。
  await flush(() => { trigger.click(); });
  expect(document.body.querySelectorAll('[data-session-agent-row]')).toHaveLength(2);
  await flush(() => { trigger.click(); });
  expect(document.body.querySelector('[data-session-agent-row]')).toBeNull();
  tree.unmount();
});

it('does not make broken or none status clickable', () => {
  const view = sessionView();
  for (const [status, text] of [
    ['broken', '已断开'],
    ['none', '未连接'],
  ] as const) {
    const linked = { ...view, link: { status } };
    const html = renderToStaticMarkup(<SessionHeader view={linked} onOpenAgentSession={() => {}} />);
    expect(html).toContain(text);
    expect(html).not.toContain('data-session-agent-link');
  }
});

it('keeps the linked status button pointer affordance and icon', () => {
  const view = sessionView();
  const linked = { ...view, status: 'stopped' as const, link: { status: 'linked' as const, sessionIds: ['agent-1'] } };
  const html = renderToStaticMarkup(<SessionHeader view={linked} onOpenAgentSession={() => {}} />);
  expect(html).toContain('已连接');
  expect(html).not.toContain('已暂停');
  expect(html).toContain('dsh-invest-executor-session-status-link');
  expect(html).toContain('data-session-agent-link="agent-1"');
  expect(html).toContain('<svg');
});

it('offers join at the title tail only when the current session is not linked', async () => {
  const view = sessionView();
  const linked = { ...view, link: { status: 'linked' as const, sessionIds: ['agent-1'] } };
  const onJoinAgentSession = vi.fn();
  const tree = mount(
    <SessionHeader view={linked} currentSessionId="agent-2" onJoinAgentSession={onJoinAgentSession} />,
  );
  const join = tree.query('[data-session-agent-join]') as HTMLButtonElement;
  expect(join).not.toBeNull();
  expect(join.textContent).toContain('加入');
  await flush(() => { join.click(); });
  expect(onJoinAgentSession).toHaveBeenCalledTimes(1);
  tree.unmount();

  const linkedHere = mount(
    <SessionHeader view={linked} currentSessionId="agent-1" onJoinAgentSession={onJoinAgentSession} />,
  );
  expect(linkedHere.query('[data-session-agent-join]')).toBeNull();
  linkedHere.unmount();

  const joining = mount(
    <SessionHeader view={linked} currentSessionId="agent-2" onJoinAgentSession={onJoinAgentSession} joining />,
  );
  const busy = joining.query('[data-session-agent-join]') as HTMLButtonElement;
  expect(busy.disabled).toBe(true);
  expect(busy.textContent).toContain('加入中');
  joining.unmount();
});
