// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Token Plan 详情页。
 *
 * 页面只读 store 的快照;登录、刷新、续期都调 store,不直接发请求。版式是一张
 * 对账单:账户行 → 余额 → 套餐 → 模型 → 凭据脚注。
 *
 * @module dsh-invest-ai/client/components/page
 */

import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import type { PageRenderProps } from 'dsh-invest/client/service';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowLeft, ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import type { AiPlan, AiStatus } from '../../shared/wire.ts';
import {
  boundTranslate,
  localeIdOf,
  type LocaleSource,
  type Translate,
} from '../i18n.ts';
import {
  effectiveRemaining,
  failureText,
  formatDate,
  formatPrice,
  formatQuota,
  formatRelative,
  formatUnitRate,
  subscriptionRatio,
} from '../format.ts';
import type { TokenPlanSnapshot, TokenPlanStore } from '../store.ts';
import { LoginForm } from './login-form.tsx';

/** 页面注入。 */
export interface TokenPlanPageInjected {
  readonly store: TokenPlanStore;
  readonly localeSource: LocaleSource;
}

/** 页面 props。 */
export type TokenPlanPageProps = PageRenderProps<unknown> & TokenPlanPageInjected;

/** 页面标题。 */
function titleOf(t: Translate): string {
  return t('page.title');
}

/** 头部:返回、标题、刷新/退出。 */
function Head(props: {
  readonly t: Translate;
  readonly back: () => void;
  readonly loggedIn: boolean;
  readonly siteUrl: string;
  readonly busy: boolean;
  readonly onRefresh: () => void;
  readonly onLogout: () => void;
}): ReactElement {
  const { t } = props;
  return (
    <header className="dsh-invest-ai-head">
      <button type="button" className="dsh-invest-ai-back" aria-label={t('page.back')} title={t('page.back')} onClick={props.back}>
        <ArrowLeft size={17} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <h1 className="dsh-invest-ai-title">{titleOf(t)}</h1>
      <div className="dsh-invest-ai-head-actions">
        {props.loggedIn && props.siteUrl !== ''
          ? (
            <a
              className="dsh-invest-ai-head-link"
              href={props.siteUrl}
              target="_blank"
              rel="noreferrer"
              title={t('page.site')}
              data-testid="token-plan-site"
            >
              {t('page.site')}
              <ExternalLink size={12} strokeWidth={1.7} aria-hidden="true" />
            </a>
          )
          : null}
        <button
          type="button"
          className="dsh-invest-ai-icon-button"
          aria-label={t('page.refresh')}
          title={t('page.refresh')}
          disabled={props.busy}
          onClick={props.onRefresh}
        >
          <RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
        {props.loggedIn
          ? <button type="button" className="dsh-invest-ai-text-button" disabled={props.busy} onClick={props.onLogout}>{t('page.logout')}</button>
          : null}
      </div>
    </header>
  );
}

/** 账户行。 */
function AccountRow(props: {
  readonly t: Translate;
  readonly status: AiStatus;
}): ReactElement {
  const { t, status } = props;
  const name = status.user?.displayName ?? status.user?.username ?? t('page.title');
  const sub = status.user?.email ?? status.user?.username ?? t('entry.loggedOut');
  const initial = (status.user?.username ?? 'T').slice(0, 1).toUpperCase();
  return (
    <div className="dsh-invest-ai-account">
      <span className="dsh-invest-ai-avatar" aria-hidden="true">{initial}</span>
      <span className="dsh-invest-ai-account-name">
        <b>{name}</b>
        <span>{sub}</span>
      </span>
      <span className="dsh-invest-ai-account-right">
        <span className="dsh-invest-ai-state" data-state={status.loggedIn ? 'ok' : undefined}>
          <i className="dsh-invest-ai-dot" aria-hidden="true" />
          {status.loggedIn ? t('entry.signedIn') : t('account.notSignedIn')}
        </span>
      </span>
    </div>
  );
}

/** 金额拆成符号与大数字。 */
function amountParts(amount: string, balance: AiStatus['balance']): { symbol?: string; main: string } {
  if (balance === undefined || balance.display === 'tokens') return { main: amount };
  if (amount.startsWith(balance.symbol)) return { symbol: balance.symbol, main: amount.slice(balance.symbol.length) };
  return { main: amount };
}

