// Password in comune (Impostazioni → Password in comune): bollette, Wi-Fi, portali usati da tutti.
// - Nome utente, password e note cifrati (AES-GCM, chiave dal segreto CHIAVE_CREDENZIALI), legati alla loro riga.
// - Non fanno parte dello stato dell'app né della copia dei dati, e non passano dalla coda delle modifiche: sul
//   dispositivo non resta niente. L'elenco non contiene le password: ognuna si chiede quando serve, e resta nel registro.
// - Tutti aggiungono e modificano; solo gli amministratori eliminano. Serve sempre il PIN dell'app.

import { OpError } from './ops.js';
import { hasSecret, openJson, sealJson } from './secrets.js';

const MAX_ACCOUNTS = 200;
const purpose = (id) => `password:${id}`;
const ID = /^[A-Za-z0-9-]{8,64}$/;

function needSecret(env) {
  if (!hasSecret(env)) throw new OpError(503, 'secret', 'Manca il segreto CHIAVE_CREDENZIALI su Cloudflare.');
}

async function open(env, row) {
  try {
    return await openJson(env, purpose(row.id), row.sealed);
  } catch {
    return null; // segreto cambiato o dato alterato: la voce si vede, il contenuto va riscritto
  }
}

const log = (db, user, id, action, portal) => db.prepare("INSERT INTO audit_log (at, user_email, entity, entity_id, action, changes) VALUES (?, ?, 'account', ?, ?, ?)")
  .bind(new Date().toISOString(), user.email, id, action, JSON.stringify({ portal }));

/** Elenco senza password. Gli amministratori vedono anche gli ultimi movimenti (mai le password). */
export async function listAccounts(db, env, user) {
  needSecret(env);
  const rows = (await db.prepare('SELECT * FROM shared_accounts').all()).results || [];
  const accounts = await Promise.all(rows.map(async (r) => {
    const x = await open(env, r);
    return { id: r.id, portal: r.portal, username: x ? x.username : '', notes: x ? x.notes : '', broken: !x, has_password: Boolean(x && x.password),
      version: r.version, updated_at: r.updated_at, updated_by: r.updated_by };
  }));
  accounts.sort((a, b) => a.portal.localeCompare(b.portal, 'it'));
  const events = user.role === 'admin'
    ? ((await db.prepare("SELECT at, user_email, entity, action, changes FROM audit_log WHERE entity IN ('account', 'pin') ORDER BY id DESC LIMIT 40").all()).results || [])
      .map((e) => { let portal = null; try { portal = JSON.parse(e.changes || '{}').portal || null; } catch { /* riga senza dettagli */ } return { at: e.at, user_email: e.user_email, entity: e.entity, action: e.action, portal }; })
    : [];
  return { accounts, events };
}

/** Una password, su richiesta: chi l'ha letta e quando resta nel registro. */
export async function revealAccount(db, env, user, id) {
  needSecret(env);
  const row = ID.test(String(id)) ? await db.prepare('SELECT * FROM shared_accounts WHERE id = ?').bind(id).first() : null;
  if (!row) throw new OpError(404, 'not_found', 'Questa voce non c’è più.');
  const x = await open(env, row);
  if (!x) throw new OpError(409, 'broken', 'Questa password non si può più leggere: scrivila di nuovo.');
  await log(db, user, row.id, 'reveal', row.portal).run();
  return { password: x.password };
}

function clean(input) {
  const line = (v, max, label, required = false) => {
    if (v !== undefined && v !== null && typeof v !== 'string') throw new OpError(400, 'validation', `${label} non valido.`);
    const s = String(v ?? '').trim();
    if (required && !s) throw new OpError(400, 'validation', `${label}: campo obbligatorio.`);
    if (s.length > max) throw new OpError(400, 'validation', `${label}: massimo ${max} caratteri.`);
    if (/[\u0000-\u001f\u007f]/.test(s)) throw new OpError(400, 'validation', `${label} non valido.`);
    return s;
  };
  const out = { portal: line(input.portal, 80, 'Nome del portale', true), username: line(input.username, 200, 'Nome utente') };
  if (input.password !== undefined) {
    // La password si tiene esattamente com'è scritta (anche gli spazi).
    if (typeof input.password !== 'string' || input.password.length > 500 || /[\u0000-\u001f\u007f]/.test(input.password)) throw new OpError(400, 'validation', 'Password non valida (massimo 500 caratteri).');
    out.password = input.password;
  }
  const notes = String(input.notes ?? '').replace(/\r\n?/g, '\n').trim();
  if (notes.length > 1000) throw new OpError(400, 'validation', 'Note: massimo 1000 caratteri.');
  out.notes = notes;
  return out;
}

/** Aggiunge (id nuovo, version assente) o modifica una voce. Senza `password` nella modifica resta quella di prima. */
export async function saveAccount(db, env, user, input) {
  needSecret(env);
  if (!input || typeof input !== 'object' || !ID.test(String(input.id))) throw new OpError(400, 'validation', 'Richiesta non valida.');
  const { id } = input;
  const v = clean(input);
  const at = new Date().toISOString();
  if (input.version === undefined) {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM shared_accounts').first();
    if (n.n >= MAX_ACCOUNTS) throw new OpError(400, 'validation', `Al massimo ${MAX_ACCOUNTS} voci.`);
    const sealed = await sealJson(env, purpose(id), { username: v.username, password: v.password || '', notes: v.notes });
    const r = await db.prepare('INSERT INTO shared_accounts (id, portal, sealed, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING id')
      .bind(id, v.portal, sealed, at, user.email, at, user.email).first();
    if (r) await log(db, user, id, 'create', v.portal).run(); // già salvata: richiesta ripetuta per la rete, niente doppione
    return { id };
  }
  const row = await db.prepare('SELECT * FROM shared_accounts WHERE id = ?').bind(id).first();
  if (!row) throw new OpError(404, 'not_found', 'Questa voce non c’è più.');
  const old = await open(env, row);
  if (!old && v.password === undefined) throw new OpError(400, 'validation', 'Scrivi di nuovo la password.');
  const sealed = await sealJson(env, purpose(id), { username: v.username, password: v.password === undefined ? old.password : v.password, notes: v.notes });
  const r = await db.prepare('UPDATE shared_accounts SET portal = ?, sealed = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ? RETURNING id')
    .bind(v.portal, sealed, at, user.email, id, Number(input.version) || 0).first();
  if (!r) throw new OpError(409, 'conflict', 'Qualcun altro ha appena cambiato questa voce: chiudi e riapri.');
  await log(db, user, id, 'update', v.portal).run();
  return { id };
}

export async function deleteAccount(db, user, id) {
  if (user.role !== 'admin') throw new OpError(403, 'forbidden', 'Solo l’amministratore può eliminare una voce.');
  const row = ID.test(String(id)) ? await db.prepare('DELETE FROM shared_accounts WHERE id = ? RETURNING id, portal').bind(id).first() : null;
  if (!row) throw new OpError(404, 'not_found', 'Questa voce non c’è più.');
  await log(db, user, row.id, 'delete', row.portal).run();
  return { id: row.id };
}
