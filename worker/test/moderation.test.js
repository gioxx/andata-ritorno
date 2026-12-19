import { env } from 'cloudflare:workers';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import worker from '../src/index.js';
import { hmacHex, sha256Hex } from '../src/auth.js';
import { newCode, hashCode } from '../src/codes.js';
import { purgeExpired } from '../src/store.js';

const DOMAIN = 'team.cloudflareaccess.com';
const AUD = 'aud-for-tests';
const EXTRA = { ACCESS_TEAM_DOMAIN: DOMAIN, ACCESS_AUD: AUD, EMAIL_HMAC_KEY: 'email-key' };

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

let keys;
let jwk;
beforeAll(async () => {
  keys = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1', alg: 'RS256' };
});
afterEach(() => vi.restoreAllMocks());

async function adminJwt() {
  const head = part({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const body = part({ aud: [AUD], iss: `https://${DOMAIN}`, exp: Math.floor(Date.now() / 1000) + 300, email: 'owner@example.com' });
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

const call = (path, init) => worker.fetch(new Request(`https://ar.test${path}`, init), { ...env, ...EXTRA }, {});
const post = (path, body, token) =>
  call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
const get = (path, token) => call(path, { headers: token ? { authorization: `Bearer ${token}` } : {} });

const mockCerts = () =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === `https://${DOMAIN}/cdn-cgi/access/certs`) return Response.json({ keys: [jwk] });
    throw new Error(`unexpected fetch ${url}`);
  });

async function lookup(q) {
  mockCerts();
  const res = await call(`/api/admin/families?q=${encodeURIComponent(q)}`, { headers: { 'cf-access-jwt-assertion': await adminJwt() } });
  vi.restoreAllMocks();
  return res;
}

async function moderate(body, { origin = 'https://ar.test' } = {}) {
  mockCerts();
  const res = await call('/api/admin/moderate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'cf-access-jwt-assertion': await adminJwt() },
    body: JSON.stringify(body),
  });
  vi.restoreAllMocks();
  return res;
}

const rid = () => crypto.randomUUID();
const SECRET = 'recovery-secret-for-tests-0123456789abcdefghij';

/** A redeemed family (bought with `email`) with one device and one photo row. */
async function newFamily(email = `${rid()}@example.com`) {
  const code = newCode();
  await env.DB.prepare("INSERT INTO codes (hash, kind, source, email_hmac, created_at) VALUES (?, 'family', 'manual', ?, ?)")
    .bind(await hashCode(code), await hmacHex(EXTRA.EMAIL_HMAC_KEY, email.trim().toLowerCase()), new Date().toISOString())
    .run();
  const body = { code, familyId: rid(), deviceId: rid(), familyNameEnc: 'ZmFtaWx5', deviceNameEnc: 'ZGV2', recoveryHash: await sha256Hex(SECRET) };
  const res = await post('/api/redeem', body);
  expect(res.status).toBe(200);
  const { token } = await res.json();
  const { id: licenceId } = await env.DB.prepare('SELECT id FROM licences WHERE family_id = ?').bind(body.familyId).first();
  await env.DB.prepare("INSERT INTO photos (family_id, pid, size, uploaded_at) VALUES (?, 'photo-0001', 3, ?)").bind(body.familyId, new Date().toISOString()).run();
  await env.PHOTOS.put(`${body.familyId}/photo-0001`, 'abc');
  return { familyId: body.familyId, deviceId: body.deviceId, token, licenceId, email };
}

describe('GET /api/admin/families', () => {
  it('finds a family by family, licence or device id and by the buyer email', async () => {
    const fam = await newFamily('Buyer@Example.com');
    for (const q of [fam.familyId, fam.licenceId, fam.deviceId, ' buyer@example.com ']) {
      const res = await lookup(q);
      expect(res.status).toBe(200);
      const { results } = await res.json();
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ licenceId: fam.licenceId, blockedAt: null, family: { id: fam.familyId, frozenAt: null, devices: 1, photos: 1, photoBytes: 3 } });
    }
    expect((await (await lookup('nobody@example.com')).json()).results).toEqual([]);
    expect((await lookup('not an id!')).status).toBe(400);
  });

  it('looks absent without an Access token', async () => {
    expect((await call('/api/admin/families?q=abcdefgh')).status).toBe(404);
  });
});