/** 余额段。 */
function BalanceSection(props: {
  readonly t: Translate;
  readonly status: AiStatus;
  readonly locale: string | undefined;
}): ReactElement {
  const { t, status, locale } = props;
  const balance = status.balance;
  const subscription = status.subscription;
  const failure = status.lastFailure;
  const effective = effectiveRemaining(status);
  const low = effective !== 'unlimited' && effective <= 0;
  const amount = formatQuota(balance?.remainingQuota ?? 0, balance, t);
  const parts = amountParts(amount, balance);
  const used = formatQuota(subscription?.amountUsed ?? balance?.usedQuota ?? 0, balance, t);
  const usedLabel = subscription === undefined ? t('balance.usedLifetime') : t('balance.used');
  const ratio = subscriptionRatio(subscription);
  const percent = ratio === undefined ? undefined : Math.round(ratio * 100);
  const failureAt = failure === undefined ? undefined : formatRelative(failure.at, locale);
  return (
    <div className="dsh-invest-ai-balance">
      <div className="dsh-invest-ai-balance-top">
        <span className="dsh-invest-ai-eyebrow">{t('balance.remaining')}</span>
        {balance === undefined || balance.display === 'tokens' || balance.perUnit <= 0
          ? null
          : <span className="dsh-invest-ai-currency">{t('balance.perUnit', { price: formatUnitRate(balance) })}</span>}
      </div>
      <div className="dsh-invest-ai-amount" data-tone={low ? 'warn' : undefined} aria-live="polite">
        {parts.symbol === undefined ? null : <small>{parts.symbol}</small>}
        <span>{parts.main}</span>
      </div>
      {subscription === undefined || ratio === undefined
        ? null
        : (
          <div
            className="dsh-invest-ai-meter"
            data-tone={low ? 'warn' : undefined}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label={t('balance.percent', { percent: percent ?? 0 })}
          >
            <i style={{ width: `${String(percent ?? 0)}%` }} />
            <div className="dsh-invest-ai-meter-ticks" aria-hidden="true"><span /><span /><span /><span /><span /></div>
          </div>
        )}
      {subscription === undefined
        ? null
        : (
          <div className="dsh-invest-ai-meter-caption">
            <span>{t('balance.percent', { percent: percent ?? 0 })}</span>
            <span>{t('balance.periodEnd')} {formatDate(subscription.endTime, locale)}</span>
          </div>
        )}
      <ul className="dsh-invest-ai-ledger">
        <li><span>{usedLabel}</span><span className="lead" aria-hidden="true" /><span className="val">{used}</span></li>
        {subscription === undefined
          ? null
          : (
            <li>
              <span>{t('balance.total')}</span><span className="lead" aria-hidden="true" />
              <span className="val muted">
                {subscription.amountTotal === 0 ? t('balance.unlimited') : formatQuota(subscription.amountTotal, balance, t)}
              </span>
            </li>
          )}

        {failure === undefined
          ? null
          : (
            <li>
              <span>{t('balance.failure')}</span><span className="lead" aria-hidden="true" />
              <span className="val warn">{failureText(t, failure.code)}</span>
            </li>
          )}
      </ul>
      {failure === undefined
        ? null
        : (
          <div className="dsh-invest-ai-failure" role="status">
            <TriangleAlert size={15} strokeWidth={1.6} aria-hidden="true" />
            <span>
              <b>{t('balance.failure')}</b> · {failureText(t, failure.code)}
              {failureAt === undefined ? null : <> · {failureAt}</>}
            </span>
          </div>
        )}
    </div>
  );
}

/** 失败/提示条。 */
function Notice(props: { readonly text: string; readonly tone?: 'warn' | 'bad' }): ReactElement {
  return <p className={props.tone === 'bad' ? 'dsh-invest-ai-error' : 'dsh-invest-ai-note'} role="status">{props.text}</p>;
}

/**
 * 用余额买一个套餐要扣的 quota。
 *
 * 与站点 `calcSubscriptionBalanceQuota` 一致:以 `price_amount × quota_per_unit`
 * 向上取整,不是按展示货币换算;`rate` 只影响界面上的货币符号。
 */
