// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `dsh-invest-home:layout` —— 布局的**控制 dataset**。
 *
 * 浏览器订阅这条 dataset 读布局:核心的 hub 对 `control: true` 只走
 * provider 的 `subscribe`,不轮询、不缓存(0 地板 / 0 TTL),所以「别人改了布局」与
 * 「我自己保存成功」都靠同一条推送到达每个页面。
 *
 * 三条细节决定它能不能用:
 *
 * 1. **注册即首帧。** 读是异步的,但订阅一建立就把当前快照 emit 出去,页面不必等第一次
 *    变更(否则打开发现面会先空着,直到有人动一下布局)。
 * 2. **先挂监听再读。** 若先读后挂,读与挂之间发生的写会被漏掉;反过来只是可能多推一帧
 *    (读到的 revision 更旧、下一帧更新的覆盖它),不会丢。
 * 3. **读取串行化。** 连续变更会按顺序读、按顺序 emit,revision 不倒退;同一时刻只排一次
 *    读,狂点保存不会把 DB 读成风暴。
 *
 * @module dsh-invest-home/host/layout-dataset
 */

import type { DatasetProvider, DatasetReadContext, DatasetSubscription, DatasetSubscribeContext } from 'dsh-invest';
import type { HomeBoard } from '../shared/boards.ts';
import { DEFAULT_HOME_BOARD, homeBoardOf } from '../shared/boards.ts';
import type { HomeLayoutSnapshot, InvestHomeCardsService } from './registry.ts';

/** 控制 dataset 的 id:插件名下唯一,页面与 agent 都按它订阅。 */
export const LAYOUT_DATASET_ID = 'dsh-invest-home:layout';

/**
 * 一条订阅对应哪一个面。
 *
 * 面走 dataset 的 `params`(身份的一部分),所以发现页与热榜是两条独立订阅 ——
 * 热榜保存不会让发现页重读。认不出的 board 按发现页处理(旧客户端的语义)。
 */
function boardOf(params: Readonly<Record<string, unknown>> | undefined): HomeBoard {
  return homeBoardOf(params?.['board']) ?? DEFAULT_HOME_BOARD;
}

/** 造控制 dataset 的选项。 */
export interface CreateLayoutDatasetOptions {
  /** 读取失败的诊断出口;缺省静默。 */
  readonly warn?: (message: string) => void;
}

/**
 * 把卡片服务投影成布局控制 dataset。
 * @param service - 宿主卡片服务。
 * @param options - 诊断出口。
 * @returns 带 `read` 与 `subscribe` 的控制 provider(可直接 `ctx.invest.provideDataset`)。
 */
export function createLayoutDataset(
  service: InvestHomeCardsService,
  options: CreateLayoutDatasetOptions = {},
): DatasetProvider {
  const warn = options.warn ?? (() => {});
  return {
    id: LAYOUT_DATASET_ID,
    plugin: 'dsh-invest-home',
    title: { zh: '首页布局', en: 'Home layout' },
    description: {
      zh: '卡片的顺序、启停与跨度(params.board = discover);控制数据,随写路径推送',
      en: 'Card order, enabled state and spans (params.board = discover); control data pushed on every write',
    },
    params: {
      board: {
        type: 'string',
        title: 'Board',
        description: "discover(缺省 discover)",
      },
    },
    control: true,
    minIntervalMs: 0,
    cacheTtlMs: 0,

    async read(ctx: DatasetReadContext): Promise<HomeLayoutSnapshot> {
      return service.readLayout(boardOf(ctx.params));
    },

    subscribe(ctx: DatasetSubscribeContext, emit: (data: unknown) => void): DatasetSubscription {
      const board = boardOf(ctx.params);
      let stopped = false;
      /** 已排队一次读:同一时刻只排一次,连点保存不会把读排成一队。 */
      let queued = false;
      /** 读取链:保证 emit 顺序与 revision 单调,**不**并发读。 */
      let chain: Promise<void> = Promise.resolve();

      const pump = (): void => {
        if (stopped || queued) return;
        queued = true;
        chain = chain
          .then(async () => {
            queued = false;
            if (stopped) return;
            // 读失败(例如 DB 正在释放)没有错误通道可走:控制面由下一次变更或重连补齐,
            // 绝不能把异常抛成一串未处理的 rejection。
            const snapshot = await service.readLayout(board).catch((error: unknown) => {
              // 控制面没有错误通道,读失败只能记一笔诊断:否则界面会永远停在「正在同步布局」。
              warn(`home layout: 读取失败,已跳过这一帧(${error instanceof Error ? error.message : String(error)})`);
              return undefined;
            });
            if (stopped || snapshot === undefined) return;
            emit(snapshot);
          })
          .catch(() => {
            queued = false;
          });
      };

      // 先挂监听再起读(见文件头第 2 条);只对自己的面重读。
      const unsubscribe = service.subscribeLayout((changed) => {
        if (changed === board) pump();
      });
      const stop = (): void => {
        if (stopped) return;
        stopped = true;
        unsubscribe();
        ctx.signal.removeEventListener('abort', stop);
      };
      ctx.signal.addEventListener('abort', stop, { once: true });
      if (ctx.signal.aborted) {
        stop();
        return { stop };
      }
      pump();
      return { stop };
    },
  };
}
