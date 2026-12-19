import { HttpError, UpstreamError, json, publicError, readJson } from './http.js';
import { notifyOwner, telegramConfigured } from './notify.js';
import { isoWeek } from './public.js';
import { emailHmac } from './licence.js';
import { purgePhotos, purgeStatements } from './store.js';
import { ID } from './validate.js';

// The owner's dashboard: aggregate numbers only, never encrypted content, names or hashes.
// Cloudflare Access sits in front of /admin.html and /api/admin/*; this Worker checks the Access
// token itself as well, so the numbers stay private even if the Access application is misconfigured.
// Without ACCESS_TEAM_DOMAIN and ACCESS_AUD the route does not exist.

const b64urlBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const decodePart = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

let certs = { domain: null, keys: null, at: 0 };
const CERTS_TTL_MS = 60 * 60 * 1000;

async function accessKeys(domain, fetchFn, kid) {
  // A kid not in the cache means Access rotated its keys: fetch again rather than wait out the TTL.
  // At most once a minute, so made-up kids cannot turn every request into a fetch.
  const age = Date.now() - certs.at;
  const fresh = certs.domain === domain && age < CERTS_TTL_MS && (certs.keys.some((k) => k.kid === kid) || age < 60 * 1000);
  if (fresh) return certs.keys;
  const res = await fetchFn(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`access certs ${res.status}`);
  certs = { domain, keys: (await res.json()).keys ?? [], at: Date.now() };
  return certs.keys;
}

/**
 * Verify the Cf-Access-Jwt-Assertion header (RS256, signed by the team's Access keys, for this
 * application's audience, not expired). Throws 404 when admin is off or the token is not valid,
 * so the route looks absent to anyone else.
 * @returns {Promise<string>} the authenticated email
 */
export async function requireAdmin(env, req, fetchFn = fetch) {
  const domain = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  const hidden = new HttpError(404, 'not-found');
  if (!domain || !aud) throw hidden;
  const jwt = req.headers.get('cf-access-jwt-assertion') ?? '';
  const parts = jwt.split('.');
  if (parts.length !== 3) throw hidden;
  let header, payload;
  try {
    header = decodePart(parts[0]);
    payload = decodePart(parts[1]);
  } catch {
    throw hidden;
  }
  if (header.alg !== 'RS256') throw hidden;
  const jwk = (await accessKeys(domain, fetchFn, header.kid)).find((k) => k.kid === header.kid);
  if (!jwk) throw hidden;
  let ok;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    throw hidden; // a garbage signature must look like any other refusal, not a 500
  }
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const now = Date.now() / 1000;
  if (!ok || !auds.includes(aud) || payload.iss !== `https://${domain}` || !(payload.exp > now) || typeof payload.email !== 'string') throw hidden;
  return payload.email;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGES = [7, 30, 90, 365];
// List prices, for an estimate of gross sales (Stripe, as merchant of record, keeps its share).
// Promotion codes lower the real amount: the estimate is at list price. year = yearly family code,
// lifetime = family codes sold before yearly licences.
const PRICE_EUR = { year: 6.99, lifetime: 4.99, slot: 1.99 };

/**
 * Dashboard numbers for the last `days` (7, 30, 90 or 365) and the period before it, bucketed by
 * day (by month for a year). Aggregates only: counts, sums and histograms, never one row's content.
 */