function balanceCostOf(plan: AiPlan, balance: AiStatus['balance']): number {
  const perUnit = balance !== undefined && balance.perUnit > 0 ? balance.perUnit : 500_000;
  return Math.ceil(plan.price * perUnit);
}

/** 套餐段。 */
function PlanSection(props: {
  readonly t: Translate;
  readonly status: AiStatus;
  readonly snapshot: TokenPlanSnapshot;
  readonly store: TokenPlanStore;
  readonly locale: string | undefined;
}): ReactElement {
  const { t, status, snapshot, store, locale } = props;
  const [confirm, setConfirm] = useState<AiPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const subscription = status.subscription;
  const plans = snapshot.plans.filter((plan) => plan.allowBalancePay);
  const current = subscription === undefined ? undefined : plans.find((plan) => plan.id === subscription.planId);
  const balance = status.balance;
  const wallet = balance?.remainingQuota ?? 0;
  const costOf = (plan: AiPlan): number => balanceCostOf(plan, balance);
  const shortNeeds = [
    ...(current === undefined ? [] : [costOf(current)]),
    ...(subscription === undefined ? plans.map(costOf) : []),
  ].filter((cost) => cost > wallet);
  const minNeed = shortNeeds.length === 0 ? undefined : Math.min(...shortNeeds);
  const rechargeUrl = status.endpoints.rechargeUrl;

  useEffect(() => {
    if (status.loggedIn) void store.loadPlans();
  }, [status.loggedIn, store]);

  const buy = async (plan: AiPlan): Promise<void> => {
    if (costOf(plan) > wallet) {
      setError('insufficient-balance');
      return;
    }
    setBusy(true);
    setError(undefined);
    const result = await store.recharge(plan.id);
    setBusy(false);
    if (!result.ok) {
      setError(result.code ?? 'recharge-failed');
      return;
    }
    setConfirm(null);
  };

  return (
    <section className="dsh-invest-ai-section">
      <div className="dsh-invest-ai-section-head">
        <h2 className="dsh-invest-ai-section-title">{t('plan.title')}</h2>
        <span className="dsh-invest-ai-section-note">
          {subscription === undefined ? t('plan.none') : t('plan.expires', { date: formatDate(subscription.endTime, locale) })}
        </span>
      </div>
      <div className="dsh-invest-ai-plan">
        <span className="dsh-invest-ai-plan-name">
          <b>{subscription === undefined ? t('plan.none') : (current?.title ?? `#${String(subscription.planId)}`)}</b>
          <span>
            {subscription === undefined
              ? t('plan.noneNote')
              : `${t('plan.amount', {
                total: subscription.amountTotal === 0
                  ? t('balance.unlimited')
                  : formatQuota(subscription.amountTotal, balance, t),
              })}`}
          </span>
        </span>
        <span className="dsh-invest-ai-plan-actions">
          {subscription !== undefined && current !== undefined
            ? (
              <button
                type="button"
                className="dsh-invest-ai-button"
                disabled={busy || costOf(current) > wallet}
                onClick={() => { setConfirm(current); }}
              >
                {t('plan.renew')}
              </button>
            )
            : null}
          {rechargeUrl === ''
            ? <button type="button" className="dsh-invest-ai-button primary" disabled>{t('recharge.open')}</button>
            : (
              <a
                className="dsh-invest-ai-button primary"
                href={rechargeUrl}
                target="_blank"
                rel="noreferrer"
                data-testid="token-plan-recharge"
              >
                {t('recharge.open')}
                <ExternalLink size={12} strokeWidth={1.7} aria-hidden="true" />
              </a>
            )}
        </span>
      </div>
      {minNeed === undefined
        ? null
        : (
          <p className="dsh-invest-ai-note" data-testid="token-plan-insufficient">
            {t('plan.insufficient', {
              balance: formatQuota(wallet, balance, t),
              need: formatQuota(minNeed, balance, t),
            })}
          </p>
        )}
      {confirm === null
        ? null
        : (
          <div className="dsh-invest-ai-confirm">
            <span>{t('plan.confirm', { title: confirm.title, price: formatPrice(confirm) })}</span>
            <button type="button" className="dsh-invest-ai-button" disabled={busy} onClick={() => { setConfirm(null); }}>{t('plan.confirmNo')}</button>
            <button type="button" className="dsh-invest-ai-button primary" disabled={busy} onClick={() => { void buy(confirm); }}>
              {busy ? t('plan.renewing') : t('plan.confirmYes')}
            </button>
          </div>
        )}
      {subscription !== undefined || plans.length === 0
        ? null
        : (
          <ul className="dsh-invest-ai-plans">
            {plans.map((plan) => (
              <li key={plan.id}>
                <span className="dsh-invest-ai-plans-name">
                  <b>{plan.title}</b>
                  <span>{plan.subtitle ?? t('plan.amount', { total: plan.totalAmount === 0 ? t('balance.unlimited') : formatQuota(plan.totalAmount, balance, t) })}</span>
                </span>
                <button
                  type="button"
                  className="dsh-invest-ai-button"
                  disabled={busy || costOf(plan) > wallet}
                  onClick={() => { setConfirm(plan); }}
                >
                  {t('plan.buy')}
                </button>
              </li>
            ))}
          </ul>
        )}
      {plans.length === 0 && !snapshot.plansLoading
        ? <Notice text={t('plan.noPlans')} />
        : null}
      {snapshot.plansLoading && plans.length === 0
        ? <p className="dsh-invest-ai-loading" role="status">{t('state.loading')}</p>
        : null}
      {error === undefined ? null : <Notice text={t('plan.purchaseFailed', { reason: failureText(t, error) })} tone="bad" />}
    </section>
  );
}

