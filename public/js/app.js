// Avvio dell'app: menu, percorsi, indicatore di salvataggio, messaggi.

import { h, icon } from './dom.js';
import { createStore } from './store.js';
import { APP_VERSION } from '../shared/version.js';
import { timeRome, todayRome } from '../shared/dates.js';

// Schermata fissa (richiesta di Mattia, 26/11): niente zoom con due dita né con il doppio tocco, come un'app.
// Safari su iPad e iPhone ignora user-scalable=no nel viewport: si fermano i gesti di zoom.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
import { checkinOverdue, extrasOf } from '../shared/booking.js';
import { renderToday } from './views/today.js';
import { renderBookings } from './views/bookings.js';
import { renderDetail, renderFlow } from './views/detail.js';
import { renderSettings } from './views/settings.js';
import { renderArchive } from './views/archive.js';
import { renderQuote } from './views/quote.js';
import { renderAccounting } from './views/accounting.js';
import { forgetAccounts, renderAccounts } from './views/accounts.js';
import { createIdle, createLock } from './lock.js';

const REFRESH_MS = 30000;

// Ricaricare apposta (Accedi, Aggiorna, Riprova) non deve far comparire la domanda "Vuoi uscire?".
let leavingOnPurpose = false;
function reloadApp() {
  leavingOnPurpose = true;
  location.reload();
}

function readPref(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}
function writePref(key, value) {
  try { localStorage.setItem(key, value); } catch { /* preferenza non salvata: nessun problema */ }
}

// PIN dell'app: 20 minuti senza toccarla e si blocca (il server controlla per conto suo).
const idle = createIdle({ onIdle: () => lockNow() });
const store = createStore({ wasUsed: () => idle.take() });
let started = false;
const lockScreen = createLock({ store, onUnlocked: () => { idle.touch(); store.unlocked().then(start); } });
for (const type of ['pointerdown', 'keydown', 'touchmove', 'wheel', 'input']) {
  document.addEventListener(type, () => { if (!store.locked) idle.touch(); }, { passive: true, capture: true });
}
/** Blocca subito: copre lo schermo e chiude l'accesso anche sul server. */
function lockNow() {
  if (store.locked || !store.info.pinSet) return;
  store.request('/api/pin/lock', { method: 'POST', body: {} }).catch(() => {}); // senza rete scade comunque da solo
  store.lock();
}
/** Dopo i primi dati (e il PIN): riparte quello che era rimasto in sospeso sul dispositivo. */
function start() {
  if (started || !store.data.me) return;
  started = true;
  const n = store.resume();
  if (n) toast(`${n === 1 ? 'Una modifica rimasta in sospeso viene salvata ora' : `${n} modifiche rimaste in sospeso vengono salvate ora`}.`);
  const lost = store.resume.discarded || 0;
  if (lost) toast(`${lost === 1 ? 'Una modifica fatta' : `${lost} modifiche fatte`} senza connessione più di 3 giorni fa non ${lost === 1 ? 'è stata salvata' : 'sono state salvate'}: controlla e rifalle se servono.`, { bad: true });
}

const ui = {
  route: { name: 'today', params: {} },
  houseId: readPref('gc.house', 'isola-bella'),
  bookingsView: readPref('gc.bview', 'elenco'),
  calMonth: null,
  season: null,
  drafts: {},
  history: {},
  today: todayRome(),
  now: timeRome(),
};

/* ---------------------------- Percorsi ---------------------------- */

