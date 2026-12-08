// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 设置对话框的宿主:把既有的 {@link PreferencesDialog} 接到交易页上。
 *
 * 图表页自己也挂着同一份对话框,但那边保存时会顺带把图切到新数据源、并把 provider
 * 注册进 Vela —— 那些副作用属于图表。交易页要的只是「读设置、存设置、失败可重试」,
 * 保存之后由页面自己重读账户与数据源(设置里可能刚建了账户、刚加了源)。
 *
 * @module dsh-invest/client/components/settings-dialog
 */

import { useEffect, useState, type ReactElement } from 'react';
import { BUILD_STAMP, PLUGIN_VERSION } from '../../shared/about.ts';
import { describeError } from '../../shared/errors.ts';
import type { InvestSettings } from '../../shared/settings.ts';
import type { Translate } from '../i18n.ts';
import type { SettingsApi } from '../settings-api.ts';
import { getShell } from '../shell.ts';
import { currentInvestService } from '../invest/current.ts';
import type { PreferencesTabId } from '../invest/preferences.ts';
import type { TradingApi } from '../trading-api.ts';
import { PreferencesDialog } from './preferences-dialog.tsx';

/** 打开的页签。 */
export type SettingsDialogTab = PreferencesTabId;

/** 入参。 */
export interface SettingsDialogProps {
  readonly t: Translate;
  /** 打开时停留的页签。 */
  readonly initialTab: SettingsDialogTab;
  /** 交易运行时:交易账户页要用它建/改账户。 */
  readonly trading?: TradingApi;
  /** 设置客户端;缺省取壳上的那个(测试注入时显式给)。 */
  readonly api?: SettingsApi;
  /** 保存成功:页面据此同步数据源/账户列表(对话框不碰工作区状态)。 */
  readonly onSaved?: (settings: InvestSettings) => void;
  readonly onClose: () => void;
}

/**
 * 设置对话框宿主。
 * @param props - 见 {@link SettingsDialogProps}。
 * @returns 设置对话框;没有设置客户端时什么都不画。
 */
export function SettingsDialog({ t, initialTab, trading, api, onSaved, onClose }: SettingsDialogProps): ReactElement | null {
  const client = api ?? getShell()?.settings;
  /** 交易运行时默认取壳上的那个;页面显式注入时以注入的为准。 */
  const tradingApi = trading ?? getShell()?.trading;
  const [settings, setSettings] = useState<InvestSettings | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  /** 重试时 +1:重新读一次设置(对话框的「重试」入口)。 */
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (client === undefined) return undefined;
    let cancelled = false;
    void client.read().then((value) => {
      if (cancelled) return;
      setSettings(value);
      setError(undefined);
    }).catch((caught: unknown) => {
      if (cancelled) return;
      setError(describeError(caught));
    });
    return () => { cancelled = true; };
  }, [client, reload]);

  // 没有设置客户端 = 这个部署没有设置面。页面不会走到这里,走到也不该画一个假表单。
  if (client === undefined) return null;

  /**
   * 保存。宿主规整后的那一份才是准:先落草稿状态,再交给页面同步。
   * @param next - 对话框里的草稿。
   * @returns 宿主返回的设置。
   */
  const save = async (next: InvestSettings): Promise<InvestSettings> => {
    const saved = await client.write(next);
    setSettings(saved);
    setError(undefined);
    onSaved?.(saved);
    return saved;
  };

  return (
    <PreferencesDialog
      t={t}
      initialTab={initialTab}
      {...(settings === undefined ? {} : { settings })}
      {...(error === undefined ? {} : { error })}
      onRetry={() => { setReload((count) => count + 1); }}
      onClose={onClose}
      onSave={save}
      {...(currentInvestService()?.update === undefined ? {} : { update: currentInvestService()!.update })}
      testProxy={(proxy) => client.testProxy(proxy)}
      {...(tradingApi === undefined ? {} : { trading: tradingApi })}
      {...(getShell()?.providerConfigs === undefined ? {} : { providerConfigs: getShell()!.providerConfigs })}
      {...(getShell()?.providerStatus === undefined ? {} : { providerStatus: getShell()!.providerStatus })}
      {...(currentInvestService()?.providerConfigPanels.list() === undefined
        ? {}
        : { providerPanels: currentInvestService()!.providerConfigPanels.list() })}
      version={PLUGIN_VERSION}
      build={BUILD_STAMP}
    />
  );
}
