// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「当前出口 IP」一小块：交易所申请 API Key 时要填进 IP 白名单的地址。
 *
 * 它是**宿主**的出口，不是浏览器的，所以只能问 host；探测目标写死在 host 侧
 * （`host/trading/egress.ts`），这里只决定「从哪出去」。同一个表单里换了出站代理，
 * 这个地址就会变，所以探测跟着 `egress` 走，而不是一次算完一直显示。
 *
 * 双栈主机（尤其挂本地代理之后）的 IPv4 与 IPv6 出口是两个地址，而交易所的白名单
 * 通常只收其中一族：**分开列出、分开复制**，不用一个「当前 IP」替用户猜。
 *
 * 失败不编 IP：只给一句可重试的说明。IP 探测依赖外部回显服务，失败是常态之一。
 *
 * @module dsh-invest/client/components/egress-ip
 */

import { useEffect, useState, type ReactElement } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { describeError } from '../../shared/errors.ts';
import type { EgressIp, EgressIpQuery, TradingApi } from '../trading-api.ts';
import type { Translate } from '../i18n.ts';

/** 入参。 */
export interface EgressIpRowProps {
  readonly t: Translate;
  /** 旧 host 没有 `egressIp` 时整块不渲染，而不是画一个永远失败的按钮。 */
  readonly api?: TradingApi;
  /** 这次连接会走的出站路径；缺省跟随全局代理。 */
  readonly egress?: EgressIpQuery;
}

/** 一个出口地址及其族。 */
interface Address {
  readonly family: 'ipv4' | 'ipv6';
  readonly ip: string;
}

/** 一块自己的状态机：探测中 / 有地址 / 失败 / 等专用代理地址。 */
type EgressState =
  | { readonly kind: 'probing' }
  | { readonly kind: 'done'; readonly addresses: readonly Address[] }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'pending' };

/** 复制按钮的短暂反馈；记住复制的是哪个地址，双栈时两行互不串。 */
type CopyState = { readonly ip: string; readonly ok: boolean } | undefined;

/** 专用代理地址是逐字输入的：停手后再探，免得每敲一个字符就出一次网。 */
const CUSTOM_PROXY_SETTLE_MS = 400;

/**
 * 把探测结果折成要显示的行。
 *
 * 新 host 会同时给 `ipv4` / `ipv6`；只有旧 host 才只剩一个 `ip`，那时按值的形状
 * 判族 —— 不按端点猜。
 */
function addressesOf(result: EgressIp): readonly Address[] {
  const addresses: Address[] = [];
  if (result.ipv4 !== undefined && result.ipv4 !== '') addresses.push({ family: 'ipv4', ip: result.ipv4 });
  if (result.ipv6 !== undefined && result.ipv6 !== '') addresses.push({ family: 'ipv6', ip: result.ipv6 });
  if (addresses.length > 0) return addresses;
  return [{ family: result.ip.includes(':') ? 'ipv6' : 'ipv4', ip: result.ip }];
}

/**
 * 当前出口 IP。
 * @param props - 见 {@link EgressIpRowProps}。
 * @returns 一小块探测结果；宿主没有这个能力时 null。
 */
export function EgressIpRow({ t, api, egress }: EgressIpRowProps): ReactElement | null {
  const mode = egress?.mode ?? 'global';
  const url = (egress?.url ?? '').trim();
  const probe = api?.egressIp;
  const [state, setState] = useState<EgressState>({ kind: 'probing' });
  const [copyState, setCopyState] = useState<CopyState>(undefined);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (probe === undefined) return undefined;
    if (mode === 'custom' && url === '') {
      setState({ kind: 'pending' });
      return undefined;
    }
    let cancelled = false;
    setState({ kind: 'probing' });
    setCopyState(undefined);
    const run = async (): Promise<void> => {
      try {
        const result = await probe(mode === 'custom' ? { mode, url } : { mode });
        if (!cancelled) setState({ kind: 'done', addresses: addressesOf(result) });
      } catch (failure) {
        if (!cancelled) setState({ kind: 'failed', message: describeError(failure) });
      }
    };
    const timer = mode === 'custom' ? setTimeout(() => { void run(); }, CUSTOM_PROXY_SETTLE_MS) : undefined;
    if (timer === undefined) void run();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [probe, mode, url, nonce]);

  useEffect(() => {
    if (copyState === undefined) return undefined;
    const timer = setTimeout(() => { setCopyState(undefined); }, 2000);
    return () => { clearTimeout(timer); };
  }, [copyState]);

  if (probe === undefined) return null;

  function copy(ip: string): void {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (clipboard === undefined) { setCopyState({ ip, ok: false }); return; }
    void clipboard.writeText(ip).then(
      () => { setCopyState({ ip, ok: true }); },
      () => { setCopyState({ ip, ok: false }); },
    );
  }

  function retry(): void {
    setNonce((current) => current + 1);
  }

  return (
    <div className="dsh-invest-connect-ip" data-testid="egress-ip" data-state={state.kind}>
      <div className="dsh-invest-connect-ip-head">
        <span className="dsh-invest-connect-section">{t('trading.connect.ipTitle')}</span>
        <button
          type="button"
          className="dsh-invest-connect-ip-refresh"
          aria-label={t('trading.connect.retry')}
          disabled={state.kind === 'probing'}
          onClick={retry}
        >
          <RefreshCw size={12} className={state.kind === 'probing' ? 'dsh-invest-exchange-spin' : undefined} aria-hidden="true" />
        </button>
      </div>
      {state.kind === 'probing' ? <p className="dsh-invest-connect-ip-note">{t('trading.connect.ipLoading')}</p> : null}
      {state.kind === 'pending' ? <p className="dsh-invest-connect-ip-note">{t('trading.connect.ipPending')}</p> : null}
      {state.kind === 'failed' ? (
        <p className="dsh-invest-connect-ip-note" role="status" title={state.message}>
          {t('trading.connect.ipUnavailable')}{' '}
          <button type="button" className="dsh-invest-connect-ip-link" onClick={retry}>{t('trading.connect.retry')}</button>
        </p>
      ) : null}
      {state.kind !== 'done' ? null : (
        <>
          {state.addresses.map((address) => {
            const family = address.family === 'ipv4' ? 'IPv4' : 'IPv6';
            const copied = copyState?.ip === address.ip && copyState.ok;
            const failed = copyState?.ip === address.ip && !copyState.ok;
            return (
              <div className="dsh-invest-connect-ip-row" key={address.family} data-family={address.family}>
                <span className="dsh-invest-connect-ip-family">{family}</span>
                <code data-testid={`egress-ip-${address.family}`}>{address.ip}</code>
                <button
                  type="button"
                  className="dsh-invest-connect-copy"
                  aria-label={t('trading.connect.copyAddress', { family })}
                  onClick={() => { copy(address.ip); }}
                >
                  {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  {copied
                    ? t('trading.connect.copied')
                    : failed ? t('trading.connect.copyFailed') : t('trading.connect.copyAddress', { family })}
                </button>
              </div>
            );
          })}
          <p className="dsh-invest-connect-ip-hint">{t('trading.connect.ipHint')}</p>
        </>
      )}
    </div>
  );
}