function parseRoute() {
  const parts = (location.hash.replace(/^#\/?/, '') || 'oggi').split('/').map(decodeURIComponent);
  if (parts[0] === 'prenotazioni') return { name: 'bookings', params: {} };
  if (parts[0] === 'impostazioni') return { name: 'settings', params: {} };
  if (parts[0] === 'password') return { name: 'accounts', params: {} };
  if (parts[0] === 'preventivo') return { name: 'quote', params: { tab: parts[1] === 'listino' ? 'listino' : 'preventivo' } };
  if (parts[0] === 'contabilita') return { name: 'accounting', params: {} };
  if (parts[0] === 'archivio') return { name: 'archive', params: { tab: parts[1] || null, house: parts[2] || null } };
  if (parts[0] === 'p' && parts[1]) {
    if (parts[2] === 'checkin' || parts[2] === 'checkout') return { name: 'flow', params: { id: parts[1], flow: parts[2] } };
    return { name: 'detail', params: { id: parts[1] } };
  }
  return { name: 'today', params: {} };
}

function go(path) {
  const target = `#/${path}`;
  if (location.hash === target) render();
  else location.hash = target;
}

function setHouse(id, { silent = false } = {}) {
  ui.houseId = id;
  writePref('gc.house', id);
  ui.season = null;
  if (!silent) render();
}

/* ---------------------------- Messaggi ---------------------------- */

let toastEl = null;
let toastTimer = null;

function toast(message, { undo, bad = false, ms } = {}) {
  clearTimeout(toastTimer);
  if (toastEl) toastEl.remove();
  const close = () => { clearTimeout(toastTimer); if (toastEl) { toastEl.remove(); toastEl = null; } };
  toastEl = h('div', { class: ['toast', bad && 'bad'], attrs: { role: bad ? 'alert' : 'status' } },
    h('span', { text: message }),
    undo ? h('button', { type: 'button', text: 'Annulla', onClick: () => { close(); undo(); } }) : null,
    h('button', { type: 'button', class: 'x', attrs: { 'aria-label': 'Chiudi messaggio' }, onClick: close }, icon('close', { size: 16 })));
  document.body.append(toastEl);
  toastTimer = setTimeout(close, ms || (bad ? 9000 : undo ? 7000 : 3500));
}

/**
 * Esegue una modifica. Se il server la rifiuta, mostra il motivo.
 * `undo` (facoltativo): funzione che costruisce l'operazione inversa per il pulsante "Annulla".
 */
async function act(type, payload, { optimistic, message, undo, quiet = false } = {}) {
  try {
    const res = await store.mutate(type, payload, { optimistic });
    if (message && !quiet) toast(message, { undo: undo ? () => undo(res) : undefined });
    return res;
  } catch (e) {
    toast(e.message || 'Modifica non salvata.', { bad: true });
    throw e;
  }
}

/* ---------------------------- Indicatore ---------------------------- */

// Indicatori presenti sulla pagina: si aggiornano da soli, senza ridisegnare il resto.
const chips = new Set();

function syncChip() {
  const chip = buildChip();
  chips.add(chip);
  return chip;
}

function refreshChips() {
  // Si scorre una copia: aggiungere elementi a un insieme mentre lo si scorre non finirebbe mai.
  for (const old of [...chips]) {
    if (!old.isConnected) { chips.delete(old); continue; }
    const fresh = buildChip();
    old.replaceWith(fresh);
    chips.delete(old);
    chips.add(fresh);
  }
}

function buildChip() {
  const s = store.status;
  const labels = {
    loading: 'Caricamento…',
    saving: s.message || 'Salvataggio…',
    saved: 'Tutto salvato',
    offline: 'Senza connessione',
    'offline-start': 'Senza connessione',
    error: s.message || 'Modifica non salvata',
    auth: 'Sessione scaduta',
    locked: 'App bloccata',
  };
  const state = s.state === 'offline-start' ? 'offline' : s.state;
  const chip = h('div', { class: 'sync', dataset: { state }, attrs: { role: 'status', 'aria-live': 'polite' } },
    state === 'saved' ? icon('check', { size: 16 }) : h('span', { class: 'dot' }),
    h('span', { text: labels[s.state] || '' }));
  if (s.state === 'error' || s.state === 'offline') chip.append(h('button', { type: 'button', text: 'Riprova', onClick: () => store.retry() }));
  if (s.state === 'auth') chip.append(h('button', { type: 'button', text: 'Accedi', onClick: reloadApp }));
  return chip;
}

/* ---------------------------- Struttura ---------------------------- */

const NAV = [
  { name: 'today', path: 'oggi', label: 'Oggi', icon: 'home' },
  { name: 'bookings', path: 'prenotazioni', label: 'Prenotazioni', short: 'Prenot.', icon: 'calendar' },
  { name: 'quote', path: 'preventivo', label: 'Preventivo', short: 'Prevent.', icon: 'euro' },
  { name: 'accounting', path: 'contabilita', label: 'Contabilità', short: 'Contab.', icon: 'chart' },
  { name: 'archive', path: 'archivio', label: 'Archivio', icon: 'folder' },
  { name: 'settings', path: 'impostazioni', label: 'Impostazioni', short: 'Impost.', icon: 'user' },
];

let shell = null;

function buildShell() {
  const navBtns = (cls) => NAV.map((n) => h('a', {
    class: cls, href: `#/${n.path}`, dataset: { nav: n.name },
    attrs: { 'aria-label': n.label },
  }, icon(n.icon, { size: 20 }), h('span', { class: 'nav-long', text: n.label }), h('span', { class: 'nav-short', text: n.short || n.label, attrs: { 'aria-hidden': 'true' } })));
  const view = h('div', { class: 'page', id: 'view' });
  const brandSub = h('div', { class: 'brand-sub' });
  const envBadge = h('span', { class: 'env-badge', hidden: true });
  const versionLine = h('span', { text: `Versione ${APP_VERSION}` });
  const side = h('nav', { class: 'side', attrs: { 'aria-label': 'Sezioni' } },
    h('div', { class: 'brand' }, h('div', { class: 'brand-title' }, h('img', { class: 'brand-logo', src: '/icons/logo.svg', alt: '', width: '26', height: '26' }), h('span', { text: 'DigiHome' })), brandSub),
    navBtns('nav-btn'),
    h('div', { class: 'side-foot' }, envBadge, versionLine));
  const tabbar = h('nav', { class: 'tabbar', attrs: { 'aria-label': 'Sezioni' } }, navBtns('nav-btn'));
  const updateBar = h('div', { class: 'banner warn', hidden: true, attrs: { role: 'status' } },
    h('span', { text: 'È disponibile una nuova versione di DigiHome.' }),
    h('button', { class: 'btn small', type: 'button', text: 'Aggiorna', onClick: reloadApp }));
  const main = h('main', { class: 'main', id: 'main' }, h('div', { class: 'page' }, updateBar), view);
  const root = h('div', { class: 'shell' }, side, main, tabbar);
  document.getElementById('app').replaceChildren(root);
  shell = { view, envBadge, updateBar, brandSub };
}

function updateShell() {
  const current = ui.route.name === 'detail' || ui.route.name === 'flow' ? 'bookings' : ui.route.name === 'accounts' ? 'settings' : ui.route.name;
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === current) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  shell.brandSub.textContent = (store.data.houses || []).map((x) => x.name).join(' · ');
  const info = store.info;
  if (info.env && info.env !== 'produzione') {
    shell.envBadge.hidden = false;
    shell.envBadge.textContent = info.demo ? 'PROVA · dati inventati' : `Ambiente: ${info.env}`;
  }
  shell.updateBar.hidden = !(info.version && info.version !== APP_VERSION);
}

/* ---------------------------- Disegno ---------------------------- */

/** Ora attuale e casa della prenotazione: servono per la scadenza delle 24 ore del check-in. */
function clock(b) {
  return { time: ui.now, house: store.data.houses.find((x) => x.id === b.house_id) || {}, extras: extrasOf(b, store.data.extras) };
}

/** Prenotazioni oltre le 24 ore senza check-in concluso (per ridisegnare appena scatta la scadenza). */
function overdueKey() {
  const today = todayRome();
  const time = timeRome();
  return today + (store.data.bookings || [])
    .filter((b) => checkinOverdue(b, today, { time, house: store.data.houses.find((x) => x.id === b.house_id) || {} }))
    .map((b) => b.id).sort().join(',');
}

const ctx = { store, ui, go, setHouse, toast, act, syncChip, clock, lockNow, render: () => render() };

/** Ricorda il campo in cui si sta scrivendo, per rimetterlo a posto dopo il ridisegno. */
function captureFocus() {
  const el = document.activeElement;
  if (!el || !shell.view.contains(el) || !el.dataset.key) return null;
  return { key: el.dataset.key, start: el.selectionStart, end: el.selectionEnd };
}

function restoreFocus(f) {
  if (!f) return;
  const el = shell.view.querySelector(`[data-key="${CSS.escape(f.key)}"]`);
  if (!el) return;
  el.focus({ preventScroll: true });
  try { if (typeof f.start === 'number') el.setSelectionRange(f.start, f.end); } catch { /* campo senza selezione */ }
}

function render() {
  if (!shell) return;
  ui.today = todayRome();
  ui.now = timeRome();
  ui.route = parseRoute();
  if (ui.route.name !== 'accounts') forgetAccounts();
  updateShell();
  const d = store.data;
  if (!d.me) {
    const s = store.status;
    const msg = s.state === 'auth' ? s.message : s.state === 'locked' ? 'App bloccata.'
      : s.state === 'offline-start' ? 'Connessione assente. Il gestionale riproverà da solo.'
        : 'Caricamento…';
    shell.view.replaceChildren(h('div', { class: 'loading-screen' }, h('p', { text: msg }),
      s.state === 'auth' || s.state === 'offline-start' ? h('button', { class: 'btn', type: 'button', text: s.state === 'auth' ? 'Accedi' : 'Riprova', onClick: reloadApp }) : null));
    return;
  }
  if (!d.houses.some((x) => x.id === ui.houseId) && d.houses[0]) ui.houseId = d.houses[0].id;
  const focus = captureFocus();
  chips.clear();
  let node;
  switch (ui.route.name) {
    case 'bookings': node = renderBookings(ctx); break;
    case 'detail': node = renderDetail(ctx, ui.route.params.id); break;
    case 'flow': node = renderFlow(ctx, ui.route.params.id, ui.route.params.flow); break;
    case 'accounts': node = renderAccounts(ctx); break;
    case 'settings': node = renderSettings(ctx); break;
    case 'archive': node = renderArchive(ctx); break;
    case 'quote': node = renderQuote(ctx); break;
    case 'accounting': node = renderAccounting(ctx); break;
    default: node = renderToday(ctx);
  }
  shell.view.replaceChildren(node);
  restoreFocus(focus);
}

/* ---------------------------- Avvio ---------------------------- */

let lastRoute = '';
window.addEventListener('hashchange', () => {
  render();
  if (location.hash !== lastRoute) { window.scrollTo(0, 0); lastRoute = location.hash; }
});

let renderQueued = false;
let lastStatus = store.status.state;
store.subscribe((kind) => {
  if (kind === 'status' || kind === 'info') {
    // Solo l'indicatore e la barra "nuova versione"; la pagina si ridisegna solo se cambia lo stato
    // di accesso o se i dati non sono ancora arrivati.
    refreshChips();
    if (shell) updateShell();
    const st = store.status.state;
    if (st === 'locked' && store.locked && !lockScreen.shown) { lockScreen.show(); forgetAccounts(); }
    const needsPage = !store.data.me || st === 'auth' || lastStatus === 'auth' || (ui.route.name === 'accounts' && (st === 'locked' || lastStatus === 'locked'));
    lastStatus = st;
    if (!needsPage) return;
  }
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
});

// Aggiornamento dei dati: al ritorno sull'app, quando torna la connessione, e ogni 30 secondi.
// Non azzera mai la schermata: aggiorna i dati e ridisegna mantenendo campi, posizione e finestre aperte.
// Se una modifica è ferma per la rete, si riprova da sola appena possibile.
const tryAgainIfStuck = () => { if (store.status.state === 'error' && navigator.onLine !== false) store.retry(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { idle.check(); tryAgainIfStuck(); store.load(); } });
window.addEventListener('online', () => store.retry());
window.addEventListener('pageshow', (e) => { if (e.persisted) { idle.check(); store.load(); } });
setInterval(() => idle.check(), 10000);
setInterval(() => { if (document.visibilityState === 'visible') { tryAgainIfStuck(); store.load(); } }, REFRESH_MS);
// Aperta senza connessione (es. iPad appena acceso, rete non ancora pronta): si riprova ogni 5 secondi, non ogni 30.
setInterval(() => { if (store.status.state === 'offline-start' && document.visibilityState === 'visible') store.load(); }, 5000);

// Service worker (public/sw.js): tiene sul dispositivo solo i file dell'app, mai i dati, così l'app si apre anche
// quando la rete non risponde per un attimo (invece della pagina di errore di Safari "non trova il server").
// La politica Trusted Types "app" (vedi CSP) ammette un solo indirizzo: /sw.js.
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || (location.protocol !== 'https:' && location.hostname !== 'localhost')) return;
  let url = '/sw.js';
  try {
    if (window.trustedTypes && window.trustedTypes.createPolicy) {
      url = window.trustedTypes.createPolicy('app', {
        createScriptURL: (u) => { if (u === '/sw.js') return u; throw new TypeError('Indirizzo non ammesso'); },
      }).createScriptURL('/sw.js');
    }
  } catch { /* politica non creabile: si prova con il testo semplice */ }
  navigator.serviceWorker.register(url, { scope: '/' }).then(() => navigator.serviceWorker.ready).then((reg) => {
    // File caricati prima che il service worker fosse attivo (prima apertura): gli si chiede di tenerli.
    const urls = ['/', ...performance.getEntriesByType('resource').map((e) => e.name)]
      .filter((u) => { try { const x = new URL(u, location.href); return x.origin === location.origin && !x.pathname.startsWith('/api/'); } catch { return false; } });
    if (reg.active) reg.active.postMessage({ type: 'tieni-file', urls });
  }).catch((e) => console.warn('Service worker non attivo', e && e.message));
}
if (document.readyState === 'complete') registerServiceWorker();
else window.addEventListener('load', registerServiceWorker, { once: true });
// Chiudere la pagina con modifiche non ancora inviate: il browser chiede conferma (restano comunque sul dispositivo).
window.addEventListener('beforeunload', (e) => { if (store.pending && !leavingOnPurpose) { e.preventDefault(); e.returnValue = ''; } });
// Ogni minuto: ridisegna se cambia il giorno o se un check-in supera le 24 ore dall'arrivo.
let lastOverdue = '';
setInterval(() => {
  const key = overdueKey();
  if (todayRome() !== ui.today || key !== lastOverdue) { lastOverdue = key; render(); }
}, 60000);

// Errori imprevisti dell'app: si registrano anche sul server (senza dati personali), per poterli correggere.
let reported = 0;
function reportError(kind, err) {
  console.error('Errore app', err);
  if (reported >= 5) return;
  reported += 1;
  const message = String((err && (err.message || err.reason)) || err || '').slice(0, 300);
  const stack = String((err && err.stack) || '').slice(0, 1500);
  store.request('/api/log', { method: 'POST', body: { kind, message, stack, route: ui.route.name, version: APP_VERSION } }).catch(() => {});
}
window.addEventListener('error', (e) => reportError('error', e.error || e.message));
window.addEventListener('unhandledrejection', (e) => { if (!(e.reason && e.reason.status !== undefined)) reportError('promise', e.reason); });

buildShell();
lastRoute = location.hash;
render();
store.load({ force: true }).then(start);
// Se all'avvio mancava la rete, i dati arrivano dopo: si riparte da lì.
store.subscribe((kind) => { if (kind === 'data') start(); });