async function stats(req, env) {
  await requireAdmin(env, req);
  const asked = Number(new URL(req.url).searchParams.get('days'));
  const days = RANGES.includes(asked) ? asked : 30;
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  // Calendar-aligned, like the dashboard's buckets: the last `days` UTC days including today, or
  // the last 12 months including this one.
  const today = new Date(now);
  const startOf = (y, m, d) => Date.UTC(y, m, d);
  const byMonth = days > 90;
  const fromMs = byMonth ? startOf(today.getUTCFullYear(), today.getUTCMonth() - 11, 1) : startOf(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (days - 1));
  // The previous period lasts exactly as long as the current one, which ends now (today is partial).
  const prevMs = fromMs - (now - fromMs);
  const from = iso(fromMs);
  const prevFrom = iso(prevMs);
  const bucket = byMonth ? 7 : 10; // substr length: YYYY-MM or YYYY-MM-DD
  const one = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const [families, devices, licences, codes, newFamilies, newDevices, seenDevices, codesByDay, salesByMonth, perFamily, records, photos, usage, invites, settings, budget] =
    await env.DB.batch([
      one('SELECT COUNT(*) AS total, SUM(created_at >= ?1) AS inRange, SUM(created_at >= ?2 AND created_at < ?1) AS prevRange FROM families', from, prevFrom),
      one(
        `SELECT COUNT(*) AS total, SUM(created_at >= ?1) AS inRange, SUM(created_at >= ?2 AND created_at < ?1) AS prevRange,
           SUM(last_seen_at >= ?3) AS active1, SUM(last_seen_at >= ?4) AS active7, SUM(last_seen_at >= ?5) AS active30, SUM(last_seen_at >= ?1) AS activeInRange
         FROM devices`,
        from, prevFrom, iso(now - DAY_MS), iso(now - 7 * DAY_MS), iso(now - 30 * DAY_MS),
      ),
      one(
        `SELECT COUNT(*) AS total, SUM(family_id IS NOT NULL) AS inUse, COALESCE(SUM(extra_slots), 0) AS extraSlots,
           SUM(expires_at IS NULL) AS lifetime, SUM(expires_at > ?1) AS yearlyActive, SUM(expires_at <= ?1) AS expired
         FROM licences`,
        iso(now),
      ),
      one(
        `SELECT kind, source, COUNT(*) AS issued, SUM(redeemed_at IS NOT NULL) AS redeemed,
           SUM(created_at >= ?1) AS inRange, SUM(created_at >= ?2 AND created_at < ?1) AS prevRange
         FROM codes GROUP BY kind, source ORDER BY kind, source`,
        from, prevFrom,
      ),
      one(`SELECT substr(created_at, 1, ?2) AS b, COUNT(*) AS n FROM families WHERE created_at >= ?1 GROUP BY b ORDER BY b`, from, bucket),
      one(`SELECT substr(created_at, 1, ?2) AS b, COUNT(*) AS n FROM devices WHERE created_at >= ?1 GROUP BY b ORDER BY b`, from, bucket),
      one(`SELECT substr(last_seen_at, 1, ?2) AS b, COUNT(*) AS n FROM devices WHERE last_seen_at >= ?1 GROUP BY b ORDER BY b`, from, bucket),
      one(
        `SELECT substr(created_at, 1, ?2) AS b, kind, source, COUNT(*) AS issued FROM codes WHERE created_at >= ?1 GROUP BY b, kind, source ORDER BY b`,
        from, bucket,
      ),
      one(
        `SELECT substr(created_at, 1, 7) AS month, SUM(kind = 'family') AS family, SUM(kind = 'family' AND term IS NULL) AS lifetime, SUM(kind = 'slot') AS slot
         FROM codes WHERE source = 'stripe' GROUP BY month ORDER BY month DESC LIMIT 12`,
      ),
      // One row per family: phones, records, photo bytes. Only the histograms below leave the Worker.
      one(
        `SELECT (SELECT COUNT(*) FROM devices d WHERE d.family_id = f.id) AS phones,
           (SELECT COUNT(*) FROM records r WHERE r.family_id = f.id) AS records,
           (SELECT COALESCE(SUM(size), 0) FROM photos p WHERE p.family_id = f.id) AS bytes
         FROM families f`,
      ),
      one('SELECT COUNT(*) AS total FROM records'),
      one('SELECT SUM(ready = 1) AS ready, SUM(ready = 0) AS pending, COALESCE(SUM(size), 0) AS bytes FROM photos'),
      one("SELECT bytes FROM usage WHERE key = 'photo_bytes'"),
      one('SELECT COUNT(*) AS open FROM invites WHERE used_at IS NULL AND expires_at > ?', iso(now)),
      one("SELECT value FROM settings WHERE key = 'registrations'"),
      one("SELECT COUNT(*) AS devices, MAX(units) AS top, SUM(units) AS units FROM device_usage WHERE day = ? AND device_id NOT LIKE 'f:%'", iso(now).slice(0, 10)),
    ]);
  const row = (r) => r.results[0] ?? {};
  // Anonymous weekly pings from phones without a family (issue #35): the last 12 whole weeks plus
  // the current one, and how last week's phones split by bucket. Counters only, nothing per phone.
  const weeks = Array.from({ length: 13 }, (_, i) => isoWeek(new Date(now - (12 - i) * 7 * 864e5)));
  const { results: weekly } = await env.DB.prepare(
    `SELECT week, metric, bucket, n FROM usage_weekly WHERE week IN (${weeks.map(() => '?').join(',')})`,
  ).bind(...weeks).all();
  const lastWeek = weeks[11];
  const split = (metric) => weekly.filter((r) => r.week === lastWeek && r.metric === metric).map(({ bucket: b, n }) => ({ b, n }));
  const cap = Number(env.MAX_TOTAL_PHOTO_BYTES);
  const hist = (values, edges) => edges.map(([label, lo, hi]) => ({ label, n: values.filter((v) => v >= lo && v < hi).length }));
  const fams = perFamily.results;
  const sold = (r) => (r.family - r.lifetime) * PRICE_EUR.year + r.lifetime * PRICE_EUR.lifetime + r.slot * PRICE_EUR.slot;
  return json({
    at: iso(now),
    days,
    bucket: bucket === 7 ? 'month' : 'day',
    families: row(families),
    devices: row(devices),
    licences: row(licences),
    codes: codes.results,
    series: {
      newFamilies: newFamilies.results,
      newDevices: newDevices.results,
      lastSeen: seenDevices.results,
      codes: codesByDay.results,
    },
    salesByMonth: salesByMonth.results.map((r) => ({ ...r, eur: Math.round(sold(r) * 100) / 100 })),
    distributions: {
      phones: hist(fams.map((f) => f.phones), [['0', 0, 1], ['1', 1, 2], ['2', 2, 3], ['3', 3, 4], ['4', 4, 5], ['5+', 5, Infinity]]),
      records: hist(fams.map((f) => f.records), [['0–49', 0, 50], ['50–199', 50, 200], ['200–499', 200, 500], ['500–1999', 500, 2000], ['2000+', 2000, Infinity]]),
      photoMB: hist(fams.map((f) => f.bytes / 1e6), [['< 10 MB', 0, 10], ['10–50', 10, 50], ['50–100', 50, 100], ['100–200', 100, 200], ['200–300', 200, Infinity]]),
    },
    records: row(records).total ?? 0,
    photos: { ...row(photos), counted: row(usage).bytes ?? 0, cap: Number.isFinite(cap) ? cap : 9_000_000_000 },
    openInvites: row(invites).open ?? 0,
    budgetToday: row(budget),
    registrationsOpen: row(settings).value !== 'closed',
    telegram: { configured: telegramConfigured(env) },
    localUse: {
      weeks: weeks.map((w) => ({ week: w, n: weekly.find((r) => r.week === w && r.metric === 'phones')?.n ?? 0 })),
      lastWeek,
      items: split('items'),
      moves: split('moves'),
      versions: split('version').sort((x, y) => y.n - x.n),
      platforms: split('platform').sort((x, y) => y.n - x.n),
    },
  });
}

