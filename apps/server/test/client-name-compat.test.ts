import { PUBLIC_CONFIG_KEYS } from '@mbrg/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { productionRoutes } from '../src/http/server';
import { request } from './helpers/http-client';
import { closeAllServers, startServer } from './helpers/server-harness';

// Spec 022 NFR-114: the public config names nothing of the feature.

afterEach(closeAllServers);

describe('NFR-114 spec 022 and the public config', () => {
  it('NFR-114 the public config names nothing of the feature', async () => {
    const h = await startServer({ routes: productionRoutes });
    const config = await request(h.port, { path: '/config' });
    expect(config.status).toBe(200);
    expect(Object.keys(config.json() as object)).toStrictEqual([...PUBLIC_CONFIG_KEYS]);
    expect(config.text).not.toMatch(/name|client|display|policy/i);
  });
});
