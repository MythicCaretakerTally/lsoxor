/**
 * 工作区附件适配器：插件拿到 api，核心把它的 disposer 交给 Vela。
 * @module dsh-invest/client/chart/contributions/adapters/attachment
 */

import { describeError } from '../../../../shared/errors.ts';
import { domIdOf } from '../../../../shared/chart-contributions/ids.ts';
import type { ChartApi, ChartAttachmentContribution } from '../../../../shared/chart-contributions/types.ts';

/** Vela 的附件注册面。 */
export interface AttachmentSeam {
  registerWidgetAttachment(attachment: unknown): () => void;
}

/**
 * 注册一个附件。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyAttachment(
  contribution: ChartAttachmentContribution,
  deps: { seam: AttachmentSeam; apiFor(ctx: unknown): ChartApi; warn: (message: string) => void },
): () => void {
  const id = domIdOf(contribution.id);
  return deps.seam.registerWidgetAttachment({
    id,
    mount: (ctx: unknown): (() => void) => {
      try {
        const dispose = contribution.mount(deps.apiFor(ctx));
        return dispose === undefined ? () => {} : dispose;
      } catch (error) {
        deps.warn(`附件 ${id}: ${describeError(error)}`);
        return () => {};
      }
    },
  });
}
