// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 命中投递结果的展示：把每个目标的结果折成一个徽章文案与一句详情。
 *
 * 旧命中记录只有单值 `delivery / deliveryRef / deliveryError`，这里也按同一套
 * 徽章展示，避免历史记录变成空白。
 *
 * @module dsh-invest-schedule/client/delivery-view
 */

import type { DeliveryTargetResult } from '../shared/delivery.ts';
import type { Translate } from './i18n.ts';

/** 一条命中的投递视图。 */
export interface HitDeliveryView {
  readonly tone: 'ok' | 'warn' | 'bad' | 'muted';
  readonly label: string;
  /** 失败/跳过的具体原因；没有就不显示。 */
  readonly detail?: string;
}

interface HitLike {
  readonly deliveries?: readonly DeliveryTargetResult[];
  readonly delivery?: 'inbox' | 'host' | 'failed';
  readonly deliveryRef?: string;
  readonly deliveryError?: string;
}

/** 跳过/失败原因的展示文案。 */
export function deliveryReasonLabel(reason: string | undefined, t: Translate): string | undefined {
  if (reason === undefined || reason === '') return undefined;
  if (reason === 'archived') return t('delivery.reason.archived');
  if (reason === 'offline') return t('delivery.reason.offline');
  if (reason === 'flush') return t('delivery.reason.flush');
  return reason;
}

/**
 * 折出徽章。
 * @param hit - 新/旧命中记录。
 * @param t - 翻译。
 * @returns 徽章与详情。
 */
export function hitDeliveryView(hit: HitLike, t: Translate): HitDeliveryView {
  if (hit.deliveries !== undefined) {
    const results = hit.deliveries;
    if (results.length === 0) return { tone: 'muted', label: t('hits.delivery.recorded') };
    const failed = results.filter((one) => one.status === 'failed');
    const delivered = results.filter((one) => one.status === 'delivered');
    const skipped = results.filter((one) => one.status === 'skipped');
    if (failed.length > 0) {
      return {
        tone: 'bad',
        label: t('hits.delivery.failed'),
        detail: deliveryReasonLabel(failed[0]?.reason, t),
      };
    }
    if (delivered.length === 0) {
      return {
        tone: 'muted',
        label: t('hits.delivery.skipped'),
        detail: deliveryReasonLabel(skipped[0]?.reason, t),
      };
    }
    return {
      tone: 'ok',
      label: t('hits.delivery.delivered', { count: delivered.length }),
      ...(skipped.length > 0
        ? { detail: deliveryReasonLabel(skipped[0]?.reason, t) }
        : delivered[0]?.messageId === undefined ? {} : { detail: delivered[0].messageId }),
    };
  }
  if (hit.delivery === 'failed') {
    return { tone: 'bad', label: t('hits.delivery.failed'), ...(hit.deliveryError === undefined ? {} : { detail: hit.deliveryError }) };
  }
  if (hit.delivery === 'host') {
    return {
      tone: 'ok',
      label: t('hits.delivery.delivered', { count: 1 }),
      ...(hit.deliveryRef === undefined ? {} : { detail: hit.deliveryRef }),
    };
  }
  return { tone: 'muted', label: t('hits.delivery.recorded') };
}
