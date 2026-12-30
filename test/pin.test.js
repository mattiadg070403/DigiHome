// PIN dell'app e password in comune: prove di sicurezza sul server vero (worker), con dati inventati.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, addUser } from './d1.js';
import worker from '../src/worker.js';
import { _resetCertCache } from '../src/auth.js';
import { IDLE_MS, LOCK_MS, pinGate, setPin, unlock } from '../src/pin.js';
import { readExport } from '../src/state.js';

const TEAM = 'https://prova.cloudflareaccess.com';
const AUD = 'aud';
const ORIGIN = 'https://gestione.example.invalid';
const PIN = '482915';
const enc = new TextEncoder();
const b64 = (b) => Buffer.from(b).toString('base64url');
let kp; let jwk;
beforeEach(async () => {
  if (!kp) {
    kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1' };
  }
  _resetCertCache();
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }));
});
async function jwt(email, ageS = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const p = `${b64(enc.encode(JSON.stringify({ alg: 'RS256', kid: 'k1' })))}.${b64(enc.encode(JSON.stringify({ aud: [AUD], email, exp: now + 600, iat: now - ageS, iss: TEAM })))}`;
  return `${p}.${b64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, enc.encode(p))))}`;
}
async function setup() {
  const db = freshDb();
  const admin = await addUser(db, { email: 'admin@example.invalid', name: 'Capo', role: 'admin' });
  const collab = await addUser(db, { email: 'collab@example.invalid', name: 'Aiuto', role: 'collaboratore' });
  const env = { DB: db, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, APP_ENV: 'prova', CHIAVE_CREDENZIALI: 'segreto-inventato-per-le-prove-0123456789',
    ASSETS: { fetch: async () => new Response('x', { headers: { 'Content-Type': 'text/html' } }) } };
  return { db, env, admin, collab };
}
/** Un dispositivo: ricorda il cookie come farebbe il browser. */
function device(env, email, { ageS = 3600 } = {}) {
  let cookie = '';
  const call = async (path, body, { origin = ORIGIN, active = true, method } = {}) => {
    const headers = { 'Cf-Access-Jwt-Assertion': await jwt(email, ageS), Origin: origin, Cookie: cookie };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (active) headers['X-Attivo'] = '1';
    const r = await worker.fetch(new Request(ORIGIN + path, { method: method || (body === undefined ? 'GET' : 'POST'), headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const sc = r.headers.get('Set-Cookie');
    if (sc) { call.setCookie = sc; cookie = sc.split(';')[0]; }
    return { status: r.status, body: await r.json(), headers: r.headers };
  };
  Object.defineProperty(call, 'cookie', { get: () => cookie, set: (v) => { cookie = v; } });
  return call;
}

test('senza PIN scelto l’app funziona come prima, ma le password in comune restano chiuse', async () => {
  const { env } = await setup();
  const a = device(env, 'admin@example.invalid');
  const st = await a('/api/state');
  assert.equal(st.status, 200);
  assert.equal(st.body.pinSet, false);
  assert.equal((await a('/api/accounts')).body.code, 'pin_missing');
  assert.equal((await a('/api/accounts', { id: 'voce-0001', portal: 'Luce' })).status, 409);
});

test('scelto il PIN: ogni indirizzo dei dati risponde 423 finché non si inserisce, su ogni dispositivo', async () => {
  const { env, db } = await setup();
  const a = device(env, 'admin@example.invalid');
  assert.equal((await device(env, 'collab@example.invalid')('/api/pin/set', { pin: PIN })).status, 403);
  assert.equal((await a('/api/pin/set', { pin: PIN })).status, 200);
  assert.equal((await a('/api/state')).status, 200); // chi lo sceglie resta dentro
  const c = device(env, 'collab@example.invalid');
  for (const p of ['/api/state', '/api/state?rev=1', '/api/export', '/api/export/ricevute/2026', '/api/accounts', '/api/bookings/abcdefgh1/guests', '/api/bookings/abcdefgh1/history',
    '/api/receipts/abcdefgh1', '/api/contracts/abcdefgh1', '/api/dms?house=faro-blu', '/api/places?q=x', '/api/qualunque']) {
    const r = await c(p);
    assert.deepEqual([r.status, r.body.code, Object.keys(r.body).includes('bookings')], [423, 'pin', false], p);
  }
  for (const p of ['/api/ops', '/api/guests', '/api/contracts', '/api/alloggiati/send', '/api/alloggiati/credentials', '/api/accounts', '/api/accounts/reveal', '/api/accounts/delete', '/api/calendars/sync', '/api/market/refresh', '/api/demo']) {
    assert.equal((await c(p, { x: 1 })).status, 423, p);
  }
  assert.equal((await c('/api/pin/unlock', { pin: PIN })).status, 200);
  assert.equal((await c('/api/state')).status, 200);
  // Cookie protetto: non leggibile dagli script, solo https, solo da questo sito.
  assert.match(c.setCookie, /^__Host-dh_pin=[0-9a-f]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=/);
  // Nel database né il PIN né il codice del cookie.
  const dump = JSON.stringify([db.sqlite.prepare('SELECT * FROM app_pin').all(), db.sqlite.prepare('SELECT * FROM pin_sessions').all(), db.sqlite.prepare('SELECT * FROM audit_log').all()]);
  assert.ok(!dump.includes(PIN) && !dump.includes(c.cookie.split('=')[1]));
});

test('il cookie di una persona non vale per un’altra; inventato o rubato da un sito esterno non serve', async () => {
  const { env } = await setup();
  const a = device(env, 'admin@example.invalid');
  await a('/api/pin/set', { pin: PIN });
  const c = device(env, 'collab@example.invalid');
  c.cookie = a.cookie;
  assert.equal((await c('/api/state')).status, 423);
  c.cookie = `__Host-dh_pin=${'a'.repeat(64)}`;
  assert.equal((await c('/api/state')).status, 423);
  assert.equal((await c('/api/pin/unlock', { pin: PIN }, { origin: 'https://altro.invalid' })).status, 403);
  assert.equal((await c('/api/pin/unlock', undefined)).status, 405);
  // Senza l'accesso di Cloudflare il PIN giusto non basta.
  const r = await worker.fetch(new Request(`${ORIGIN}/api/pin/unlock`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: PIN }) }), env);
  assert.equal(r.status, 401);
});

