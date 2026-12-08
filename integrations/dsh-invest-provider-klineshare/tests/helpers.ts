import type { EgressPort } from 'dsh-invest';
import type { Auth } from '../src/host/auth.ts';

export const auth: Auth = {
  resolve: async () => 'test-key',
  refName: () => 'KLINESHARE_API_KEY',
};

export interface Seen {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>> | undefined;
}

export function portOf(body: unknown, status = 200): { port: EgressPort; seen: Seen[] } {
  const seen: Seen[] = [];
  return {
    seen,
    port: {
      async fetchJson(url, init) {
        seen.push({ url, headers: init?.headers });
        return { status, body };
      },
    },
  };
}