// Free-plan allowances the dashboard compares usage with (Workers Free, D1, R2, Resend Free).
// Change them here if the account moves to a paid plan.
const LIMITS = {
  workerRequestsDay: 100_000,
  d1RowsReadDay: 5_000_000,
  d1RowsWrittenDay: 100_000,
  r2ClassAMonth: 1_000_000,
  r2ClassBMonth: 10_000_000,
  r2StorageBytes: 10_000_000_000,
  emailsDay: 100,
  emailsMonth: 3_000,
};
// R2 operations by billing class (developers.cloudflare.com/r2/pricing). Deletes and aborted
// uploads are free and are not counted in either class.
const R2_CLASS_A = new Set(['ListBuckets', 'PutBucket', 'ListObjects', 'ListObjectsV2', 'PutObject', 'CopyObject', 'CompleteMultipartUpload', 'CreateMultipartUpload', 'LifecycleStorageTierTransition', 'ListMultipartUploads', 'UploadPart', 'UploadPartCopy', 'ListParts', 'PutBucketEncryption', 'PutBucketCors', 'PutBucketLifecycleConfiguration']);
const R2_CLASS_B = new Set(['HeadBucket', 'HeadObject', 'GetObject', 'UsageSummary', 'GetBucketEncryption', 'GetBucketLocation', 'GetBucketCors', 'GetBucketLifecycleConfiguration']);

