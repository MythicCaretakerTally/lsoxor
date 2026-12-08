// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Token Plan 的登录表单:用户名/密码、两步验证、Turnstile 与浏览器 OAuth。
 *
 * 只画表单本身,不包 `Modal` —— 详情页把它放进登录弹窗,首页账号面板把它放进
 * 首页的账号弹窗。注册只在站点完成,底部给「在网页注册」。
 *
 * @module dsh-invest-ai/client/components/login-form
 */

import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { ExternalLink, Eye, EyeOff, LogIn } from 'lucide-react';
import type { AiStatus, AiTurnstileChallenge } from '../../shared/wire.ts';
import { failureText } from '../format.ts';
import type { Translate } from '../i18n.ts';
import type { LoginResult, TokenPlanStore } from '../store.ts';

/** 登录表单 props。 */
export interface LoginFormProps {
  readonly t: Translate;
  readonly status: AiStatus;
  readonly store: TokenPlanStore;
  /** 登录完成(拿到已登录快照)后调用;首页用它关掉账号弹窗。 */
  readonly onSignedIn?: () => void;
  /** 弹窗关闭时清临时状态;独立面板恒为 true。 */
  readonly open?: boolean;
}

/** 登录结果 → 表单状态。 */
function applyLoginResult(
  result: LoginResult,
  setError: (code: string | undefined) => void,
  setTwoFactor: (value: { flowToken: string; methods: readonly string[] } | null) => void,
  setTurnstile: (value: AiTurnstileChallenge | null) => void,
  store: TokenPlanStore,
  onSignedIn?: () => void,
): void {
  if (!result.ok) {
    setError(result.code);
    return;
  }
  if ('turnstile' in result) {
    setTurnstile(result.turnstile);
    return;
  }
  if ('twoFactor' in result) {
    setTwoFactor(result.twoFactor);
    return;
  }
  setError(undefined);
  setTwoFactor(null);
  setTurnstile(null);
  void store.loadModels();
  onSignedIn?.();
}

/**
 * 登录表单。
 * @param props - 翻译、状态、store 与关闭回调。
 * @returns 表单。
 */
