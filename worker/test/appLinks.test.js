import { env } from 'cloudflare:workers';
import { describe, it, expect } from 'vitest';
import worker from '../src/index.js';

const get = (path) => worker.fetch(new Request(`https://app.ar.test${path}`), env, {});

describe('app links', () => {
  it('serves the Android verification file for the app package', async () => {
    const res = await get('/.well-known/assetlinks.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    const [entry] = await res.json();
    expect(entry.relation).toContain('delegate_permission/common.handle_all_urls');
    expect(entry.target.package_name).toBe('org.gxware.ar');
    expect(entry.target.sha256_cert_fingerprints).toHaveLength(3); // direct APK (upload key), Play app signing, debug
    for (const f of entry.target.sha256_cert_fingerprints) expect(f).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  it('serves the iOS association file, for invite and licence links only', async () => {
    const res = await get('/.well-known/apple-app-site-association');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    const { applinks } = await res.json();
    expect(applinks.details[0].appIDs).toEqual(['4P8X23N73V.org.gxware.ar']);
    expect(applinks.details[0].components.map((c) => c['/'])).toEqual(['/join', '/licence']);
  });
});
