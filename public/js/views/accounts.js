// Password in comune: elenco con le password nascoste; ognuna si chiede al server solo quando si tocca Mostra o Copia.
// Sul dispositivo non resta niente: uscendo dalla pagina (o bloccando l'app) l'elenco si butta.

import { h, icon } from '../dom.js';
import { confirmDialog, field, openDialog, setFieldError } from '../ui.js';

const HIDE_MS = 30000;
let state = null; // { accounts, events, error, loading, q }

export function forgetAccounts() { state = null; }

const post = (ctx, path, body) => ctx.store.request(path, { method: 'POST', body });
const rerender = (ctx) => { if (ctx.ui.route.name === 'accounts') ctx.render(); };

async function load(ctx) {
  const mine = state;
  try {
    const r = await ctx.store.request('/api/accounts');
    if (state !== mine) return; // pagina lasciata nel frattempo
    state = { ...state, accounts: r.accounts, events: r.events, error: '', loading: false };
  } catch (e) {
    if (state !== mine) return;
    state = { ...state, loading: false, error: e.code === 'pin' ? '' : e.message };
  }
  rerender(ctx);
}

export function renderAccounts(ctx) {
  const { store } = ctx;
  const admin = store.data.me.role === 'admin';
  const head = h('div', { class: 'page-head' },
    h('div', null, h('a', { class: 'btn ghost small', href: '#/impostazioni' }, icon('back', { size: 16 }), 'Impostazioni'),
      h('h1', { text: 'Password in comune' })),
    store.info.pinSet ? h('button', { class: 'btn primary', type: 'button', onClick: () => editDialog(ctx, null) }, icon('plus', { size: 16 }), 'Aggiungi') : null);
  if (!store.info.pinSet) {
    return h('div', null, head, h('section', { class: 'card card-pad stack' },
      h('p', { text: admin ? 'Prima scegli il PIN dell’app: protegge anche questa pagina.' : 'Prima l’amministratore deve scegliere il PIN dell’app.' }),
      admin ? h('div', null, h('a', { class: 'btn primary', href: '#/impostazioni', text: 'Vai a Impostazioni' })) : null));
  }
  if (!state) { state = { accounts: null, events: [], error: '', loading: true, q: '' }; load(ctx); }
  const list = h('div', { class: 'card' });
  const draw = () => {
    if (!state || !state.accounts) { list.replaceChildren(h('p', { class: 'card-pad muted', text: state && state.error ? state.error : 'Caricamento…' })); return; }
    const q = state.q.trim().toLowerCase();
    const rows = state.accounts.filter((a) => !q || `${a.portal} ${a.username} ${a.notes}`.toLowerCase().includes(q));
    list.replaceChildren(rows.length ? h('div', { class: 'rows' }, rows.map((a) => accountRow(ctx, a, admin)))
      : h('p', { class: 'card-pad muted', text: q ? 'Nessun risultato.' : 'Ancora nessuna voce. Aggiungi per esempio luce, acqua, TARI o Wi-Fi.' }));
  };
  draw();
  return h('div', null, head,
    h('div', { class: 'stack' },
      state.accounts && state.accounts.length > 5 ? h('input', { class: 'input', type: 'search', placeholder: 'Cerca un portale', value: state.q, dataset: { key: 'acc-q' }, attrs: { 'aria-label': 'Cerca un portale' }, onInput: (e) => { state.q = e.target.value; draw(); } }) : null,
      list,
      state.error && !state.accounts ? h('div', null, h('button', { class: 'btn', type: 'button', text: 'Riprova', onClick: () => { state = null; ctx.render(); } })) : null,
      h('p', { class: 'muted small', text: 'Tutti quelli che entrano nel gestionale vedono queste password. Non metterci banca, SPID, email personali o Cloudflare. Non sono nella copia dei dati: quelle importanti segnale anche altrove.' }),
      admin && state.events.length ? eventsBox(ctx) : null));
}

function accountRow(ctx, a, admin) {
  const secret = h('span', { class: 'acc-secret', text: a.broken ? 'da riscrivere' : a.has_password ? '••••••••' : 'nessuna password' });
  let timer = null;
  const hide = () => { clearTimeout(timer); secret.textContent = '••••••••'; secret.classList.remove('on'); showBtn.textContent = 'Mostra'; };
  const showBtn = h('button', { class: 'btn small', type: 'button', text: 'Mostra', attrs: { 'aria-label': `Mostra la password di ${a.portal}` }, onClick: async () => {
    if (secret.classList.contains('on')) { hide(); return; }
    showBtn.disabled = true;
    try {
      const { result } = await post(ctx, '/api/accounts/reveal', { id: a.id });
      secret.textContent = result.password;
      secret.classList.add('on');
      showBtn.textContent = 'Nascondi';
      timer = setTimeout(hide, HIDE_MS);
    } catch (e) { if (e.code !== 'pin') ctx.toast(e.message, { bad: true }); } finally { showBtn.disabled = false; }
  } });
  return h('div', { class: 'row acc-row' },
    h('div', { class: 'row-main' },
      h('span', { class: 'row-title', text: a.portal }),
      a.username ? h('span', { class: 'acc-user' }, h('span', { text: a.username }),
        h('button', { class: 'btn ghost small', type: 'button', text: 'Copia', attrs: { 'aria-label': `Copia il nome utente di ${a.portal}` }, onClick: () => copy(ctx, Promise.resolve(a.username), 'Nome utente copiato') })) : null,
      secret,
      a.notes ? h('span', { class: 'acc-notes small muted', text: a.notes }) : null),
    h('div', { class: 'btn-row' },
      a.has_password ? showBtn : null,
      a.has_password ? h('button', { class: 'btn small', type: 'button', text: 'Copia password', attrs: { 'aria-label': `Copia la password di ${a.portal}` },
        onClick: () => copy(ctx, post(ctx, '/api/accounts/reveal', { id: a.id }).then((r) => r.result.password), 'Password copiata') }) : null,
      h('button', { class: 'btn small', type: 'button', text: 'Modifica', attrs: { 'aria-label': `Modifica ${a.portal}` }, onClick: () => editDialog(ctx, a, admin) })));
}