/** 模型段。 */
function ModelsSection(props: {
  readonly t: Translate;
  readonly snapshot: TokenPlanSnapshot;
}): ReactElement {
  const { t, snapshot } = props;
  const count = snapshot.value.models.count;
  return (
    <section className="dsh-invest-ai-section">
      <div className="dsh-invest-ai-section-head">
        <h2 className="dsh-invest-ai-section-title">{t('models.title')}</h2>
        <span className="dsh-invest-ai-section-note">
          {t('models.count', { count })}{snapshot.value.models.updatedAt === undefined ? '' : ` · ${t('models.synced')}`}
        </span>
      </div>
      {snapshot.modelsLoading && snapshot.models.length === 0
        ? <p className="dsh-invest-ai-loading" role="status">{t('state.loading')}</p>
        : snapshot.models.length === 0
          ? (
            <div className="dsh-invest-ai-empty">
              <p className="dsh-invest-ai-note">{t('models.empty')}</p>
              <p className="dsh-invest-ai-note">{t('models.emptyHint')}</p>
            </div>
          )
          : (
            <div className="dsh-invest-ai-models">
              {snapshot.models.map((model) => <span key={model} className="dsh-invest-ai-chip" title={model}>{model}</span>)}
            </div>
          )}
    </section>
  );
}

/** 凭据脚注。 */
function CredentialFoot(props: { readonly t: Translate; readonly status: AiStatus }): ReactElement {
  const { t, status } = props;
  const key = status.key.configured
    ? `sk-••••••••••••${status.key.last4 ?? ''}`
    : t('credentials.missing');
  return (
    <div className="dsh-invest-ai-foot">
      <span><code>{key}</code></span>
      <span><code>{status.endpoints.baseUrl}</code></span>
      {status.credentials === 'memory'
        ? <span>{t('credentials.memory')}</span>
        : null}
    </div>
  );
}

/** 未登录封面:登录入口与网页注册。 */
function SignedOut(props: {
  readonly t: Translate;
  readonly status: AiStatus;
  readonly onOpen: () => void;
}): ReactElement {
  const { t, status, onOpen } = props;
  const site = status.endpoints.siteUrl;
  const webRegister = site === '' ? undefined : `${site}/sign-up`;
  return (
    <div className="dsh-invest-ai-auth">
      <div className="dsh-invest-ai-auth-actions">
        <button type="button" className="dsh-invest-ai-button primary" data-testid="token-plan-sign-in" onClick={onOpen}>
          {t('login.submit')}
        </button>
      </div>
      {webRegister === undefined
        ? null
        : (
          <p className="dsh-invest-ai-register-hint">
            {t('login.noAccount')}{' '}
            <a className="dsh-invest-ai-link" data-testid="token-plan-web-register" href={webRegister} target="_blank" rel="noreferrer">
              {t('login.webRegister')}
              <ExternalLink size={12} strokeWidth={1.7} aria-hidden="true" />
            </a>
          </p>
        )}
    </div>
  );
}