test('PIN sbagliati: 5 tentativi poi 15 minuti, anche con tante richieste insieme; vale per persona', async () => {
  const { env, db, admin, collab } = await setup();
  await setPin(db, env, admin, { pin: PIN });
  const t0 = Date.now();
  const res = await Promise.all(Array.from({ length: 30 }, (_, i) => unlock(db, env, collab, String(100000 + i), t0).then(() => 'dentro', (e) => e.code)));
  assert.equal(res.filter((x) => x === 'pin_wrong').length, 4);
  assert.equal(res.filter((x) => x === 'pin_wait').length, 26);
  await assert.rejects(unlock(db, env, collab, PIN, t0 + 60000), /Troppi PIN sbagliati: riprova tra 14 minuti/); // anche quello giusto aspetta
  await assert.rejects(unlock(db, env, collab, PIN, t0 + LOCK_MS - 1), /1 minuto/);
  assert.match(await unlock(db, env, admin, PIN, t0), /dh_pin/); // gli altri entrano
  assert.match(await unlock(db, env, collab, PIN, t0 + LOCK_MS + 1), /dh_pin/);
  assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM audit_log WHERE entity = 'pin' AND action = 'blocked'").get().n, 1);
  // Dopo il PIN giusto si riparte da zero.
  await assert.rejects(unlock(db, env, collab, '000001', t0 + LOCK_MS + 5), /Restano 4 tentativi/);
  for (const p of ['12345', '1234567', 'abcdef', 482915, null, undefined, { a: 1 }, '48291५']) await assert.rejects(unlock(db, env, admin, p), /6 cifre/);
});

