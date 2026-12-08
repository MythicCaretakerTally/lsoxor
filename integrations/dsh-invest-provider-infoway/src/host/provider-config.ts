// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Infoway 的配置后端:把「Key 配没配」摆到投资设置与插件页的行页上。
 *
 * 只有一件事 —— 一个 secret 字段。读到的是**当前生效**的 Key(凭据域 → `.env` →
 * 启动环境),写进官方凭据域里那条引用 `INFOWAY_API_KEY`;值本身不进配置、不进
 * 日志、不进界面(宿主投影只留 `configured` 与掩码)。
 *
 * 空值写入 = 「不改」:用户打开卡片、什么都没动就保存,不该把已有 Key 清掉。
 *
 * @module dsh-invest-provider-infoway/host/provider-config
 */

import type { InvestHostCtx, ProviderConfigBackend, ProviderConfigField } from 'dsh-invest';
import { KEY_REF, PLUGIN_NAME } from '../shared/descriptor.ts';
import { resolveKey, type CredentialSeamLike } from './auth.ts';
import type { InfowaySettings } from '../config.ts';

/**
 * 造一份配置后端(不注册;测试可直接用)。
 * @param credentials - 凭据缝的晚绑定读取。
 * @param environment - 启动环境;缺省 `process.env`。
 * @returns 配置后端。
 */
export function createProviderConfig(
  credentials: () => CredentialSeamLike | undefined,
  environment: () => Record<string, string | undefined> = () => process.env,
  settings: () => InfowaySettings = () => ({ credentialRef: KEY_REF, requestIntervalMs: 120, catalogTtlMinutes: 360 }),
): ProviderConfigBackend {
  /** 当前生效的引用名(插件设置里可改)。 */
  const ref = (): string => settings().credentialRef;
  const fields: ProviderConfigField[] = [
    {
      key: 'apiKey',
      label: { zh: 'Infoway API Key', en: 'Infoway API key' },
      kind: 'secret',
      required: true,
      env: KEY_REF,
      description: {
        zh: `在 Infoway 控制台申请。留空保存表示不改;写进 .env 的 ${KEY_REF} 也算已配置。`
          + '免费档每秒 1 次请求、分钟历史约半年、只开放部分标的；本包遇到限速会自动退避。',
        en: `Create it in the Infoway console. Saving an empty value changes nothing; ${KEY_REF} in .env counts as configured too.`
          + ' The free plan allows 1 request/second, about half a year of intraday history and a subset of symbols; this plugin backs off automatically when rate limited.',
      },
    },
  ];
  const backend: ProviderConfigBackend = {
    id: 'infoway',
    label: { zh: 'Infoway 全球行情', en: 'Infoway Global Markets' },
    description: {
      zh: '一个 Key 覆盖美股、港股、A 股、日股、印股、韩股、台股、加密与外汇。',
      en: 'One key covers US, Hong Kong, China A-shares, Japan, India, Korea, Taiwan, crypto and FX.',
    },
    plugin: PLUGIN_NAME,
    fields,
    async read() {
      // 只写了 `.env` 的部署也要显示「已配置」:resolveKey 的第二级来源就是它。
      return { apiKey: (await resolveKey({ credentials, environment, credentialRef: ref })) ?? '' };
    },
    async write(values) {
      const value = typeof values['apiKey'] === 'string' ? values['apiKey'].trim() : '';
      if (value !== '') {
        const host = credentials();
        if (host === undefined || typeof host.set !== 'function') {
          throw new Error(`当前部署没有可写的凭据域，无法保存 Key（可以改用 .env 的 ${ref()}）。`);
        }
        await host.set(ref(), value);
      }
      return await backend.read();
    },
  };
  return backend;
}

/**
 * 把后端挂到 `ctx.invest.provideProviderConfig`;服务缺席时安静跳过。
 *
 * `provideProviderConfig` 在「宿主没装配配置注册表」时**抛错**(其余接缝成员是
 * 降级告警),所以这里必须 try/catch。
 * @param ctx - 宿主 context。
 * @param warn - 诊断出口。
 * @returns 撤销函数(缺席时是空函数)。
 */
export function registerProviderConfig(
  ctx: InvestHostCtx,
  warn: (message: string) => void,
  settings?: () => InfowaySettings,
): () => void {
  if (typeof ctx.invest.provideProviderConfig !== 'function') {
    warn('宿主没有 provider 配置面:Infoway 的 Key 只能从凭据域或 .env 读。');
    return () => { /* 旧核心没有这个面 —— 没有可撤的 */ };
  }
  const backend = createProviderConfig(
    () => ctx.invest.credentials,
    () => process.env,
    settings ?? (() => ({ credentialRef: KEY_REF, requestIntervalMs: 120, catalogTtlMinutes: 360 })),
  );
  try {
    let dispose: (() => void) | undefined;
    ctx.effect(() => {
      dispose = ctx.invest.provideProviderConfig(backend);
      return dispose;
    }, 'dsh-invest-provider-infoway:provider-config');
    return () => { dispose?.(); };
  } catch (error) {
    warn(`Infoway 配置卡片未注册:${error instanceof Error ? error.message : String(error)}`);
    return () => { /* 注册失败没有可撤的 */ };
  }
}