const USAGE_QUERY = `query ($account: String!, $db: String!, $script: String!, $bucket: String!, $from: Date!, $to: Date!, $fromT: Time!, $toT: Time!) {
  viewer { accounts(filter: { accountTag: $account }) {
    d1: d1AnalyticsAdaptiveGroups(limit: 100, filter: { databaseId: $db, date_geq: $from, date_leq: $to }) {
      dimensions { date } sum { readQueries writeQueries rowsRead rowsWritten }
    }
    worker: workersInvocationsAdaptive(limit: 100, filter: { scriptName: $script, date_geq: $from, date_leq: $to }) {
      dimensions { date } sum { requests errors subrequests }
    }
    r2ops: r2OperationsAdaptiveGroups(limit: 1000, filter: { bucketName: $bucket, datetime_geq: $fromT, datetime_leq: $toT }) {
      dimensions { actionType } sum { requests }
    }
    r2size: r2StorageAdaptiveGroups(limit: 1, filter: { bucketName: $bucket, datetime_geq: $fromT, datetime_leq: $toT }, orderBy: [datetime_DESC]) {
      dimensions { datetime } max { payloadSize metadataSize objectCount }
    }
  } }
}`;

const RESEND_PAGES = 40; // 100 emails each: beyond the free plan's 3,000 a month
const RESEND_CACHE_S = 10 * 60;

/** Resend timestamps look like "2026-04-03 22:13:42.674981+00": make them ISO 8601. */
export function resendTime(v) {
  const iso = String(v).trim().replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  return Date.parse(iso);
}

/**
 * Resend's account-wide usage (every project on the account), from Resend's Usage API: emails
 * counted against the daily and monthly quotas (each recipient, received mail included). If that
 * API is not available to the account, the sent-email list is paged instead, counting recipients.
 * Needs RESEND_READ_KEY (full access); cached for ten minutes.
 * @returns {Promise<{day: number, month: number, dayLimit?: number|null, monthLimit?: number|null, source: string}|{error: string}>}
 */
async function resendQuota(env, fetchFn) {
  const key = env.RESEND_READ_KEY;
  if (!key) return { error: 'RESEND_READ_KEY not set' };
  const cache = globalThis.caches?.default;
  const cacheKey = new Request('https://resend-usage.internal/v2');
  const hit = await cache?.match(cacheKey);
  if (hit) return hit.json();
  const auth = { headers: { authorization: `Bearer ${key}` } };
  let out;
  try {
    const res = await fetchFn('https://api.resend.com/usage', auth);
    if (res.ok) {
      const u = (await res.json()).emails ?? {};
      out = { day: u.daily?.used ?? 0, month: u.monthly?.used ?? 0, dayLimit: u.daily?.limit ?? null, monthLimit: u.monthly?.limit ?? null, source: 'usage' };
    } else {
      out = await resendFromList(fetchFn, auth);
    }
  } catch (e) {
    return { error: publicError(e, 'resend usage failed') };
  }
  if (cache && !out.error) await cache.put(cacheKey, new Response(JSON.stringify(out), { headers: { 'cache-control': `max-age=${RESEND_CACHE_S}` } }));
  return out;
}

/** Fallback: page the sent-email list back to the start of the month, counting recipients. */
async function resendFromList(fetchFn, auth) {
  const now = new Date();
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  let day = 0, month = 0, after = null;
  for (let page = 0; page < RESEND_PAGES; page++) {
    const res = await fetchFn(`https://api.resend.com/emails?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`, auth);
    if (!res.ok) throw new UpstreamError(`resend ${res.status}`);
    const body = await res.json();
    const list = body.data ?? [];
    let older = false;
    for (const e of list) {
      const t = resendTime(e.created_at);
      if (Number.isNaN(t)) throw new UpstreamError(`unreadable date ${String(e.created_at).slice(0, 40)}`);
      if (t < monthStart) { older = true; break; }
      const units = [e.to, e.cc, e.bcc].reduce((a, r) => a + (Array.isArray(r) ? r.length : r ? 1 : 0), 0) || 1;
      month += units;
      if (t >= dayStart) day += units;
    }
    if (older || !body.has_more || !list.length) break;
    after = list[list.length - 1].id;
  }
  return { day, month, source: 'list' };
}

