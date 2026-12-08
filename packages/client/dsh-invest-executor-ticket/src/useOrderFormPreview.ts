// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { OrderForm, OrderFormPreview, OrderFormPreviewRequest } from 'dsh-invest-executor-api';
import { useEffect, useRef, useState } from 'react';
import { orderFormPreviewRequest, type OrderFormDraft } from './order-form.ts';

export interface OrderFormPreviewInput {
  readonly form: OrderForm;
  readonly draft: OrderFormDraft;
  readonly accountId: string;
  readonly referencePrice?: number;
  readonly load?: (request: OrderFormPreviewRequest) => Promise<OrderFormPreview | null>;
}

/**
 * 草稿变化后 300 毫秒触发一次预览；本地校验不通过时不发请求。
 *
 * 参考价只读最新值，不进 effect 依赖：行情每跳一次不该重置防抖计时。
 */
export function useOrderFormPreview(input: OrderFormPreviewInput): OrderFormPreview | null {
  const { form, draft, accountId } = input;
  const [preview, setPreview] = useState<OrderFormPreview | null>(null);
  const referenceRef = useRef(input.referencePrice);
  referenceRef.current = input.referencePrice;
  const loadRef = useRef(input.load);
  useEffect(() => { loadRef.current = input.load; }, [input.load]);
  useEffect(() => {
    const load = loadRef.current;
    if (load === undefined) {
      setPreview(null);
      return undefined;
    }
    const reference = referenceRef.current;
    const request = orderFormPreviewRequest(
      form,
      draft,
      accountId,
      reference === undefined ? {} : { referencePrice: reference },
    );
    if (request === undefined) {
      setPreview(null);
      return undefined;
    }
    let alive = true;
    const timer = setTimeout(() => {
      void load(request)
        .then((next) => { if (alive) setPreview(next); })
        .catch(() => { if (alive) setPreview(null); });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [form, draft, accountId]);
  return preview;
}
