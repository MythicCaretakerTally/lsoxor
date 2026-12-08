/**
 * 执行会话 surface 的本地错误边界。
 *
 * 宿主的面板边界只显示 “This panel failed to render”，不保留组件栈；这里先接住，
 * 把 error + componentStack 打到 console 并给出可读错误态，避免整块投资面板白屏。
 *
 * 兜底界面与页面其它失败同一套形状：宿主 `Modal` 报原因，页内留「重试」。整页
 * 盖在工作台上，所以退出口必须一直点得到 —— 重试三次都失败的渲染错误、或者标题行
 * 之外的区域坏掉时，用户还能退回策略页，而不是被困在一张覆盖整块工作台的错误页上。
 */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ExecutorSessionErrorDialog } from './components/executor-session-error-dialog.tsx';
import { reportToHost } from './diagnostics.ts';
import { fallbackTranslate, type Translate } from './i18n.ts';

interface Props {
  readonly children?: ReactNode;
  /** 当前语言的翻译函数；缺省用英文回退（与页面其它位置一致）。 */
  readonly t?: Translate;
  /** 退栈；缺省不画退出口（单测里直接挂载边界时没有页面栈）。 */
  readonly onLeave?: (() => void) | undefined;
  /**
   * 回首页。整页盖着工作台，重试也救不回来时它是比退栈更确定的落点：
   * 清空页面栈再切回导航的第一页，不依赖上一页还能不能画。
   */
  readonly onHome?: (() => void) | undefined;
}
interface State {
  readonly error: Error | null;
  /** 用户关掉弹窗之后只留页内兜底；下一次抛错会重新弹。 */
  readonly dismissed: boolean;
}

export class ExecutorSessionBoundary extends Component<Props, State> {
  override state: State = { error: null, dismissed: false };

  static getDerivedStateFromError(error: Error): State { return { error, dismissed: false }; }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[dsh-invest] executor session render failed:', error, info.componentStack);
    // 生产构建只给得出 React 的数字错误码；组件栈是定位到具体区块的唯一线索。
    reportToHost('ui.executor-session.render-error', {
      message: error.message,
      componentStack: info.componentStack ?? '',
    });
  }

  private readonly retry = (): void => { this.setState({ error: null, dismissed: false }); };

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children ?? null;
    const t = this.props.t ?? fallbackTranslate;
    const onHome = this.props.onHome;
    const onLeave = onHome === undefined ? this.props.onLeave : undefined;
    const exit = onHome ?? onLeave;
    const exitLabel = onHome === undefined ? t('back') : t('error.backHome');
    const title = t('executor.page.renderFailedTitle');
    return (
      <div className="dsh-invest-executor-session-error" data-session-render-error>
        <div className="dsh-invest-executor-session-error-card">
          <h2 className="dsh-invest-executor-session-error-title">{title}</h2>
          <p className="dsh-invest-executor-session-error-message">{error.message}</p>
          <div className="dsh-invest-executor-session-error-actions">
            <Button variant="primary" onClick={this.retry}>{t('retry')}</Button>
            {exit === undefined ? null : (
              <Button
                variant="ghost"
                {...(onHome === undefined ? { 'data-executor-session-error-back': '' } : { 'data-executor-session-error-home': '' })}
                onClick={exit}
              >
                {exitLabel}
              </Button>
            )}
          </div>
        </div>
        {this.state.dismissed ? null : (
          <ExecutorSessionErrorDialog
            t={t}
            title={title}
            message={error.message}
            onClose={() => { this.setState({ dismissed: true }); }}
            onRetry={this.retry}
            {...(exit === undefined ? {} : onHome === undefined ? { onLeave: exit } : { onHome: exit })}
          />
        )}
      </div>
    );
  }
}