export function LoginForm(props: LoginFormProps): ReactElement {
  const { t, status, store, onSignedIn, open = true } = props;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [twoFactor, setTwoFactor] = useState<{ flowToken: string; methods: readonly string[] } | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [oauth, setOauth] = useState<{ state: string; url: string } | null>(null);
  const [turnstile, setTurnstile] = useState<AiTurnstileChallenge | null>(null);
  const startedAt = useRef(0);

  // 每次重新打开都清掉上一次的临时状态;用户名保留,密码在关闭时清空。
  useEffect(() => {
    if (!open) {
      setOauth(null);
      setTwoFactor(null);
      setPassword('');
      setTwoFactorCode('');
      setError(undefined);
      setShowPassword(false);
      return;
    }
    setError(undefined);
    setTwoFactor(null);
    setOauth(null);
    setTurnstile(null);
    setShowPassword(false);
  }, [open]);

  // 关掉弹窗时取消还在等的挑战;回调服务器随即关闭。
  useEffect(() => {
    if (open || turnstile === null) return;
    void store.turnstileCancel(turnstile.state);
    setTurnstile(null);
  }, [open, turnstile, store]);

  // 挑战页回调后轮询结果;拿到 status/2FA/错误就收尾。
  useEffect(() => {
    if (turnstile === null) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async (): Promise<void> => {
      if (stopped) return;
      const poll = await store.turnstilePoll(turnstile.state);
      if (stopped) return;
      if (poll === undefined) {
        setError('network');
        setTurnstile(null);
        return;
      }
      if (poll.status === 'pending') {
        timer = setTimeout(() => { void tick(); }, 1_000);
        return;
      }
      if (poll.status === 'expired') {
        setError('turnstile');
        setTurnstile(null);
        return;
      }
      if (poll.status === 'error') {
        setError(poll.code);
        setTurnstile(null);
        return;
      }
      setTurnstile(null);
      applyLoginResult(store.applyTurnstile(poll.result), setError, setTwoFactor, setTurnstile, store, onSignedIn);
    };
    timer = setTimeout(() => { void tick(); }, 800);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [turnstile, store, onSignedIn]);

  useEffect(() => {
    if (oauth === null) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    startedAt.current = Date.now();
    const poll = async (): Promise<void> => {
      if (stopped) return;
      if (Date.now() - startedAt.current > 5 * 60_000) {
        setError('oauth-failed');
        setOauth(null);
        return;
      }
      const result = await store.oauthPoll(oauth.state);
      if (stopped) return;
      if (result === undefined) {
        timer = setTimeout(() => { void poll(); }, 1_500);
        return;
      }
      if (result.status === 'pending') {
        timer = setTimeout(() => { void poll(); }, 1_000);
        return;
      }
      if (result.status === 'done') {
        setOauth(null);
        await store.refresh(true);
        if (store.getSnapshot().value.loggedIn) onSignedIn?.();
        return;
      }
      setError(result.code ?? 'oauth-failed');
      setOauth(null);
    };
    timer = setTimeout(() => { void poll(); }, 800);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [oauth, store, onSignedIn]);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    if (twoFactor !== null) {
      if (twoFactorCode.trim() === '') {
        setBusy(false);
        setError('bad-args');
        return;
      }
      const result = await store.login2fa(twoFactor.flowToken, twoFactorCode);
      setBusy(false);
      applyLoginResult(result, setError, setTwoFactor, setTurnstile, store, onSignedIn);
      return;
    }
    if (username.trim() === '' || password === '') {
      setBusy(false);
      setError('bad-args');
      return;
    }
    const result = await store.login(username, password);
    setBusy(false);
    applyLoginResult(result, setError, setTwoFactor, setTurnstile, store, onSignedIn);
  };

  const startOauth = async (provider: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const result = await store.oauthStart(provider);
    setBusy(false);
    if (!result.ok || result.value === undefined) {
      setError(result.code ?? 'oauth-failed');
      return;
    }
    if (result.value.opened === false && result.value.url !== '') {
      try {
        window.open(result.value.url, '_blank', 'noopener');
      } catch {
        /* 被拦截时下面的链接仍可用 */
      }
    }
    setOauth({ state: result.value.state, url: result.value.url });
  };

  const site = status.endpoints.siteUrl;
  const webRegister = site === '' ? undefined : `${site}/sign-up`;
  const isLogin = twoFactor === null;

  return (
    <div className="dsh-invest-ai-dialog-body" data-testid="token-plan-auth">
      {turnstile !== null
        ? (
          <div className="dsh-invest-ai-turnstile" data-testid="token-plan-turnstile">
            <p className="dsh-invest-ai-note" role="status">{t('login.turnstileWaiting')}</p>
            <a
              className="dsh-invest-ai-button primary dsh-invest-ai-turnstile-open"
              href={turnstile.url}
              target="_blank"
              rel="noreferrer"
              data-testid="token-plan-turnstile-open"
            >
              {t('login.turnstileOpen')}
              <ExternalLink size={12} strokeWidth={1.7} aria-hidden="true" />
            </a>
            <button
              type="button"
              className="dsh-invest-ai-text-button"
              onClick={() => { void store.turnstileCancel(turnstile.state); setTurnstile(null); }}
            >
              {t('login.turnstileCancel')}
            </button>
          </div>
        )
        : twoFactor === null
        ? (
          <form onSubmit={(event) => { void submit(event); }}>
            <div className="dsh-invest-ai-field">
              <label htmlFor="dsh-invest-ai-username">{t('login.username')}</label>
              <input
                id="dsh-invest-ai-username"
                className="dsh-invest-ai-input"
                type="text"
                autoComplete="username"
                data-modal-autofocus
                value={username}
                onChange={(event) => { setUsername(event.target.value); }}
              />
            </div>
            <div className="dsh-invest-ai-field">
              <label htmlFor="dsh-invest-ai-password">{t('login.password')}</label>
              <div className="dsh-invest-ai-password">
                <input
                  id="dsh-invest-ai-password"
                  className="dsh-invest-ai-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => { setPassword(event.target.value); }}
                />
                <button
                  type="button"
                  className="dsh-invest-ai-password-toggle"
                  aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                  title={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                  onClick={() => { setShowPassword((visible) => !visible); }}
                >
                  {showPassword
                    ? <EyeOff size={15} strokeWidth={1.7} aria-hidden="true" />
                    : <Eye size={15} strokeWidth={1.7} aria-hidden="true" />}
                </button>
              </div>
            </div>
            <button type="submit" className="dsh-invest-ai-button primary dsh-invest-ai-dialog-submit" disabled={busy} aria-busy={busy}>
              {busy ? t('login.busy') : t('login.submit')}
            </button>
          </form>
        )
        : (
          <form onSubmit={(event) => { void submit(event); }}>
            <p className="dsh-invest-ai-note" role="status">{t('login.twoFactor')}</p>
            <div className="dsh-invest-ai-field">
              <label htmlFor="dsh-invest-ai-2fa">{t('login.code')}</label>
              <input
                id="dsh-invest-ai-2fa"
                className="dsh-invest-ai-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                data-modal-autofocus
                value={twoFactorCode}
                onChange={(event) => { setTwoFactorCode(event.target.value); }}
              />
            </div>
            <button type="submit" className="dsh-invest-ai-button primary dsh-invest-ai-dialog-submit" disabled={busy} aria-busy={busy}>
              {busy ? t('login.busy') : t('login.twoFactorSubmit')}
            </button>
          </form>
        )}
      {error === undefined ? null : <p className="dsh-invest-ai-error" role="alert">{failureText(t, error)}</p>}
      {isLogin && turnstile === null && status.oauth.length > 0
        ? (
          <div className="dsh-invest-ai-dialog-alt">
            <span className="dsh-invest-ai-dialog-or">{t('login.or')}</span>
            <div className="dsh-invest-ai-oauth">
              {status.oauth.map((provider) => (
                <button key={provider} type="button" className="dsh-invest-ai-button" disabled={busy} onClick={() => { void startOauth(provider); }}>
                  <LogIn size={13} strokeWidth={1.7} aria-hidden="true" />
                  {t('login.oauth')} · {provider}
                </button>
              ))}
            </div>
          </div>
        )
        : null}
      {isLogin && turnstile === null && webRegister !== undefined
        ? (
          <div className="dsh-invest-ai-dialog-register">
            <p>
              {t('login.noAccount')}{' '}
              <a className="dsh-invest-ai-link" data-testid="token-plan-dialog-web-register" href={webRegister} target="_blank" rel="noreferrer">
                {t('login.webRegister')}
                <ExternalLink size={12} strokeWidth={1.7} aria-hidden="true" />
              </a>
            </p>
          </div>
        )
        : null}
      {oauth === null
        ? null
        : (
          <p className="dsh-invest-ai-note" role="status">
            {t('login.oauthPending')}
            {oauth.url === '' ? null : <a className="dsh-invest-ai-link" href={oauth.url} target="_blank" rel="noreferrer">{t('login.oauth')}</a>}
          </p>
        )}
    </div>
  );
}