/**
 * 登录弹窗:只负责宿主 `Modal`,表单由 {@link LoginForm} 提供。
 *
 * 注册只在站点完成:弹窗里只有登录,底部给「在网页注册」。
 */
function AuthDialog(props: {
  readonly t: Translate;
  readonly status: AiStatus;
  readonly store: TokenPlanStore;
  readonly open: boolean;
  readonly onClose: () => void;
}): ReactElement {
  const { t, status, store, open, onClose } = props;
  return (
    <Modal
      open={open}
      title={t('login.dialog.login')}
      closeLabel={t('login.close')}
      onClose={onClose}
      className="dsh-invest-ai-dialog"
    >
      <LoginForm t={t} status={status} store={store} open={open} />
    </Modal>
  );
}

/**
 * 造 Token Plan 详情页。
 * @param store - 状态 store。
 * @param localeSource - 语言面。
 * @returns 页面组件。
 */
export function createTokenPlanPage(
  store: TokenPlanStore,
  localeSource: LocaleSource,
): (props: PageRenderProps<unknown>) => ReactElement {
  return function TokenPlanPage({ back }: PageRenderProps<unknown>): ReactElement {
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const localeFace = useSyncExternalStore(localeSource.subscribe, localeSource.getSnapshot);
    const t = boundTranslate(localeFace);
    const locale = localeIdOf(localeFace);
    const [busy, setBusy] = useState(false);
    const [authOpen, setAuthOpen] = useState(false);
    const status = snapshot.value;
    const loggedIn = status.loggedIn;
    const loading = snapshot.status === 'loading' && status.endpoints.baseUrl === '';

    useEffect(() => {
      if (loggedIn) void store.loadModels(true);
    }, [loggedIn, store]);

    const refresh = async (): Promise<void> => {
      setBusy(true);
      await Promise.all([store.refresh(true), store.loadModels(true)]);
      setBusy(false);
    };
    const logout = async (): Promise<void> => {
      setBusy(true);
      await store.logout();
      setBusy(false);
    };

    const body = (): ReactElement => {
      if (loading) return <p className="dsh-invest-ai-loading" role="status">{t('page.loading')}</p>;
      if (!loggedIn) {
        return (
          <>
            <AccountRow t={t} status={status} />
            <SignedOut t={t} status={status} onOpen={() => { setAuthOpen(true); }} />
            <AuthDialog
              t={t}
              status={status}
              store={store}
              open={authOpen}
              onClose={() => { setAuthOpen(false); }}
            />
          </>
        );
      }
      return (
        <>
          <AccountRow t={t} status={status} />
          <BalanceSection t={t} status={status} locale={locale} />
          <PlanSection t={t} status={status} snapshot={snapshot} store={store} locale={locale} />
          <ModelsSection t={t} snapshot={snapshot} />
          <CredentialFoot t={t} status={status} />
        </>
      );
    };

    return (
      <div className="dsh-invest-ai-page">
        <Head
          t={t}
          back={back}
          loggedIn={loggedIn}
          siteUrl={status.endpoints.siteUrl || status.endpoints.baseUrl}
          busy={busy}
          onRefresh={() => { void refresh(); }}
          onLogout={() => { void logout(); }}
        />
        <div className="dsh-invest-ai-body">
          {snapshot.status === 'error' && snapshot.error !== undefined && !loggedIn
            ? (
              <div className="dsh-invest-ai-unavailable">
                <p className="dsh-invest-ai-error" role="status">{failureText(t, snapshot.error)}</p>
                <button type="button" className="dsh-invest-ai-button" onClick={() => { void refresh(); }}>{t('page.retry')}</button>
              </div>
            )
            : body()}
          {loggedIn && snapshot.status === 'error' && snapshot.error !== undefined
            ? <Notice text={failureText(t, snapshot.error)} tone="bad" />
            : null}
          {status.error === undefined ? null : <Notice text={t('page.error', { message: failureText(t, status.error.code) })} tone="warn" />}
        </div>
      </div>
    );
  };
}
