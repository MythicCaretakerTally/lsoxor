/**
 * 面板的错误边界。
 *
 * 为什么需要它:宿主自己的边界在面板抛错时只留下一个**空占位** —— 用户看到的
 * 是一块白,没有任何线索,也没有任何恢复手段。这个边界给出「发生了什么 +
 * 重试」,而重试是真的重挂子树(`setState({error: null})` 会让 React 重新渲染
 * children),不是刷新页面。
 *
 * 阶段模型是静态数据,所以渲染失败一定是代码/宿主契约的问题,不是数据的问题 ——
 * 这也正是「重试通常就能恢复」成立的原因(典型成因是某一帧上服务尚未就位)。
 * @module dsh-invest/client/components/error-boundary
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';
import type { Translate } from '../i18n.ts';

/** 错误边界的入参。 */
export interface InvestErrorBoundaryProps {
  /** 翻译函数(边界自身的文案也要跟随语言)。 */
  t: Translate;
  /** 受保护的面板内容。`createElement` 的重载要求它在 props 类型里可出现,故为可选。 */
  children?: ReactNode;
  /** 标题；缺省用面板级文案。页面栈用它区分「一页」与「一块」。 */
  title?: string;
  /** 正文；传 `null` 不画（页面级兜底只留原因与动作）。 */
  body?: string | null;
  /** 页面栈的返回出口；缺省不画。 */
  onBack?: () => void;
  /** 回首页；缺省不画。 */
  onHome?: () => void;
}

/** 错误边界的状态。 */
interface InvestErrorBoundaryState {
  error: Error | null;
}

/**
 * 捕获子树渲染异常并给出可重试的兜底界面。
 */
export class InvestErrorBoundary extends Component<InvestErrorBoundaryProps, InvestErrorBoundaryState> {
  override state: InvestErrorBoundaryState = { error: null };

  /**
   * React 的静态派生契约:把异常变成状态,从而在**同一次**提交里画出兜底界面。
   * @param error - 子树抛出的异常。
   * @returns 新的状态。
   */
  static getDerivedStateFromError(error: Error): InvestErrorBoundaryState {
    return { error };
  }

  /**
   * 把现场留在控制台:兜底界面给用户看,这里给下一个修它的人看。
   * @param error - 抛出的异常。
   * @param info - React 附带的组件栈。
   */
  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[dsh-invest] 面板渲染失败:', error, info.componentStack);
  }

  /** 清掉错误状态,让 React 重挂子树。 */
  private readonly retry = (): void => {
    this.setState({ error: null });
  };

  /**
   * @returns 正常时的 children,或兜底界面。
   */
  override render(): ReactNode {
    const { error } = this.state;
    const { t, children, title, body, onBack, onHome } = this.props;
    if (error === null) return children ?? null;
    return (
      <div className="dsh-invest-root dsh-invest-error" role="alert">
        <h2 className="dsh-invest-title">{title ?? t('error.title')}</h2>
        {body === null ? null : <p className="dsh-invest-error-body">{body ?? t('error.body')}</p>}
        <pre className="dsh-invest-error-detail">{error.message}</pre>
        <div className="dsh-invest-error-actions">
          <button type="button" className="dsh-invest-retry" onClick={this.retry}>
            {t('error.retry')}
          </button>
          {onBack === undefined ? null : (
            <button type="button" className="dsh-invest-retry" data-variant="secondary" data-page-error-back onClick={onBack}>
              {t('back')}
            </button>
          )}
          {onHome === undefined ? null : (
            <button type="button" className="dsh-invest-retry" data-variant="secondary" data-page-error-home onClick={onHome}>
              {t('error.backHome')}
            </button>
          )}
        </div>
      </div>
    );
  }
}