test('20 minuti senza uso: si chiude; usandola resta aperta; il controllo automatico dei dati non la allunga', async () => {
  const { env, db, admin } = await setup();
  const t0 = Date.now();
  const cookie = (await setPin(db, env, admin, { pin: PIN }, { now: t0 })).split(';')[0];
  const gate = (min, active) => pinGate(db, new Request(ORIGIN, { headers: { Cookie: `altro=1; ${cookie}`, ...(active ? { 'X-Attivo': '1' } : {}) } }), admin, { now: t0 + min * 60000 });
  for (let m = 1; m <= 20; m++) assert.equal((await gate(m, false)).open, true, `minuto ${m}`);
  assert.equal((await gate(22, false)).open, false);
  assert.equal((await gate(19, true)).open, true);
  assert.equal((await gate(38, true)).open, true);
  assert.equal((await gate(57, false)).open, true);
  assert.equal((await gate(60, true)).open, false); // scaduta: usarla non la riapre
  assert.ok(IDLE_MS === 20 * 60 * 1000);
});

test('Blocca, cambio del PIN e PIN dimenticato', async () => {
  const { env } = await setup();
  const a = device(env, 'admin@example.invalid');
  const c = device(env, 'collab@example.invalid');
  await a('/api/pin/set', { pin: PIN });
  await c('/api/pin/unlock', { pin: PIN });
  // Blocca adesso: il vecchio cookie non vale più nemmeno se qualcuno lo ha copiato.
  const old = c.cookie;
  await c('/api/pin/lock', {});
  c.cookie = old;
  assert.equal((await c('/api/state')).status, 423);
  await c('/api/pin/unlock', { pin: PIN });
  // Cambio: serve quello attuale, niente PIN facili, e gli altri dispositivi si chiudono.
  assert.equal((await a('/api/pin/set', { pin: '739164' })).status, 400);
  assert.equal((await a('/api/pin/set', { pin: '739164', current: '999999' })).body.code, 'pin_wrong');
  for (const p of ['111111', '123456', '654321', '121212', '123123', '12345']) assert.equal((await a('/api/pin/set', { pin: p, current: PIN })).status, 400, p);
  assert.equal((await a('/api/pin/set', { pin: '739164', current: PIN })).status, 200);
  assert.equal((await a('/api/state')).status, 200);
  assert.equal((await c('/api/state')).status, 423);
  assert.equal((await c('/api/pin/unlock', { pin: PIN })).body.code, 'pin_wrong');
  assert.equal((await c('/api/pin/unlock', { pin: '739164' })).status, 200);
  // Dimenticato: solo un amministratore rientrato da meno di 10 minuti con il codice via email.
  assert.equal((await device(env, 'admin@example.invalid', { ageS: 3600 })('/api/state')).body.canReset, false);
  assert.equal((await device(env, 'admin@example.invalid', { ageS: 3600 })('/api/pin/set', { pin: '805172' })).status, 400);
  const cf = device(env, 'collab@example.invalid', { ageS: 5 });
  assert.equal((await cf('/api/state')).body.canReset, false);
  assert.equal((await cf('/api/pin/set', { pin: '805172' })).status, 403);
  const fresh = device(env, 'admin@example.invalid', { ageS: 5 });
  assert.equal((await fresh('/api/state')).body.canReset, true);
  assert.equal((await fresh('/api/pin/set', { pin: '805172' })).status, 200);
  assert.equal((await fresh('/api/state')).status, 200);
});