/**
 * Resources used, for the dashboard: Cloudflare's own analytics (Worker requests, D1 rows, R2
 * operations and storage; needs CF_ANALYTICS_TOKEN with Account Analytics: Read and CF_ACCOUNT_ID)
 * and the emails this Worker sent through Resend. Last 30 days by day, with the free-plan limits.
 */
async function usage(req, env, ctx, params, fetchFn = fetch) {
  await requireAdmin(env, req);
  const now = new Date();
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const from = day(now.getTime() - 29 * DAY_MS);
  const to = day(now.getTime());
  const month = to.slice(0, 7);
  const emails = await env.DB.prepare('SELECT day, n FROM email_usage WHERE day >= ? ORDER BY day').bind(from).all();
  const monthEmails = await env.DB.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM email_usage WHERE day >= ?').bind(`${month}-01`).first();
  const out = {
    limits: LIMITS,
    // Sent by A/R itself, counted at each send.
    emails: { byDay: emails.results, today: emails.results.find((r) => r.day === to)?.n ?? 0, month: monthEmails?.n ?? 0 },
    // The whole Resend account (every project using it), from Resend's own quota headers.
    resend: await resendQuota(env, fetchFn),
    cloudflare: null,
  };
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID) return json({ ...out, cloudflare: { configured: false } });
  try {
    const res = await fetchFn('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        query: USAGE_QUERY,
        variables: {
          account: env.CF_ACCOUNT_ID, db: env.D1_DATABASE_ID ?? '', script: env.WORKER_NAME ?? 'andata-ritorno-app', bucket: env.R2_BUCKET_NAME ?? 'andata-ritorno-photos',
          from, to, fromT: `${month}-01T00:00:00Z`, toT: now.toISOString(),
        },
      }),
    });
    const body = await res.json();
    if (!res.ok || body.errors?.length) throw new UpstreamError(body.errors?.map((e) => e.message).join('; ') || `graphql ${res.status}`);
    const acc = body.data?.viewer?.accounts?.[0] ?? {};
    const byDate = (rows, pick) => rows.map((r) => ({ day: r.dimensions.date, ...pick(r.sum) })).sort((a, b) => a.day.localeCompare(b.day));
    let classA = 0, classB = 0;
    for (const r of acc.r2ops ?? []) {
      if (R2_CLASS_A.has(r.dimensions.actionType)) classA += r.sum.requests;
      else if (R2_CLASS_B.has(r.dimensions.actionType)) classB += r.sum.requests;
    }
    const size = acc.r2size?.[0]?.max ?? {};
    out.cloudflare = {
      configured: true,
      d1: byDate(acc.d1 ?? [], (s) => ({ rowsRead: s.rowsRead, rowsWritten: s.rowsWritten, queries: s.readQueries + s.writeQueries })),
      worker: byDate(acc.worker ?? [], (s) => ({ requests: s.requests, errors: s.errors })),
      r2: { classAMonth: classA, classBMonth: classB, bytes: (size.payloadSize ?? 0) + (size.metadataSize ?? 0), objects: size.objectCount ?? 0 },
    };
  } catch (e) {
    out.cloudflare = { configured: true, error: publicError(e, 'cloudflare usage failed') };
  }
  return json(out);
}

/**
 * The Access cookie rides along on cross-site requests too: dashboard actions accept only
 * same-origin JSON, which a form on another site cannot send without a CORS preflight this Worker
 * never answers.
 */
function requireSameOriginJson(req) {
  const origin = req.headers.get('origin');
  const type = req.headers.get('content-type') ?? '';
  if (origin !== new URL(req.url).origin || !type.startsWith('application/json')) throw new HttpError(404, 'not-found');
}

