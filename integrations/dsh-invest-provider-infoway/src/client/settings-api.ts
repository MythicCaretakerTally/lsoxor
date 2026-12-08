// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 凭据域的读写:设置页上的 API Key 控件用。
 *
 * 只碰核心既有的 `/dsh-invest/provider-config/infoway`:GET 只回答「已配置」,
 * POST 只写不回显 —— Key 值永远不经过 Config(profile 明文)。
 *
 * @module dsh-invest-provider-infoway/client/settings-api
 */

/** 与「提供商配置」后端打交道的两件小事(读状态 / 写 Key)。 */
export interface SettingsApi {
  /** 官方凭据域里当前是否已配置 Key。 */
  readConfigured(): Promise<boolean>;
  /** 把新 Key 写进凭据域(空串表示不改,由调用方过滤)。 */
  writeSecret(text: string): Promise<boolean>;
}

/**
 * 造一个配置 API 客户端。
 *
 * 只碰 `/dsh-invest/provider-config/infoway`:它是核心的既有路由,secret 值不会
 * 从 GET 返回,POST 也只写不读回。
 * @param fetchImpl - 测试注入;缺省全局 fetch。
 * @returns 客户端。
 */
export function createSettingsApi(fetchImpl: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init)): SettingsApi {
  const url = `/dsh-invest/provider-config/${encodeURIComponent('infoway')}`;
  return {
    async readConfigured() {
      try {
        const response = await fetchImpl(url, { method: 'GET' });
        if (!response.ok) return false;
        const body = await response.json() as { provider?: { secrets?: Record<string, { configured?: unknown }> } };
        return body.provider?.secrets?.['apiKey']?.configured === true;
      } catch {
        return false;
      }
    },
    async writeSecret(text) {
      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ apiKey: text }),
        });
        return response.ok;
      } catch {
        return false;
      }
    },
  };
}
