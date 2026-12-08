import { describe, expect, it } from 'vitest';
import { createCatalogEventHub } from '../../../src/host/catalog/events.ts';

describe('catalog event hub', () => {
  it('隔离抛错的 listener', () => {
    const hub = createCatalogEventHub({ warn: () => {} });
    const seen: string[] = [];
    hub.subscribe(() => { throw new Error('boom'); });
    hub.subscribe((event) => { seen.push(event.type); });
    hub.publish({ type: 'revision', revision: 1 });
    expect(seen).toEqual(['revision']);
  });

  it('disposer 后不再收，close 后 publish 无操作', () => {
    const hub = createCatalogEventHub();
    const seen: string[] = [];
    const stop = hub.subscribe((event) => { seen.push(event.type); });
    stop();
    hub.publish({ type: 'revision', revision: 1 });
    expect(seen).toEqual([]);
    hub.close();
    expect(() => hub.publish({ type: 'revision', revision: 2 })).not.toThrow();
  });
});