/** Copia un testo che arriva dal server: su Safari la copia va chiesta subito, durante il tocco. */
async function copy(ctx, promise, ok) {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
      const blob = promise.then((t) => new Blob([t], { type: 'text/plain' }));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
    } else await navigator.clipboard.writeText(await promise);
    ctx.toast(ok);
  } catch {
    // Errore del server (es. PIN scaduto) o copia non permessa dal browser.
    let msg = 'Non riesco a copiare: usa Mostra e tieni premuto sul testo.';
    try { await promise; } catch (e) { msg = e.code === 'pin' ? '' : e.message; }
    if (msg) ctx.toast(msg, { bad: true });
  }
}

function editDialog(ctx, a, admin) {
  const id = a ? a.id : ctx.store.newId(); // stesso codice se si riprova: niente doppioni
  const noFill = { autocomplete: 'off', attrs: { autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' } };
  const portal = h('input', { class: 'input', maxlength: '80', autocomplete: 'off', value: a ? a.portal : '', placeholder: 'es. Enel, Acquedotto, Wi-Fi' });
  const username = h('input', { class: 'input', maxlength: '200', value: a ? a.username : '', ...noFill });
  const password = h('input', { class: 'input mono', maxlength: '500', placeholder: a && a.has_password ? 'Lascia vuoto per non cambiarla' : '', ...noFill });
  const notes = h('textarea', { class: 'input', rows: '3', maxlength: '1000', value: a ? a.notes : '' });
  if (a) notes.value = a.notes;
  const saveBtn = h('button', { class: 'btn primary', type: 'button', text: 'Salva', onClick: save });
  const dlg = openDialog({
    title: a ? `Modifica · ${a.portal}` : 'Nuova voce',
    content: h('div', { class: 'stack' }, field('Nome del portale', portal), field('Nome utente', username), field('Password', password), field('Note (facoltative)', notes)),
    actions: [
      a && admin ? h('button', { class: 'btn danger', type: 'button', text: 'Elimina', onClick: remove }) : null,
      h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.close() }), saveBtn].filter(Boolean),
  });
  async function save() {
    dlg.setBanner('');
    if (!portal.value.trim()) { setFieldError(portal, 'Scrivi il nome del portale'); portal.focus(); return; }
    const body = { id, portal: portal.value, username: username.value, notes: notes.value };
    if (a) body.version = a.version;
    if (!a || password.value !== '') body.password = password.value;
    saveBtn.disabled = true;
    try {
      await post(ctx, '/api/accounts', body);
      password.value = '';
      dlg.close();
      ctx.toast('Salvato');
      if (state) load(ctx);
    } catch (e) { dlg.setBanner(e.code === 'pin' ? 'Non ancora salvato: premi di nuovo Salva.' : e.message); } finally { saveBtn.disabled = false; }
  }
  async function remove() {
    if (!(await confirmDialog({ title: `Eliminare ${a.portal}?`, text: 'La voce e la sua password si cancellano per sempre.', okLabel: 'Elimina', danger: true }))) return;
    try {
      await post(ctx, '/api/accounts/delete', { id: a.id });
      dlg.close();
      ctx.toast('Voce eliminata');
      if (state) load(ctx);
    } catch (e) { dlg.setBanner(e.message); }
  }
}

const EVENT = { 'account.create': 'ha aggiunto', 'account.update': 'ha modificato', 'account.delete': 'ha eliminato', 'account.reveal': 'ha letto la password di',
  'pin.blocked': 'ha sbagliato il PIN 5 volte', 'pin.set': 'ha scelto il PIN', 'pin.change': 'ha cambiato il PIN' };

function eventsBox(ctx) {
  const names = Object.fromEntries((ctx.store.data.users || []).map((u) => [String(u.email).toLowerCase(), u.name]));
  const when = (iso) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  return h('details', { class: 'card card-pad' }, h('summary', { text: 'Ultimi movimenti (solo amministratori)' }),
    h('ul', { class: 'small acc-events' }, state.events.map((e) => h('li', { text: `${when(e.at)} · ${names[e.user_email.toLowerCase()] || e.user_email} ${EVENT[`${e.entity}.${e.action}`] || e.action}${e.portal ? ` ${e.portal}` : ''}` }))));
}
