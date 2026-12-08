// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { installCatalogEventPort, subscribeCatalogEvents } from '../../src/client/catalog-events.ts';
import type { CatalogEventPort } from '../../src/client/mux/catalog.ts';

describe('catalog events port', () => {
  it('安装后收到事件，卸载后不再收', () => {
    const listeners = new Set<(event: unknown) => void>();
    const port: CatalogEventPort = {
      subscribe(_slot, listener) {
        listeners.add(listener as (event: unknown) => void);
        return () => listeners.delete(listener as (event: unknown) => void);
      },
    };
    const remove = installCatalogEventPort(port);
    const seen: string[] = [];
    const stop = subscribeCatalogEvents((event) => { seen.push(event.type); }, 'sse:etf');
    for (const listener of listeners) listener({ type: 'revision', revision: 1 });
    expect(seen).toEqual(['revision']);
    stop();
    for (const listener of listeners) listener({ type: 'revision', revision: 2 });
    expect(seen).toEqual(['revision']);
    remove();
    expect(subscribeCatalogEvents(() => {}, 'sse:etf')).toBeTypeOf('function');
  });
});