describe('POST /api/admin/moderate', () => {
  it('freeze stops the phones, invites, recovery kit and licence restart, and keeps the data', async () => {
    const fam = await newFamily();
    const inv = await post('/api/invites', undefined, fam.token);
    const inviteToken = (await inv.json()).token;
    const linkToken = 'link-token-for-tests-0123456789';
    await env.DB.prepare('INSERT INTO licence_links (hash, licence_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256Hex(linkToken), fam.licenceId, new Date(Date.now() + 3600e3).toISOString())
      .run();

    const res = await moderate({ licenceId: fam.licenceId, action: 'freeze', reason: 'Segnalazione Polizia Postale n. 123' });
    expect(res.status).toBe(200);
    const { result } = await res.json();
    expect(result.blockedAt).toBeTruthy();
    expect(result.family.frozenAt).toBeTruthy();
    expect(result.log[0]).toMatchObject({ admin: 'owner@example.com', action: 'freeze', reason: 'Segnalazione Polizia Postale n. 123' });

    for (const path of ['/api/sync', '/api/photos', '/api/family']) {
      const r = await get(path, fam.token);
      expect(r.status).toBe(403);
      expect(await r.json()).toEqual({ error: 'family-suspended' });
    }
    expect((await get(`/api/invites/info?t=${inviteToken}`)).status).toBe(410);
    expect((await post('/api/join', { inviteToken, deviceId: rid(), deviceNameEnc: 'bmV3' })).status).toBe(410);
    const kit = { familyId: fam.familyId, recoverySecret: SECRET, deviceId: rid(), deviceNameEnc: 'a2l0' };
    expect(await (await post('/api/recover', kit)).json()).toEqual({ error: 'family-suspended' });
    expect((await post('/api/recover/remove-device', { ...kit, deviceId: fam.deviceId })).status).toBe(403);
    const restart = { familyId: rid(), deviceId: rid(), familyNameEnc: 'bmV3', deviceNameEnc: 'bmV3', recoveryHash: await sha256Hex('x'), linkToken };
    expect((await post('/api/licence/restart', restart)).status).toBe(410);

    // Nothing was deleted: the encrypted copy waits for the authorities.
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE family_id = ?').bind(fam.familyId).first('n')).toBe(1);
    expect(await env.PHOTOS.get(`${fam.familyId}/photo-0001`)).not.toBeNull();
  });

  it('a frozen family is not purged when its yearly licence ran out', async () => {
    const fam = await newFamily();
    await env.DB.prepare('UPDATE licences SET expires_at = ? WHERE id = ?').bind('2020-01-01T00:00:00.000Z', fam.licenceId).run();
    expect((await moderate({ licenceId: fam.licenceId, action: 'freeze', reason: 'test' })).status).toBe(200);
    await purgeExpired(env);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM families WHERE id = ?').bind(fam.familyId).first('n')).toBe(1);
  });

  it('unfreeze gives everything back', async () => {
    const fam = await newFamily();
    await moderate({ licenceId: fam.licenceId, action: 'freeze', reason: 'by mistake' });
    const res = await moderate({ licenceId: fam.licenceId, action: 'unfreeze', reason: 'wrong report' });
    expect(res.status).toBe(200);
    expect((await res.json()).result).toMatchObject({ blockedAt: null, family: { frozenAt: null } });
    expect((await get('/api/family', fam.token)).status).toBe(200);
  });

  it('purge needs a freeze first, then deletes rows and photos and keeps the licence blocked', async () => {
    const fam = await newFamily();
    expect((await moderate({ licenceId: fam.licenceId, action: 'purge', reason: 'too early' })).status).toBe(409);
    await moderate({ licenceId: fam.licenceId, action: 'freeze', reason: 'illegal content' });
    const res = await moderate({ licenceId: fam.licenceId, action: 'purge', reason: 'authorities done' });
    expect(res.status).toBe(200);
    const { result } = await res.json();
    expect(result.family).toBeNull();
    expect(result.blockedAt).toBeTruthy();
    expect(result.log.map((l) => l.action)).toEqual(['purge', 'freeze']);
    for (const t of ['families', 'devices', 'photos', 'records']) {
      const col = t === 'families' ? 'id' : 'family_id';
      expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${col} = ?`).bind(fam.familyId).first('n')).toBe(0);
    }
    expect(await env.PHOTOS.get(`${fam.familyId}/photo-0001`)).toBeNull();
    expect((await get('/api/family', fam.token)).status).toBe(401);
  });

  it('refuses bad bodies, cross-site requests and unknown licences', async () => {
    const fam = await newFamily();
    expect((await moderate({ licenceId: fam.licenceId, action: 'freeze', reason: '' })).status).toBe(400);
    expect((await moderate({ licenceId: fam.licenceId, action: 'explode', reason: 'why not' })).status).toBe(400);
    expect((await moderate({ licenceId: rid(), action: 'freeze', reason: 'unknown' })).status).toBe(404);
    expect((await moderate({ licenceId: fam.licenceId, action: 'freeze', reason: 'x site' }, { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('freezes the family the licence has when the batch runs, even if it moved after the read', async () => {
    const stale = await newFamily();
    const moved = await newFamily();
    // The read sees the licence on `stale`; by the batch it powers `moved` (a restart in between).
    await env.DB.prepare('UPDATE licences SET family_id = ? WHERE id = ?').bind(moved.familyId, stale.licenceId).run();
    await env.DB.prepare('UPDATE licences SET family_id = NULL WHERE id = ?').bind(moved.licenceId).run();
    const prepare = env.DB.prepare.bind(env.DB);
    const spy = vi.spyOn(env.DB, 'prepare').mockImplementation((sql) => {
      const st = prepare(sql);
      if (!sql.startsWith('SELECT id, family_id, blocked_at FROM licences')) return st;
      return { bind: () => ({ first: async () => ({ id: stale.licenceId, family_id: stale.familyId, blocked_at: null }) }) };
    });
    const res = await moderate({ licenceId: stale.licenceId, action: 'freeze', reason: 'race' });
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect((await get('/api/family', moved.token)).status).toBe(403);
    const log = await env.DB.prepare("SELECT family_id FROM moderation_log WHERE licence_id = ? AND reason = 'race'").bind(stale.licenceId).first();
    expect(log.family_id).toBe(moved.familyId);
  });
});

/** A body that freezes the family while it is being read: a request already past authentication. */
function freezingBody(familyId, bytes) {
  return new ReadableStream({
    async pull(ctrl) {
      await env.DB.prepare('UPDATE families SET frozen_at = ? WHERE id = ?').bind(new Date().toISOString(), familyId).run();
      ctrl.enqueue(bytes);
      ctrl.close();
    },
  }, { highWaterMark: 0 }); // nothing is read before the Worker asks for the body
}

describe('writes already in flight when the family is frozen', () => {
  it('a push does not overwrite the kept records', async () => {
    const fam = await newFamily();
    const first = await post('/api/sync', { records: [{ rid: 'record-1', data: 'b2xk' }] }, fam.token);
    expect(first.status).toBe(200);
    const body = new TextEncoder().encode(JSON.stringify({ records: [{ rid: 'record-1', data: 'bmV3' }] }));
    const res = await call('/api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fam.token}` },
      body: freezingBody(fam.familyId, body),
      duplex: 'half',
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'family-suspended' });
    expect(await env.DB.prepare("SELECT data FROM records WHERE family_id = ? AND rid = 'record-1'").bind(fam.familyId).first('data')).toBe('b2xk');
  });

  it('a photo upload is refused while its body arrives', async () => {
    const fam = await newFamily();
    const res = await call('/api/photos/photo-0001', {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${fam.token}` },
      body: freezingBody(fam.familyId, new Uint8Array([1, 2, 3, 4])),
      duplex: 'half',
    });
    expect(res.status).toBe(403);
    expect(await env.DB.prepare("SELECT size, uploaded_at FROM photos WHERE family_id = ? AND pid = 'photo-0001'").bind(fam.familyId).first('size')).toBe(3);
    expect(await (await env.PHOTOS.get(`${fam.familyId}/photo-0001`)).text()).toBe('abc');
  });

  it('a photo upload frozen after its object was written gives the photo back', async () => {
    const fam = await newFamily();
    const before = await env.DB.prepare("SELECT size, uploaded_at, ready FROM photos WHERE family_id = ? AND pid = 'photo-0001'").bind(fam.familyId).first();
    const put = env.PHOTOS.put.bind(env.PHOTOS);
    vi.spyOn(env.PHOTOS, 'put').mockImplementation(async (...args) => {
      await env.DB.prepare('UPDATE families SET frozen_at = ? WHERE id = ?').bind(new Date().toISOString(), fam.familyId).run();
      return put(...args);
    });
    const res = await call('/api/photos/photo-0001', {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${fam.token}` },
      body: new Uint8Array([1, 2, 3, 4]),
    });
    vi.restoreAllMocks();
    expect(res.status).toBe(403);
    expect(await env.DB.prepare("SELECT size, uploaded_at, ready FROM photos WHERE family_id = ? AND pid = 'photo-0001'").bind(fam.familyId).first()).toEqual(before);
    const { objects } = await env.PHOTOS.list({ prefix: `${fam.familyId}/` });
    expect(objects.map((o) => o.key)).toEqual([`${fam.familyId}/photo-0001`]);
  });

  it('the last phone leaving does not purge a family frozen since its authentication', async () => {
    const fam = await newFamily();
    // Frozen between requireDevice and the batch: the first prepare after the auth query freezes.
    const prepare = env.DB.prepare.bind(env.DB);
    let armed = true;
    vi.spyOn(env.DB, 'prepare').mockImplementation((sql) => {
      if (armed && /DELETE FROM devices|UPDATE usage SET bytes = MAX/.test(sql)) {
        armed = false;
        return { bind: (...a) => ({ __lazy: true, sql, a }) };
      }
      return prepare(sql);
    });
    const batch = env.DB.batch.bind(env.DB);
    vi.spyOn(env.DB, 'batch').mockImplementation(async (stmts) => {
      await prepare('UPDATE families SET frozen_at = ? WHERE id = ?').bind(new Date().toISOString(), fam.familyId).run();
      return batch(stmts.map((st) => (st.__lazy ? prepare(st.sql).bind(...st.a) : st)));
    });
    const res = await call(`/api/devices/${fam.deviceId}`, { method: 'DELETE', headers: { authorization: `Bearer ${fam.token}` } });
    vi.restoreAllMocks();
    expect(res.status).toBe(403);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM families WHERE id = ?').bind(fam.familyId).first('n')).toBe(1);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE family_id = ?').bind(fam.familyId).first('n')).toBe(1);
    expect(await env.PHOTOS.get(`${fam.familyId}/photo-0001`)).not.toBeNull();
  });
});