test('password in comune: cifrate, mai nell’elenco, nello stato, nella copia dei dati o nel registro; chi le legge resta segnato', async () => {
  const { env, db } = await setup();
  const a = device(env, 'admin@example.invalid');
  const c = device(env, 'collab@example.invalid');
  await a('/api/pin/set', { pin: PIN });
  await c('/api/pin/unlock', { pin: PIN });
  const PW = ' Pa$$w0rd <b>"é" ';
  const id = 'voce-inventata-1';
  assert.equal((await c('/api/accounts', { id, portal: 'Luce', username: 'utente.segreto', password: PW, notes: 'codice cliente 777' })).status, 200);
  assert.equal((await c('/api/accounts', { id, portal: 'Luce', username: 'utente.segreto', password: PW, notes: '' })).status, 200); // ripetuta: niente doppione
  const list = await c('/api/accounts');
  assert.equal(list.body.accounts.length, 1);
  assert.deepEqual([list.body.accounts[0].username, list.body.accounts[0].has_password, list.body.accounts[0].notes], ['utente.segreto', true, 'codice cliente 777']);
  assert.deepEqual(list.body.events, []); // il registro lo vede solo l'amministratore
  assert.equal(list.headers.get('Cache-Control'), 'no-store');
  assert.equal((await c('/api/accounts/reveal', { id })).body.result.password, PW);
  const raw = JSON.stringify(db.sqlite.prepare('SELECT * FROM shared_accounts').all());
  const everywhere = [JSON.stringify(list.body), raw, JSON.stringify(await readExport(db)), JSON.stringify((await c('/api/state')).body), JSON.stringify(db.sqlite.prepare('SELECT * FROM audit_log').all())];
  for (const t of everywhere) assert.ok(!t.includes('w0rd'), 'la password non deve comparire');
  assert.ok(!raw.includes('utente.segreto') && !raw.includes('777'));
  const ev = (await a('/api/accounts')).body.events;
  assert.ok(ev.some((e) => e.action === 'reveal' && e.user_email === 'collab@example.invalid' && e.portal === 'Luce'));
  // Modifica senza password: resta quella di prima. Versione vecchia: rifiutata.
  assert.equal((await a('/api/accounts', { id, version: 1, portal: 'Luce casa', username: 'nuovo', notes: '' })).status, 200);
  assert.equal((await a('/api/accounts/reveal', { id })).body.result.password, PW);
  assert.equal((await c('/api/accounts', { id, version: 1, portal: 'X', username: '', notes: '' })).status, 409);
  // Eliminare: solo l'amministratore.
  assert.equal((await c('/api/accounts/delete', { id })).status, 403);
  assert.equal((await a('/api/accounts/delete', { id })).status, 200);
  assert.equal((await a('/api/accounts/reveal', { id })).status, 404);
});

test('password in comune: dati non validi rifiutati; testo cifrato spostato su un’altra voce o segreto cambiato non si leggono', async () => {
  const { env, db } = await setup();
  const a = device(env, 'admin@example.invalid');
  await a('/api/pin/set', { pin: PIN });
  const ok = { id: 'voce-0001', portal: 'Uno', username: 'u', password: 'p1', notes: '' };
  for (const bad of [{ ...ok, portal: ' ' }, { ...ok, portal: 'x'.repeat(81) }, { ...ok, id: "a' OR 1=1" }, { ...ok, password: 5 }, { ...ok, password: 'x'.repeat(501) }, { ...ok, username: { a: 1 } }, { ...ok, notes: 'x'.repeat(1001) }, [], null]) {
    assert.equal((await a('/api/accounts', bad)).status, 400, JSON.stringify(bad)?.slice(0, 60));
  }
  assert.equal((await a('/api/accounts', { ...ok, portal: "Rob'); DROP TABLE shared_accounts;--" })).status, 200);
  await a('/api/accounts', { ...ok, id: 'voce-0002', portal: 'Due', password: 'p2' });
  db.sqlite.exec("UPDATE shared_accounts SET sealed = (SELECT sealed FROM shared_accounts WHERE id = 'voce-0002') WHERE id = 'voce-0001'");
  assert.equal((await a('/api/accounts/reveal', { id: 'voce-0001' })).body.code, 'broken');
  assert.equal((await a('/api/accounts/reveal', { id: 'voce-0002' })).body.result.password, 'p2');
  assert.equal((await a('/api/accounts')).body.accounts.find((x) => x.id === 'voce-0001').broken, true);
});

test('app: chiusa la porta anche al service worker e alla memoria del dispositivo', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /startsWith\('\/api\/'\)/);
  const view = readFileSync(new URL('../public/js/views/accounts.js', import.meta.url), 'utf8') + readFileSync(new URL('../public/js/lock.js', import.meta.url), 'utf8');
  assert.doesNotMatch(view, /localStorage|sessionStorage|indexedDB|innerHTML|store\.mutate|ctx\.act/);
});