/** Open or close registrations (see requireRegistrationsOpen). Body: {open: boolean}. */
async function setRegistrations(req, env) {
  await requireAdmin(env, req);
  requireSameOriginJson(req);
  const { open } = (await readJson(req, 1024)) ?? {};
  if (typeof open !== 'boolean') throw new HttpError(400, 'bad-request');
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('registrations', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1")
    .bind(open ? 'open' : 'closed')
    .run();
  return json({ registrationsOpen: open });
}

/** Sends a test message to the owner's Telegram chat, to check the bot token and chat id. */
async function testTelegram(req, env) {
  await requireAdmin(env, req);
  requireSameOriginJson(req);
  const res = await notifyOwner(env, 'A/R: messaggio di prova dalla dashboard. Le notifiche degli acquisti arriveranno qui.');
  return json({ configured: telegramConfigured(env), sent: res.ok, ...(res.ok ? {} : { error: res.error }) });
}

// ---------- abuse handling ----------
// The server cannot read what a family stores (end-to-end encryption), so a report names a family
// from outside: a family, licence or device id, or the buyer's email. The owner then freezes it
// (its phones, invites and recovery kit stop working, its licence cannot start a new family, its
// encrypted data stays for the authorities) and later purges it. Every step is logged.

const MAX_MATCHES = 10;

/** Licences matching q: an email (through its HMAC), or a licence, family or device id. */
async function findLicences(env, q) {
  if (q.includes('@')) {
    if (q.length > 320 || /[^\x20-\x7e]/.test(q)) throw new HttpError(400, 'bad-request');
    const { results } = await env.DB.prepare('SELECT id FROM licences WHERE email_hmac = ? ORDER BY created_at LIMIT ?')
      .bind(await emailHmac(env, q), MAX_MATCHES)
      .all();
    return results.map((r) => r.id);
  }
  if (!ID.test(q)) throw new HttpError(400, 'bad-request');
  const { results } = await env.DB.prepare(
    `SELECT id FROM licences WHERE id = ?1 OR family_id = ?1
       OR family_id = (SELECT family_id FROM devices WHERE id = ?1)
       OR id = (SELECT licence_id FROM families WHERE id = ?1) LIMIT ?2`,
  )
    .bind(q, MAX_MATCHES)
    .all();
  return results.map((r) => r.id);
}

/** What the owner needs to decide: sizes and dates, never names or content (all encrypted anyway). */
async function describeLicence(env, licenceId) {
  const lic = await env.DB.prepare('SELECT id, family_id, created_at, expires_at, blocked_at, email_hmac IS NOT NULL AS has_email FROM licences WHERE id = ?')
    .bind(licenceId)
    .first();
  if (!lic) return null;
  const fam = lic.family_id
    ? await env.DB.prepare(
        `SELECT f.id, f.created_at, f.frozen_at, f.records_n,
           (SELECT COUNT(*) FROM devices d WHERE d.family_id = f.id) AS devices,
           (SELECT MAX(last_seen_at) FROM devices d WHERE d.family_id = f.id) AS last_seen_at,
           (SELECT COUNT(*) FROM photos p WHERE p.family_id = f.id) AS photos,
           (SELECT COALESCE(SUM(size), 0) FROM photos p WHERE p.family_id = f.id) AS photo_bytes
         FROM families f WHERE f.id = ?`,
      )
        .bind(lic.family_id)
        .first()
    : null;
  const { results: log } = await env.DB.prepare(
    'SELECT at, admin, family_id, action, reason FROM moderation_log WHERE licence_id = ? OR family_id = ? ORDER BY id DESC LIMIT 20',
  )
    .bind(licenceId, lic.family_id ?? '')
    .all();
  return {
    licenceId: lic.id,
    createdAt: lic.created_at,
    expiresAt: lic.expires_at,
    blockedAt: lic.blocked_at,
    hasEmail: !!lic.has_email,
    family: fam && {
      id: fam.id,
      createdAt: fam.created_at,
      frozenAt: fam.frozen_at,
      devices: fam.devices,
      lastSeenAt: fam.last_seen_at,
      records: fam.records_n,
      photos: fam.photos,
      photoBytes: fam.photo_bytes,
    },
    log: log.map((r) => ({ at: r.at, admin: r.admin, familyId: r.family_id, action: r.action, reason: r.reason })),
  };
}

/** GET /api/admin/families?q=…: find a family by family, licence or device id, or buyer email. */
async function lookupFamilies(req, env) {
  await requireAdmin(env, req);
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  if (!q) throw new HttpError(400, 'bad-request');
  const ids = await findLicences(env, q);
  const out = [];
  for (const id of ids) {
    const d = await describeLicence(env, id);
    if (d) out.push(d);
  }
  return json({ results: out });
}

const ACTIONS = new Set(['freeze', 'unfreeze', 'purge']);

/**
 * POST /api/admin/moderate {licenceId, action, reason}.
 * freeze: the licence is blocked and its family (if any) frozen; open invites and licence links die.
 * unfreeze: undoes a freeze (a mistake, or a report that turned out wrong).
 * purge: deletes a frozen family's server copy (rows and photos); the licence stays blocked.
 */
async function moderate(req, env) {
  const admin = await requireAdmin(env, req);
  requireSameOriginJson(req);
  const { licenceId, action, reason } = (await readJson(req, 4096)) ?? {};
  const why = typeof reason === 'string' ? reason.trim() : '';
  if (!ID.test(licenceId ?? '') || !ACTIONS.has(action) || why.length < 3 || why.length > 500) throw new HttpError(400, 'bad-request');
  const lic = await env.DB.prepare('SELECT id, family_id, blocked_at FROM licences WHERE id = ?').bind(licenceId).first();
  if (!lic) throw new HttpError(404, 'not-found');
  const familyId = lic.family_id;
  const at = new Date().toISOString();
  const log = env.DB.prepare('INSERT INTO moderation_log (at, admin, family_id, licence_id, action, reason) VALUES (?, ?, ?, ?, ?, ?)').bind(
    at,
    admin,
    familyId,
    licenceId,
    action,
    why,
  );
  // Freeze and unfreeze name the family through the licence inside the transaction: a licence
  // restart that committed after the read above moved it to a new family, and that one is the
  // family to freeze. The log records the family the transaction acted on.
  const current = '(SELECT family_id FROM licences WHERE id = ?)';
  const logNow = env.DB.prepare(
    `INSERT INTO moderation_log (at, admin, family_id, licence_id, action, reason) VALUES (?, ?, ${current}, ?, ?, ?)`,
  ).bind(at, admin, licenceId, licenceId, action, why);
  if (action === 'freeze') {
    await env.DB.batch([
      env.DB.prepare('UPDATE licences SET blocked_at = COALESCE(blocked_at, ?) WHERE id = ?').bind(at, licenceId),
      env.DB.prepare(`UPDATE families SET frozen_at = COALESCE(frozen_at, ?) WHERE id = ${current}`).bind(at, licenceId),
      env.DB.prepare(`DELETE FROM invites WHERE family_id = ${current}`).bind(licenceId),
      env.DB.prepare('UPDATE licence_links SET used_at = ? WHERE licence_id = ? AND used_at IS NULL').bind(at, licenceId),
      logNow,
    ]);
  } else if (action === 'unfreeze') {
    await env.DB.batch([
      env.DB.prepare('UPDATE licences SET blocked_at = NULL WHERE id = ?').bind(licenceId),
      env.DB.prepare(`UPDATE families SET frozen_at = NULL WHERE id = ${current}`).bind(licenceId),
      logNow,
    ]);
  } else {
    // Two steps on purpose: only what was frozen first can be purged.
    if (!lic.blocked_at) throw new HttpError(409, 'not-frozen');
    if (familyId) {
      // Guarded on the licence, not the family row: the purge deletes that row before the devices.
      // Freeze and unfreeze set both together, so a blocked licence means a frozen family.
      const blocked = 'EXISTS (SELECT 1 FROM licences WHERE id = ? AND blocked_at IS NOT NULL)';
      const done = await env.DB.batch(purgeStatements(env.DB, familyId, blocked, [licenceId]));
      if (done.at(-2).meta.changes !== 1) throw new HttpError(409, 'not-frozen');
      await purgePhotos(env, familyId);
    }
    await log.run();
  }
  return json({ result: await describeLicence(env, licenceId) });
}

export const adminRoutes = {
  'GET /api/admin/families': lookupFamilies,
  'POST /api/admin/moderate': moderate,
  'GET /api/admin/stats': stats,
  'GET /api/admin/usage': usage,
  'POST /api/admin/registrations': setRegistrations,
  'POST /api/admin/telegram/test': testTelegram,
};
