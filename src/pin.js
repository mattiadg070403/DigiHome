// PIN di accesso all'app: oltre a Cloudflare Access (chi sei), un PIN di 6 cifre uguale per tutti, scelto
// dall'amministratore. Lo controlla il server: senza PIN valido nessun dato esce dalle /api/.
//
// - L'accesso dura 20 minuti dall'ultimo uso (l'app segnala l'uso con l'intestazione X-Attivo; il controllo dei dati
//   ogni 30 secondi da solo non lo allunga).
// - Dopo 5 PIN sbagliati si aspetta 15 minuti (per persona). Il tentativo si conta PRIMA di confrontare: tante richieste
//   insieme non danno tentativi in più.
// - Cambiare il PIN chiude tutti gli accessi aperti. Se si dimentica: un amministratore appena rientrato con il codice
//   via email (token di Access di meno di 10 minuti) ne sceglie uno nuovo.

import { OpError } from './ops.js';
import { SECRET_NAME, hasSecret } from './secrets.js';

const COOKIE = '__Host-dh_pin';
export const IDLE_MS = 20 * 60 * 1000;
const GRACE_MS = 90 * 1000; // l'app conta dal tocco, il server dall'ultima richiesta: un margine per non chiudere prima
const TOUCH_MS = 60 * 1000;
export const MAX_FAILS = 5;
export const LOCK_MS = 15 * 60 * 1000;
const FRESH_LOGIN_MS = 10 * 60 * 1000;
const enc = new TextEncoder();

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function pinHash(env, salt, pin) {
  const key = await crypto.subtle.importKey('raw', enc.encode(`digihome-pin-v1:${env[SECRET_NAME]}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${salt}:${pin}`)));
}

