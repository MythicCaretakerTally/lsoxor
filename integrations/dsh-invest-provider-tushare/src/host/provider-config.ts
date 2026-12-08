// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * TuShare 的配置后端：把「Token 配没配」摆到投资设置与插件页的行页上。
 *
 * 只有一件事 —— 一个 secret 字段。读到的是**当前生效**的 Token（凭据域 → `.env` →
 * 启动环境），写进官方凭据域里那条引用；值本身不进配置、不进日志、不进界面
 * （宿主投影只留 `configured` 与掩码）。
 *
 * 空值写入 = 「不改」：用户打开卡片、什么都没动就保存，不该把已有 Token 清掉。
 *
 * @module dsh-invest-provider-tushare/host/provider-config
 */

import type { InvestHostCtx, ProviderConfigBackend, ProviderConfigField } from 'dsh-invest';
import { resolveToken, type CredentialSeamLike } from './auth.ts';
import { PLUGIN_NAME, POINTS_NOTE, SOURCE_LABEL, TOKEN_REF } from '../shared/descriptor.ts';

/**
 * 造一份配置后端（不注册；测试可直接用）。
 * @param credentials - 凭据缝的晚绑定读取。
 * @param environment - 启动环境；缺省 `process.env`。
 * @returns 配置后端。
 */
export function createProviderConfig(
  credentials: () => CredentialSeamLike | undefined,
  environment: () => Record<string, string | undefined> = () => process.env,
): ProviderConfigBackend {
  const fields: ProviderConfigField[] = [
    {
      key: 'token',
      label: { zh: 'TuShare Token', en: 'TuShare token' },
      kind: 'secret',
      required: true,
      env: TOKEN_REF,
    },
  ];
  const backend: ProviderConfigBackend = {
    id: 'tushare',
    label: { ...SOURCE_LABEL },
    description: {
      zh: 'TuShare Pro 的接口 Token。',
      en: 'The TuShare Pro API token.',
    },
    plugin: PLUGIN_NAME,
    fields,
    async read() {
      // 只写了 `.env` 的部署也要显示「已配置」：resolveToken 的第二级来源就是它。
      return { token: (await resolveToken({ credentials, environment })) ?? '' };
    },
    async write(values) {
      const value = typeof values['token'] === 'string' ? values['token'].trim() : '';
      if (value !== '') {
        const host = credentials();
        if (host === undefined || typeof host.set !== 'function') {
          throw new Error('当前部署没有可写的凭据域，无法保存 Token（可以改用 .env 的 TUSHARE_TOKEN）。');
        }
        await host.set(TOKEN_REF, value);
      }
      return await backend.read();
    },
  };
  return backend;
}

/**
 * 把后端挂到 `ctx.invest.provideProviderConfig`；服务缺席时安静跳过。
 *
 * `provideProviderConfig` 在「宿主没装配配置注册表」时**抛错**（其余接缝成员是降级告警），
 * 所以这里必须 try/catch —— 否则一个配置面上不了会让整个包不注册 dataset。
 * @param ctx - 宿主 context。
 * @param warn - 诊断出口。
 * @returns 撤销函数（缺席时是空函数）。
 */
export function registerProviderConfig(ctx: InvestHostCtx, warn: (message: string) => void): () => void {
  if (typeof ctx.invest.provideProviderConfig !== 'function') {
    warn('宿主没有 provider 配置面：TuShare Token 只能从凭据域或 .env 读。');
    return () => { /* 旧核心没有这个面 —— 没有可撤的 */ };
  }
  const backend = createProviderConfig(() => ctx.invest.credentials, () => process.env);
  try {
    let dispose: (() => void) | undefined;
    ctx.effect(() => {
      dispose = ctx.invest.provideProviderConfig(backend);
      return dispose;
    }, 'dsh-invest-provider-tushare:provider-config');
    return () => { dispose?.(); };
  } catch (error) {
    warn(`TuShare 配置卡片未注册：${error instanceof Error ? error.message : String(error)}`);
    return () => { /* 注册失败没有可撤的 */ };
  }
}