/** Confronto che non rivela con il tempo quanti caratteri sono giusti. */
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function cookieToken(request) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) {
      const v = part.slice(i + 1).trim();
      return /^[0-9a-f]{64}$/.test(v) ? v : null;
    }
  }
  return null;
}
const setCookie = (token) => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=86400`;
export const CLEAR_COOKIE = `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`;

const canReset = (user, issuedAt, now) => user.role === 'admin' && typeof issuedAt === 'number' && now - issuedAt * 1000 < FRESH_LOGIN_MS;

const log = (db, user, action, now) => db.prepare("INSERT INTO audit_log (at, user_email, entity, entity_id, action, changes) VALUES (?, ?, 'pin', 'app', ?, NULL)")
  .bind(new Date(now).toISOString(), user.email, action);

/**
 * L'accesso con il PIN è aperto? { required: false } se il PIN non è ancora stato scelto;
 * altrimenti { required: true, open, canReset }.
 */
export async function pinGate(db, request, user, { issuedAt = null, now = Date.now() } = {}) {
  const pin = await db.prepare('SELECT 1 AS x FROM app_pin WHERE id = 1').first();
  if (!pin) return { required: false, open: true };
  const token = cookieToken(request);
  let open = false;
  if (token) {
    const h = await sha(token);
    const s = await db.prepare('SELECT user_id, last_seen FROM pin_sessions WHERE token_hash = ?').bind(h).first();
    open = Boolean(s && s.user_id === user.id && now - s.last_seen < IDLE_MS + GRACE_MS);
    if (open && request.headers.get('X-Attivo') === '1' && now - s.last_seen > TOUCH_MS) {
      await db.prepare('UPDATE pin_sessions SET last_seen = ? WHERE token_hash = ?').bind(now, h).run();
    }
  }
  return { required: true, open, canReset: canReset(user, issuedAt, now) };
}

async function openSession(db, user, now, extra = []) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([...extra,
    db.prepare('DELETE FROM pin_sessions WHERE last_seen < ?').bind(now - IDLE_MS - GRACE_MS),
    db.prepare('INSERT INTO pin_sessions (token_hash, user_id, last_seen) VALUES (?, ?, ?)').bind(await sha(token), user.id, now),
    db.prepare('DELETE FROM pin_attempts WHERE user_id = ?').bind(user.id)]);
  return setCookie(token);
}

const waitText = (until, now) => {
  const m = Math.max(1, Math.ceil((until - now) / 60000));
  return `Troppi PIN sbagliati: riprova tra ${m} ${m === 1 ? 'minuto' : 'minuti'}.`;
};

/** Controlla un PIN contando il tentativo. Lancia un errore se è sbagliato o se bisogna aspettare. */
async function checkPin(db, env, user, pin, now) {
  if (!hasSecret(env)) throw new OpError(503, 'secret', 'Manca il segreto CHIAVE_CREDENZIALI su Cloudflare.');
  const cur = await db.prepare('SELECT hash, salt FROM app_pin WHERE id = 1').first();
  if (!cur) throw new OpError(409, 'pin_missing', 'Il PIN non è ancora stato scelto.');
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) throw new OpError(400, 'validation', 'Il PIN è di 6 cifre.');
  // Prima si conta il tentativo (in una sola istruzione), poi si confronta.
  const row = await db.prepare(`INSERT INTO pin_attempts (user_id, fails, at, locked_until) VALUES (?1, 1, ?2, NULL)
    ON CONFLICT (user_id) DO UPDATE SET
      fails = CASE WHEN locked_until IS NOT NULL OR at < ?2 - ?3 THEN 1 ELSE fails + 1 END,
      locked_until = CASE WHEN locked_until IS NULL AND at >= ?2 - ?3 AND fails + 1 >= ?4 THEN ?2 + ?3 ELSE NULL END,
      at = ?2
    WHERE locked_until IS NULL OR locked_until <= ?2
    RETURNING fails, locked_until`).bind(user.id, now, LOCK_MS, MAX_FAILS).first();
  if (!row) {
    const l = await db.prepare('SELECT locked_until FROM pin_attempts WHERE user_id = ?').bind(user.id).first();
    throw new OpError(429, 'pin_wait', waitText(l ? l.locked_until : now + LOCK_MS, now));
  }
  if (same(await pinHash(env, cur.salt, pin), cur.hash)) return;
  if (row.locked_until) {
    await log(db, user, 'blocked', now).run();
    throw new OpError(429, 'pin_wait', waitText(row.locked_until, now));
  }
  const left = MAX_FAILS - row.fails;
  throw new OpError(401, 'pin_wrong', `PIN sbagliato. ${left === 1 ? 'Resta 1 tentativo' : `Restano ${left} tentativi`}.`);
}

/** Apre l'accesso con il PIN giusto. Restituisce il cookie. */
export async function unlock(db, env, user, pin, now = Date.now()) {
  await checkPin(db, env, user, pin, now);
  return openSession(db, user, now);
}

/** Chiude l'accesso di questo dispositivo (20 minuti senza uso, oppure Blocca). */
export async function lock(db, request) {
  const token = cookieToken(request);
  if (token) await db.prepare('DELETE FROM pin_sessions WHERE token_hash = ?').bind(await sha(token)).run();
}

const WEAK = /^(\d)\1{5}$|^(\d{2})\2{2}$|^(\d{3})\3$/;
const weak = (p) => WEAK.test(p) || '01234567890'.includes(p) || '09876543210'.includes(p);

/**
 * Sceglie o cambia il PIN (solo amministratore). Se c'è già: serve il PIN attuale, oppure essere appena rientrati
 * con il codice via email. Chiude tutti gli accessi aperti e apre quello di chi lo ha cambiato.
 */
export async function setPin(db, env, user, { pin, current } = {}, { issuedAt = null, now = Date.now() } = {}) {
  if (user.role !== 'admin') throw new OpError(403, 'forbidden', 'Solo l’amministratore può scegliere il PIN.');
  if (!hasSecret(env)) throw new OpError(503, 'secret', 'Manca il segreto CHIAVE_CREDENZIALI su Cloudflare.');
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) throw new OpError(400, 'validation', 'Il PIN è di 6 cifre.');
  if (weak(pin)) throw new OpError(400, 'validation', 'PIN troppo facile da indovinare: evita cifre uguali, ripetute o in fila.');
  const exists = await db.prepare('SELECT 1 AS x FROM app_pin WHERE id = 1').first();
  if (exists && !(current === undefined && canReset(user, issuedAt, now))) await checkPin(db, env, user, current, now);
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await pinHash(env, salt, pin);
  return openSession(db, user, now, [
    db.prepare(`INSERT INTO app_pin (id, hash, salt, set_at, set_by) VALUES (1, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET hash = excluded.hash, salt = excluded.salt, set_at = excluded.set_at, set_by = excluded.set_by`)
      .bind(hash, salt, new Date(now).toISOString(), user.email),
    db.prepare('DELETE FROM pin_sessions'),
    db.prepare('DELETE FROM pin_attempts'),
    log(db, user, exists ? 'change' : 'set', now),
  ]);
}
