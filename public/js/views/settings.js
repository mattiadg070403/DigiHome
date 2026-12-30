// Impostazioni: account, utenti e case (solo amministratore), dati di prova.

import { h, icon } from '../dom.js';
import { houseVars, field, openDialog, confirmDialog, switchRow, setFieldError, tag } from '../ui.js';
import { APP_VERSION } from '../../shared/version.js';
import { timeField, dateField } from '../pickers.js';
import { checkCalendarUrl } from '../../shared/calendar.js';
import { taxSettings, MONTHS_SHORT } from '../../shared/tax.js';
import { fmtEuro, parseEuro, centsToInput } from '../../shared/money.js';
import { ROLES, checkContractInfo, contractMissing, parseContractInfo } from '../../shared/contract.js';
import { EXTRA_UNITS, checkQuoteSettings, quoteSettings } from '../../shared/quote.js';
import { MONTHS_LONG, WEEKDAYS, checkPricingSettings, pricingSettings } from '../../shared/pricing.js';
import { importBlock } from './import.js';
import { accountingSettingsDialog } from './accounting.js';
import { marketSettingsDialog, marketSummary } from './market.js';
import { accountingSettings, channelRule, effectiveBp } from '../../shared/accounting.js';
import { alloggiatiSettingsDialog, alloggiatiSummary } from './questura.js';
import { clearDraft } from '../drafts.js';
import { pinInput } from '../lock.js';

import { HOUSE_INFO } from '../../shared/welcome.js';

const IMPORT_VISIBLE = false;

// Siti e guide digitali per gli ospiti (pagine pubbliche): a portata di mano da Impostazioni (Mattia, 09/12 e 30/12).
const LINKS = [['site', 'Sito'], ['guide', 'Guida per gli ospiti']];

function linksSection(ctx) {
  const houses = ctx.store.data.houses.filter((x) => HOUSE_INFO[x.id]);
  if (!houses.length) return null;
  const copy = async (url, what) => {
    try { await navigator.clipboard.writeText(url); ctx.toast(`Link copiato: ${what}`); } catch { ctx.toast('Non riesco a copiare: tieni premuto sul link', { bad: true }); }
  };
  return h('section', { class: 'card card-pad stack section' },
    h('h2', { text: 'Siti e guide per gli ospiti' }),
    h('div', { class: 'rows guide-rows' }, houses.flatMap((x) => LINKS.map(([key, label]) => {
      const url = HOUSE_INFO[x.id][key];
      const what = `${label} · ${x.name}`;
      return h('div', { class: 'row guide-row', vars: houseVars(x) },
        h('span', { class: 'row-main' },
          h('span', { class: 'row-title', text: what }),
          h('a', { class: 'small guide-link', href: url, target: '_blank', rel: 'noopener noreferrer', text: url.replace(/^https:\/\//, '') })),
        h('div', { class: 'btn-row guide-actions' },
          h('a', { class: 'btn small', href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Apri', attrs: { 'aria-label': `Apri: ${what}` } }),
          h('button', { class: 'btn small', type: 'button', text: 'Copia il link', attrs: { 'aria-label': `Copia il link: ${what}` }, onClick: () => copy(url, what) })));
    }))));
}

export function renderSettings(ctx) {
  const { store } = ctx;
  const d = store.data;
  const admin = d.me.role === 'admin';

  return h('div', null,
    h('div', { class: 'page-head' }, h('h1', { text: 'Impostazioni' }), ctx.syncChip()),
    h('div', { class: 'grid-2' },
      h('section', { class: 'card card-pad stack' },
        h('h2', { text: 'Il tuo account' }),
        h('dl', { class: 'kv' },
          h('dt', { text: 'Nome' }), h('dd', { text: d.me.name }),
          h('dt', { text: 'Email' }), h('dd', { text: d.me.email }),
          h('dt', { text: 'Ruolo' }), h('dd', { text: admin ? 'Amministratore' : 'Collaboratore' })),
        h('div', null, h('a', { class: 'btn small', href: '/cdn-cgi/access/logout', text: 'Esci', onClick: (e) => logout(e, ctx) }))),
      h('section', { class: 'card card-pad stack' },
        h('h2', { text: 'Gestionale' }),
        h('dl', { class: 'kv' },
          h('dt', { text: 'Versione' }), h('dd', { text: APP_VERSION }),
          h('dt', { text: 'Ambiente' }), h('dd', { text: store.info.demo ? 'Prova, con dati inventati' : store.info.env === 'produzione' ? 'Definitiva (dati veri)' : store.info.env || '—' })),
        admin && store.info.demo ? demoBlock(ctx) : null,
        admin ? exportBlock(ctx) : null)),
    h('div', { class: 'grid-2 section' }, pinSection(ctx, admin), accountsSection(ctx)),
    linksSection(ctx),
    // Importazione da Excel: pronta ma nascosta finché Mattia non decide come farla (14/11).
    admin && IMPORT_VISIBLE ? h('section', { class: 'card card-pad stack section' }, h('h2', { text: 'Importa prenotazioni passate' }), importBlock(ctx)) : null,
    admin ? housesSection(ctx) : null,
    admin ? calendarsSection(ctx) : null,
    admin ? usersSection(ctx) : h('p', { class: 'section muted', text: 'Utenti, case e regole si cambiano solo dall’amministratore.' }));
}

/* ------------------------- PIN e password in comune ------------------------- */

function pinSection(ctx, admin) {
  const on = ctx.store.info.pinSet;
  return h('section', { class: 'card card-pad stack' },
    h('h2', { text: 'PIN dell’app' }),
    h('p', { class: 'muted small', text: on ? 'Attivo: si chiede all’apertura e dopo 20 minuti senza usare l’app.'
      : admin ? 'Non ancora scelto: per ora l’app si apre senza PIN.' : 'Non attivo. Lo sceglie l’amministratore.' }),
    h('div', { class: 'btn-row' },
      admin ? h('button', { class: ['btn small', !on && 'primary'], type: 'button', text: on ? 'Cambia il PIN' : 'Scegli il PIN', onClick: () => pinDialog(ctx, on) }) : null,
      on ? h('button', { class: 'btn small', type: 'button', text: 'Blocca adesso', onClick: () => ctx.lockNow() }) : null));
}

function accountsSection(ctx) {
  return h('section', { class: 'card card-pad stack' },
    h('h2', { text: 'Password in comune' }),
    h('p', { class: 'muted small', text: 'Bollette, Wi-Fi e portali usati da tutti: nome utente, password e note.' }),
    h('div', null, h('a', { class: 'btn small', href: '#/password', text: 'Apri' })));
}

function pinDialog(ctx, on) {
  const cur = pinInput('PIN attuale');
  const a = pinInput('Nuovo PIN');
  const b = pinInput('Ripeti il nuovo PIN');
  const btn = h('button', { class: 'btn primary', type: 'button', text: 'Salva il PIN', onClick: save });
  const dlg = openDialog({
    title: on ? 'Cambia il PIN' : 'Scegli il PIN',
    content: h('div', { class: 'stack' },
      h('p', { class: 'muted small', text: 'Sei cifre, uguali per tutti. Comunicalo a voce ai collaboratori: da subito servirà anche a loro.' }),
      on ? field('PIN attuale', cur) : null, field('Nuovo PIN', a), field('Ripeti il nuovo PIN', b)),
    actions: [h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.close() }), btn],
  });
  async function save() {
    dlg.setBanner('');
    if (on && cur.value.length !== 6) { setFieldError(cur, 'Scrivi il PIN attuale'); cur.focus(); return; }
    if (a.value.length !== 6) { setFieldError(a, 'Il PIN è di 6 cifre'); a.focus(); return; }
    if (a.value !== b.value) { setFieldError(b, 'I due PIN non sono uguali'); b.focus(); return; }
    btn.disabled = true;
    try {
      await ctx.store.request('/api/pin/set', { method: 'POST', body: on ? { pin: a.value, current: cur.value } : { pin: a.value } });
      dlg.close();
      ctx.toast(on ? 'PIN cambiato: gli altri dispositivi lo chiedono di nuovo' : 'PIN attivo');
      await ctx.store.load({ force: true });
      ctx.render();
    } catch (e) { dlg.setBanner(e.message); } finally { btn.disabled = false; }
  }
}

/* ------------------------- Calendari Airbnb e Booking ------------------------- */

const PLATFORM = { airbnb: 'Airbnb', booking: 'Booking.com' };
const WHERE = {
  airbnb: 'Su Airbnb, dal computer: Annunci → scegli la casa → Disponibilità → Sincronizza calendari (o "Collega a un altro sito") → Esporta calendario → copia il link.',
  booking: 'Sull’extranet di Booking.com: Tariffe e disponibilità → Sincronizza calendari → Esporta calendario → copia il link.',
};

function when(iso) {
  try {
    return new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  } catch { return ''; }
}

function calendarStatus(c) {
  if (!c.connected) return { text: 'Non collegato', tone: '' };
  if (c.last_error) return { text: c.last_error, tone: 'warn' };
  if (c.last_ok_at) return { text: `Aggiornato ${when(c.last_ok_at)} · ${c.last_count ?? 0} ${c.last_count === 1 ? 'prenotazione futura' : 'prenotazioni future'}`, tone: 'ok' };
  return { text: 'Collegato: in attesa del primo aggiornamento', tone: '' };
}

function calendarsSection(ctx) {
  const d = ctx.store.data;
  const cals = d.calendars || [];
  const houses = Object.fromEntries(d.houses.map((x) => [x.id, x]));
  const rows = d.houses.flatMap((house) => ['airbnb', 'booking'].map((ch) => cals.find((c) => c.house_id === house.id && c.channel === ch)).filter(Boolean))
    .map((c) => {
      const st = calendarStatus(c);
      return h('div', { class: 'row' },
        h('span', { class: 'house-dot', vars: houseVars(houses[c.house_id]) }),
        h('span', { class: 'row-main' },
          h('span', { class: 'row-title', text: `${houses[c.house_id].name} · ${PLATFORM[c.channel]}` }),
          h('span', { class: 'row-sub' }, st.tone ? h('span', { class: ['tag', st.tone], text: st.tone === 'ok' ? 'Collegato' : 'Da controllare' }) : null,
            h('span', { text: st.text }))),
        h('span', { class: 'row-end btn-row' },
          h('button', { class: 'btn small', type: 'button', text: c.connected ? 'Cambia' : 'Collega', attrs: { 'aria-label': `${c.connected ? 'Cambia' : 'Collega'} il calendario ${PLATFORM[c.channel]} di ${houses[c.house_id].name}` }, onClick: () => calendarDialog(ctx, c) }),
          h('button', { class: 'btn small', type: 'button', text: `Link per ${c.channel === 'airbnb' ? 'Airbnb' : 'Booking'}`, onClick: () => exportDialog(ctx, c) })));
    });
  const anyConnected = cals.some((c) => c.connected);
  return h('section', { class: 'section' },
    h('div', { class: 'section-head' },
      h('h2', { text: 'Calendari di Airbnb e Booking' }),
      anyConnected ? h('button', { class: 'btn small', type: 'button', onClick: (e) => syncNow(ctx, e.currentTarget) }, icon('refresh', { size: 16 }), 'Aggiorna ora') : null),
    h('div', { class: 'card' }, h('div', { class: 'rows' }, rows)),
    h('p', { class: 'hint', text: 'Le prenotazioni di Airbnb e Booking entrano da sole nel gestionale, con le date sempre aggiornate (controllo ogni 30 minuti). Nome, persone e telefono non arrivano dalle piattaforme: li completi tu nella prenotazione. Il link del calendario è riservato: lo vede solo il server, qui compare solo il sito.' }));
}

export async function syncNow(ctx, btn) {
  if (btn) { btn.disabled = true; btn.lastChild.textContent = 'Aggiornamento…'; }
  try {
    const r = await ctx.store.request('/api/calendars/sync', { method: 'POST', body: {} });
    await ctx.store.load({ force: true });
    const res = r.results || [];
    const sum = (k) => res.reduce((n, x) => n + (x[k] || 0), 0);
    const parts = [];
    if (sum('created')) parts.push(`${sum('created')} ${sum('created') === 1 ? 'nuova' : 'nuove'}`);
    if (sum('updated')) parts.push(`${sum('updated')} ${sum('updated') === 1 ? 'aggiornata' : 'aggiornate'}`);
    if (sum('cancelled')) parts.push(`${sum('cancelled')} ${sum('cancelled') === 1 ? 'cancellata' : 'cancellate'}`);
    const bad = res.filter((x) => !x.ok);
    if (bad.length) ctx.toast(`${bad.length === 1 ? 'Un calendario non si è aggiornato' : `${bad.length} calendari non si sono aggiornati`}: ${bad[0].error}`, { bad: true });
    else ctx.toast(parts.length ? `Calendari aggiornati: ${parts.join(', ')}` : 'Calendari aggiornati: nessuna novità');
  } catch (e) {
    ctx.toast(e.message, { bad: true });
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.lastChild.textContent = 'Aggiorna ora'; }
  }
}

const IMPORT_WHERE = {
  airbnb: 'Su Airbnb, dal computer: Annunci → scegli la casa → Disponibilità → Sincronizza calendari → Importa calendario → incolla il link e chiamalo "DigiHome".',
  booking: 'Sull’extranet di Booking.com: Tariffe e disponibilità → Sincronizza calendari → Aggiungi connessione calendario (Importa) → incolla il link e chiamalo "DigiHome".',
};

/** Il link che DigiHome dà alla piattaforma: date occupate dalle prenotazioni dirette e dall'altra piattaforma. */
function exportDialog(ctx, cal) {
  const d = ctx.store.data;
  const house = d.houses.find((x) => x.id === cal.house_id);
  const name = PLATFORM[cal.channel];
  const other = cal.channel === 'airbnb' ? 'Booking' : 'Airbnb';
  // Sul dominio della casa (Booking.com rifiuta alcuni indirizzi, come *.workers.dev); i link /cal/ già dati restano validi.
  const base = (ctx.store.info.calendarBases || {})[cal.house_id] || ctx.store.info.calendarBase;
  const current = () => (ctx.store.data.calendars || []).find((c) => c.id === cal.id) || cal;
  const link = () => `${base}/ical/${current().export_token}.ics`;
  const box = h('div', { class: 'stack' });
  const draw = () => {
    if (!base || !current().export_token) {
      box.replaceChildren(h('p', { class: 'small', text: 'Questo link è disponibile solo nella versione definitiva del gestionale.' }));
      return;
    }
    const out = h('input', { class: 'input', type: 'text', readonly: true, value: link(), spellcheck: 'false', attrs: { 'aria-label': `Link per ${name}` } });
    out.addEventListener('focus', () => out.select());
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(link());
        ctx.toast('Link copiato');
      } catch {
        out.focus();
        out.select();
        ctx.toast('Tieni premuto sul link e scegli Copia', { bad: true });
      }
    };
    box.replaceChildren(
      h('p', { class: 'small', text: `Incollalo su ${name}: così le prenotazioni dirette e quelle di ${other} bloccano da sole le date su ${name}.` }),
      h('p', { class: 'small', text: IMPORT_WHERE[cal.channel] }),
      field(`Link da incollare su ${name}`, out),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn small primary', type: 'button', onClick: copy }, icon('check', { size: 16 }), 'Copia il link')),
      h('p', { class: 'hint', text: `Contiene solo le date occupate, senza nomi né altri dati. ${name} lo rilegge da solo ogni poche ore.` }),
      h('div', null, h('button', { class: 'btn small danger', type: 'button', text: 'Crea un link nuovo', onClick: regenerate })),
      h('p', { class: 'hint', text: `Se il link è finito nelle mani sbagliate: quello vecchio smette di funzionare e va incollato quello nuovo su ${name}.` }));
  };
  async function regenerate() {
    const ok = await confirmDialog({ title: 'Creare un link nuovo?', text: `Il link attuale smetterà subito di funzionare: dovrai incollare quello nuovo su ${name}, altrimenti ${name} non vedrà più le date occupate.`, okLabel: 'Crea link nuovo', danger: true });
    if (!ok) return;
    try {
      await ctx.act('calendar.regenerate', { id: cal.id, version: current().version }, { message: 'Link nuovo creato' });
      draw();
    } catch (e) {
      dlg.setBanner(e.message);
    }
  }
  draw();
  const dlg = openDialog({
    title: `${house.name} · link per ${name}`,
    content: box,
    actions: [h('button', { class: 'btn', type: 'button', text: 'Chiudi', onClick: () => dlg.close() })],
  });
}

function calendarDialog(ctx, cal) {
  const d = ctx.store.data;
  const house = d.houses.find((x) => x.id === cal.house_id);
  const name = PLATFORM[cal.channel];
  let value = '';
  const input = h('input', { class: 'input', type: 'url', inputmode: 'url', autocomplete: 'off', spellcheck: 'false',
    placeholder: cal.connected ? `Incolla il nuovo link (ora: ${cal.url_hint})` : 'https://…', maxlength: '1000',
    attrs: { 'aria-label': `Link del calendario ${name}` },
    onInput: (e) => { value = e.target.value; setFieldError(input, ''); } });
  const dlg = openDialog({
    title: `${house.name} · ${name}`,
    canClose: () => !value.trim() || confirmDialog({ title: 'Uscire senza collegare?', text: 'Il link che hai incollato non verrà salvato.', okLabel: 'Esci senza salvare' }),
    content: h('div', { class: 'stack' },
      h('p', { class: 'small', text: WHERE[cal.channel] }),
      h('p', { class: 'small muted', text: 'I nomi dei menu possono cambiare un po’. Il link giusto finisce di solito con .ics oppure contiene "ical".' }),
      field(`Link "Esporta calendario" di ${name}`, input),
      cal.connected ? h('div', { class: 'stack' },
        h('div', null, h('button', { class: 'btn small danger', type: 'button', text: 'Scollega questo calendario', onClick: disconnect })),
        h('p', { class: 'hint', text: 'Scollegando, le prenotazioni già arrivate restano nel gestionale; semplicemente non si aggiornano più.' })) : null),
    actions: [
      h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.close() }),
      h('button', { class: 'btn primary', type: 'button', text: 'Collega e aggiorna', onClick: save }),
    ],
  });
  setTimeout(() => input.focus(), 50);

  async function send(url, message) {
    const cur = (ctx.store.data.calendars || []).find((c) => c.id === cal.id) || cal;
    await ctx.act('calendar.update', { id: cal.id, version: cur.version, import_url: url }, { message });
  }
  async function save() {
    const checked = checkCalendarUrl(cal.channel, value);
    if (!checked.ok || !checked.url) {
      setFieldError(input, checked.ok ? 'Incolla il link del calendario.' : checked.error);
      input.focus();
      return;
    }
    try {
      await send(checked.url, 'Calendario collegato');
      value = '';
      dlg.close();
      await syncNow(ctx, null);
    } catch (e) {
      dlg.setBanner(e.message);
    }
  }
  async function disconnect() {
    const ok = await confirmDialog({ title: `Scollegare il calendario ${name}?`, text: `Le prenotazioni di ${name} di ${house.name} non si aggiorneranno più da sole.`, okLabel: 'Scollega', danger: true });
    if (!ok) return;
    try {
      await send(null, 'Calendario scollegato');
      value = '';
      dlg.close();
    } catch (e) {
      dlg.setBanner(e.message);
    }
  }
}

/**
 * Esci: prima di lasciare il dispositivo toglie le modifiche in sospeso e la bozza di chi esce (su un telefono o un
 * iPad condiviso non devono restare né partire a nome di chi entra dopo).
 */
async function logout(e, ctx) {
  e.preventDefault();
  const href = e.currentTarget.getAttribute('href');
  const n = ctx.store.pending;
  if (n) {
    const ok = await confirmDialog({ title: 'Uscire adesso?', text: `${n === 1 ? 'C’è una modifica non ancora salvata' : `Ci sono ${n} modifiche non ancora salvate`} (manca la connessione). Uscendo ${n === 1 ? 'si perde' : 'si perdono'}.`, okLabel: 'Esci lo stesso', danger: true });
    if (!ok) return;
  }
  ctx.store.forgetMine();
  clearDraft();
  if (ctx.store.info.pinSet) await ctx.store.request('/api/pin/lock', { method: 'POST', body: {}, timeout: 3000 }).catch(() => {});
  location.href = href;
}

/** Copia di sicurezza scaricabile: tutti i dati in un file, da conservare sul computer. */
function exportBlock(ctx) {
  const run = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const save = (obj, name) => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' }));
        const a = h('a', { href: url, attrs: { download: name } });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      };
      const data = await ctx.store.request('/api/export');
      const day = data.exported_at.slice(0, 10);
      save(data, `digihome-${data.env}-${day}.json`);
      // Ricevute della Questura: un file per anno (con anni di ricevute un file unico sarebbe troppo pesante).
      for (const year of data.receipt_years || []) {
        const rx = await ctx.store.request(`/api/export/ricevute/${year}`, { timeout: 60000 });
        save(rx, `digihome-${data.env}-${day}-ricevute-${year}.json`);
      }
      const n = 1 + (data.receipt_years || []).length;
      ctx.toast(n === 1 ? 'Copia dei dati scaricata' : `Copia dei dati scaricata (${n} file: tienili insieme)`);
    } catch (err) {
      ctx.toast(err.message, { bad: true });
    } finally {
      btn.disabled = false;
    }
  };
  return h('div', { class: 'stack' },
    h('p', { class: 'small muted', text: 'Copia di sicurezza: tutti i dati in un file (prenotazioni, ospiti, contratti firmati, ricevute della Questura, contabilità, listino, storico). Con questo file il gestionale si ricostruisce da zero. Contiene documenti e firme degli ospiti: tienilo in un posto protetto, mai in chat o per email.' }),
    h('div', null, h('button', { class: 'btn small', type: 'button', onClick: run }, icon('download', { size: 16 }), 'Scarica una copia dei dati')));
}

function demoBlock(ctx) {
  const run = async () => {
    const ok = await confirmDialog({
      title: 'Caricare i dati di prova?',
      text: 'Tutte le prenotazioni, le note e le cose da fare attuali verranno cancellate e sostituite con dati inventati. Utenti e case restano come sono.',
      okLabel: 'Carica dati di prova', danger: true,
    });
    if (!ok) return;
    try {
      await ctx.store.request('/api/demo', { method: 'POST', body: {} });
      await ctx.store.load({ force: true });
      ctx.toast('Dati di prova caricati');
      ctx.go('oggi');
    } catch (e) {
      ctx.toast(e.message, { bad: true });
    }
  };
  return h('div', { class: 'stack' },
    h('p', { class: 'small muted', text: 'Per provare il gestionale puoi ripartire da un insieme di prenotazioni inventate, con le date calcolate da oggi.' }),
    h('div', null, h('button', { class: 'btn small', type: 'button', onClick: run }, icon('refresh', { size: 16 }), 'Carica dati di prova')));
}

function usersSection(ctx) {
  const { store } = ctx;
  const d = store.data;
  const rows = d.users.map((u) => h('div', { class: 'row' },
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title', text: `${u.name}${u.id === d.me.id ? ' (tu)' : ''}` }),
      h('span', { class: 'row-sub' }, u.email, h('span', { class: ['tag', u.role === 'admin' ? 'ok' : ''], text: u.role === 'admin' ? 'Amministratore' : 'Collaboratore' }),
        u.active ? null : h('span', { class: 'tag warn', text: 'Disattivato' }))),
    h('span', { class: 'row-end' }, h('button', { class: 'btn small', type: 'button', text: 'Modifica', onClick: () => userDialog(ctx, u) }))));
  return h('section', { class: 'section' },
    h('div', { class: 'section-head' },
      h('h2', { text: 'Chi può entrare' }),
      h('button', { class: 'btn small', type: 'button', onClick: () => userDialog(ctx, null) }, icon('plus', { size: 16 }), 'Aggiungi persona')),
    h('div', { class: 'card' }, h('div', { class: 'rows' }, rows)),
    h('p', { class: 'hint', text: 'Oltre a essere qui, l’email va aggiunta anche nella regola di accesso di Cloudflare: solo chi è in entrambi gli elenchi entra.' }));
}

function userDialog(ctx, user) {
  const isNew = !user;
  const v = user ? { name: user.name, role: user.role, active: Boolean(user.active) } : { name: '', email: '', role: 'collaboratore', active: true };
  const name = h('input', { class: 'input', type: 'text', maxlength: '80', value: v.name, onInput: (e) => { v.name = e.target.value; } });
  const email = isNew ? h('input', { class: 'input', type: 'email', maxlength: '160', autocomplete: 'off', onInput: (e) => { v.email = e.target.value; } }) : null;
  const role = h('select', { class: 'input', onChange: (e) => { v.role = e.target.value; } },
    h('option', { value: 'collaboratore', text: 'Collaboratore: usa tutto tranne le impostazioni', selected: v.role === 'collaboratore' }),
    h('option', { value: 'admin', text: 'Amministratore: può cambiare anche impostazioni e utenti', selected: v.role === 'admin' }));
  const dlg = openDialog({
    title: isNew ? 'Aggiungi persona' : `Modifica ${user.name}`,
    content: h('div', { class: 'stack' },
      field('Nome', name),
      email ? field('Email', email, { hint: 'La stessa con cui accederà.' }) : null,
      field('Ruolo', role),
      isNew ? null : switchRow('Può entrare nel gestionale', { checked: v.active, onChange: (c) => { v.active = c; } })),
    actions: [
      h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.close() }),
      h('button', { class: 'btn primary', type: 'button', text: 'Salva', onClick: save }),
    ],
  });
  async function save() {
    try {
      if (isNew) await ctx.act('user.add', { email: v.email, name: v.name, role: v.role }, { message: 'Persona aggiunta' });
      else await ctx.act('user.update', { id: user.id, version: user.version, changes: { name: v.name, role: v.role, active: v.active } }, { message: 'Salvato' });
      dlg.close();
    } catch (e) {
      dlg.setBanner(e.message);
    }
  }
}

/**
 * Case: per ogni casa un elenco di voci con il riassunto di quello che è impostato (e cosa manca),
 * invece di sette pulsanti uguali. Ogni voce apre la sua finestra, come prima.
 */
function housesSection(ctx) {
  const d = ctx.store.data;
  const pctBp = (bp) => `${(bp / 100).toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`;
  const items = (x) => {
    const q = quoteSettings(x);
    const pr = pricingSettings(x);
    const acc = accountingSettings(x);
    const today = ctx.ui.today;
    const comm = (ch) => pctBp(effectiveBp(channelRule(acc, ch, today)));
    const allo = alloggiatiSummary(x);
    return [
      { label: 'Casa', sub: `Fino a ${x.max_guests} persone · check-in ${x.checkin_time} · check-out ${x.checkout_time} · tassa di soggiorno${x.receipts_enabled ? ' · ricevuta del saldo' : ''}`, open: () => houseDialog(ctx, x) },
      { label: 'Dati del contratto', sub: x.contract_ready ? 'Completi' : 'Mancano alcuni dati: completali per far firmare il contratto', tone: x.contract_ready ? null : 'warn', open: () => contractInfoDialog(ctx, x) },
      { label: 'Preventivi', sub: `Validità ${q.validity_days} giorni · cauzione ${fmtEuro(q.security_cents)} · extra: ${q.extras.length ? q.extras.map((e) => e.label.toLowerCase()).join(', ') : 'nessuno'}`, open: () => quoteSettingsDialog(ctx, x) },
      { label: 'Listino', sub: `Settimane da ${WEEKDAYS[pr.week_start]} · ${MONTHS_LONG[pr.months[0] - 1]}–${MONTHS_LONG[pr.months[1] - 1]}`, open: () => pricingSettingsDialog(ctx, x) },
      { label: 'Contabilità', sub: `Airbnb ${comm('airbnb')} · Booking ${comm('booking')} · cedolare ${pctBp(acc.cedolare_bp)}`, open: () => accountingSettingsDialog(ctx, x) },
      { label: 'Alloggiati Web', sub: allo.text.replace(/^Alloggiati Web: /, '').replace(/^./, (c) => c.toUpperCase()), tone: allo.tone === 'ok' ? 'ok' : allo.tone === 'warn' ? 'warn' : null, open: () => alloggiatiSettingsDialog(ctx, x) },
      (() => { const m = marketSummary(ctx, x); return { label: 'Mercato (Apify)', sub: m.text, tone: m.tone === 'ok' ? null : m.tone, open: () => marketSettingsDialog(ctx, x) }; })(),
    ];
  };
  return h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', { text: 'Case' })),
    h('div', { class: 'grid-2' }, d.houses.map((x) => h('div', { class: 'card house-card', vars: houseVars(x) },
      h('div', { class: 'house-top' }, h('span', { class: 'name', text: x.name })),
      // Le impostazioni si vedono solo aprendo la voce (richiesta di Mattia): qui solo il riassunto.
      h('div', { class: 'rows' }, items(x).map((it) => h('button', { class: 'row row-button set-row', type: 'button', onClick: it.open, attrs: { 'aria-label': `${it.label} di ${x.name}: ${it.sub}` } },
        h('span', { class: 'row-main' },
          h('span', { class: 'row-title', text: it.label }),
          h('span', { class: ['row-sub', 'small', it.tone === 'warn' ? 'warn-text' : it.tone === 'ok' ? 'ok-text' : 'muted'], text: it.sub })),
        icon('chevron', { size: 18 }))))))));
}

function houseDialog(ctx, house) {
  const t = taxSettings(house);
  const v = { max_guests: house.max_guests, checkin_time: house.checkin_time, checkout_time: house.checkout_time,
    tourist_tax: { rates: [...t.rates], max_nights: t.max_nights },
    default_linens: house.default_linens ?? 1, default_towels: house.default_towels ?? 0, receipts_enabled: house.receipts_enabled ?? 0 };
  let taxBad = false;
  const rateInputs = t.rates.map((r, i) => {
    const el = h('input', { class: 'input', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', value: centsToInput(r),
      attrs: { 'aria-label': `Tassa di ${MONTHS_SHORT[i]} in euro a persona a notte` },
      onInput: (e) => {
        const c = parseEuro(e.target.value);
        setFieldError(el, c === null || c > 10000 ? 'Non valido' : '');
        if (c !== null && c <= 10000) v.tourist_tax.rates[i] = c;
        taxBad = rateInputs.some((x) => x.getAttribute('aria-invalid') === 'true');
      } });
    return el;
  });
  const maxN = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'off', placeholder: 'nessun limite', value: t.max_nights ? String(t.max_nights) : '',
    attrs: { 'aria-label': 'Numero massimo di notti tassate' },
    onInput: (e) => { const n = e.target.value.trim() ? parseInt(e.target.value, 10) : null; v.tourist_tax.max_nights = Number.isFinite(n) && n > 0 ? n : null; } });
  const taxGrid = h('div', { class: 'tax-grid' }, rateInputs.map((el, i) => h('label', { class: 'tax-month' }, h('span', { text: MONTHS_SHORT[i] }), el)));
  const max = h('input', { class: 'input', type: 'number', min: '1', max: '50', inputmode: 'numeric', value: String(v.max_guests), onInput: (e) => { v.max_guests = Number(e.target.value); } });
  const cin = timeField({ value: v.checkin_time, label: 'Check-in dalle', quick: ['13:00', '14:00', '15:00', '16:00'], onChange: (t) => { v.checkin_time = t; } });
  const cout = timeField({ value: v.checkout_time, label: 'Check-out entro le', quick: ['09:00', '10:00', '11:00', '12:00'], onChange: (t) => { v.checkout_time = t; } });
  const dlg = openDialog({
    title: house.name,
    content: h('div', { class: 'form-grid' },
      field('Ospiti massimi', max, { full: true }),
      h('div', { class: 'field' }, h('div', { class: 'label', text: 'Check-in dalle' }), cin.el),
      h('div', { class: 'field' }, h('div', { class: 'label', text: 'Check-out entro le' }), cout.el),
      h('div', { class: 'field full' },
        h('div', { class: 'label', text: 'Tassa di soggiorno: € a persona a notte, per mese' }),
        taxGrid,
        h('div', { class: 'hint', text: 'Lascia vuoto o 0 nei mesi in cui non si paga. Il calcolo usa la tariffa del mese di ogni notte.' })),
      field('Notti massime tassate', maxN, { hint: 'Se il Comune tassa solo le prime notti; vuoto = nessun limite' }),
      h('div', { class: 'field full' },
        h('div', { class: 'label', text: 'Biancheria compresa (proposta nelle nuove prenotazioni)' }),
        switchRow('Lenzuola', { checked: Boolean(v.default_linens), onChange: (c) => { v.default_linens = c ? 1 : 0; } }),
        switchRow('Asciugamani', { checked: Boolean(v.default_towels), onChange: (c) => { v.default_towels = c ? 1 : 0; } })),
      h('div', { class: 'field full' },
        h('div', { class: 'label', text: 'Ricevuta del saldo (prenotazioni dirette)' }),
        switchRow('Mostra il pulsante per la ricevuta in PDF', { checked: Boolean(v.receipts_enabled), onChange: (c) => { v.receipts_enabled = c ? 1 : 0; } }),
        h('div', { class: 'hint', text: 'Solo l’importo del saldo all’arrivo, in italiano o in inglese. Usa i dati del contratto (aggiungi lì il codice fiscale, se vuoi che compaia).' }))),
    actions: [
      h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.close() }),
      h('button', { class: 'btn primary', type: 'button', text: 'Salva', onClick: save }),
    ],
  });
  async function save() {
    if (!v.checkin_time || !v.checkout_time) { dlg.setBanner('Scrivi gli orari di check-in e check-out (es. 14:00).'); return; }
    if (taxBad) { dlg.setBanner('Controlla le tariffe della tassa di soggiorno.'); return; }
    try {
      await ctx.act('house.update', { id: house.id, version: house.version, changes: v }, { message: 'Salvato' });
      dlg.close();
    } catch (e) {
      dlg.setBanner(e.message);
    }
  }
}

/* --------------------------- Dati del contratto --------------------------- */

const INFO_FIELDS = [
  ['landlord_name', 'Nome e cognome', { full: true }],
  ['landlord_birth_place', 'Luogo di nascita', {}],
  ['landlord_birth_date', 'Data di nascita', { type: 'date' }],
  ['landlord_residence', 'Residenza', { full: true, hint: 'Comune e indirizzo, come vanno scritti nel contratto' }],
  ['landlord_cf', 'Codice fiscale', { hint: 'Facoltativo: compare solo sulla ricevuta del saldo' }],
  ['city', 'Comune dell’immobile', {}],
  ['cin', 'Codice CIN', { hint: 'Es. IT075031C2…' }],
  ['address', 'Indirizzo dell’immobile', { full: true, hint: 'Es. Via Antonio Rosmini n. 5' }],
  ['description', 'Descrizione', { full: true, hint: 'Es. piano quinto, composta da quattro vani, cucina e servizi' }],
  ['quiet_hours', 'Orari di silenzio', { full: true, hint: 'Es. dalle ore 14:30 alle ore 17:30 e dalle ore 23:00 alle ore 08:00 (vuoto = non indicati)' }],
  ['kwh_day', 'kWh compresi al giorno', { numeric: true, hint: 'Vuoto = luce tutta compresa' }],
  ['kwh_price', 'Prezzo di ogni kWh in più (€)', { decimal: true }],
  ['advance_pct', 'Acconto (% circa)', { numeric: true, hint: 'Es. 30' }],
  ['privacy_contact', 'Contatto per la privacy', { hint: 'Email o telefono per le richieste degli ospiti (facoltativo)' }],
  ['description_en', 'Descrizione in inglese', { full: true, hint: 'Es. fifth floor, consisting of four rooms, kitchen and bathroom' }],
  ['quiet_hours_en', 'Orari di silenzio in inglese', { full: true, hint: 'Es. from 2:30 pm to 5:30 pm and from 11:00 pm to 8:00 am' }],
];

/**
 * Dati che finiscono nel contratto di questa casa. Contengono dati personali del locatore:
 * li vede e li modifica solo l'amministratore, e non stanno nel codice dell'app.
 */
function contractInfoDialog(ctx, house) {
  const info = parseContractInfo(house);
  const v = { ...info, kwh_price: info.kwh_price_cents ? centsToInput(info.kwh_price_cents) : '' };
  v.landlord_sal = info.landlord_sal || 'M';
  const controls = {};
  const mk = ([k, label, opt]) => {
    if (opt.type === 'date') {
      // Data di nascita: si scrive gg/mm/aaaa.
      const f = dateField({ value: v[k], label: `${label} (gg/mm/aaaa)`, calendar: false, min: '1900-01-01', onChange: (iso) => { v[k] = iso; setFieldError(f.input, ''); } });
      controls[k] = f.input;
      return field(label, f.input, { full: opt.full, hint: opt.hint || 'gg/mm/aaaa' });
    }
    const el = h('input', { class: 'input', autocomplete: 'off', value: v[k] === undefined || v[k] === null ? '' : String(v[k]),
      type: opt.type || 'text', inputmode: opt.numeric ? 'numeric' : opt.decimal ? 'decimal' : null,
      onInput: (e) => { v[k] = e.target.value; setFieldError(el, ''); } });
    controls[k] = el;
    return field(label, el, { full: opt.full, hint: opt.hint });
  };
  const sal = h('select', { class: 'input', onChange: (e) => { v.landlord_sal = e.target.value; } },
    h('option', { value: 'M', text: 'Il Sig.', selected: v.landlord_sal === 'M' }),
    h('option', { value: 'F', text: 'La Sig.ra', selected: v.landlord_sal === 'F' }));
  const role = h('select', { class: 'input', onChange: (e) => { v.landlord_role = e.target.value; setFieldError(role, ''); } },
    h('option', { value: '', text: 'Scegli…', selected: !v.landlord_role }),
    Object.keys(ROLES).map((k) => h('option', { value: k, text: ROLES[k][0], selected: v.landlord_role === k })));
  controls.landlord_role = role;
  const rules = h('textarea', { class: 'input', rows: '4', value: v.extra_rules || '', onInput: (e) => { v.extra_rules = e.target.value; } });
  controls.extra_rules = rules;
  const rulesEn = h('textarea', { class: 'input', rows: '3', value: v.extra_rules_en || '', onInput: (e) => { v.extra_rules_en = e.target.value; } });
  controls.extra_rules_en = rulesEn;
  const missing = contractMissing(info);
  const byKey = Object.fromEntries(INFO_FIELDS.map((f) => [f[0], f]));
  const dlg = openDialog({
    title: `Dati del contratto · ${house.name}`,
    content: h('div', { class: 'stack' },
      missing.length ? h('div', { class: 'banner warn', text: `Per far firmare il contratto mancano: ${missing.join(', ')}.` }) : null,
      h('p', { class: 'muted small', text: 'Questi dati compaiono nel contratto. Li vede solo l’amministratore; non escono dal gestionale se non nei contratti.' }),
      h('h3', { text: 'Locatore (chi affitta)' }),
      h('div', { class: 'form-grid' },
        field('Titolo', sal),
        field('In qualità di', role, { hint: 'Del diritto sull’immobile' }),
        ['landlord_name', 'landlord_birth_place', 'landlord_birth_date', 'landlord_residence', 'landlord_cf'].map((k) => mk(byKey[k]))),
      h('h3', { text: 'Immobile' }),
      h('div', { class: 'form-grid' }, ['city', 'cin', 'address', 'description'].map((k) => mk(byKey[k]))),
      h('h3', { text: 'Regole e condizioni' }),
      h('div', { class: 'form-grid' },
        ['quiet_hours', 'kwh_day', 'kwh_price', 'advance_pct', 'privacy_contact'].map((k) => mk(byKey[k])),
        field('Regole particolari della casa', rules, { full: true, hint: 'Facoltativo: una regola per riga, finiscono nell’articolo sugli obblighi' })),
      h('h3', { text: 'Contratto in inglese' }),
      h('p', { class: 'muted small', text: 'Facoltativi: servono per il contratto in inglese. Se restano vuoti, lì si usa il testo italiano.' }),
      h('div', { class: 'form-grid' },
        ['description_en', 'quiet_hours_en'].map((k) => mk(byKey[k])),
        field('Regole particolari in inglese', rulesEn, { full: true, hint: 'Una regola per riga' }))),
    actions: [
      h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.close() }),
      h('button', { class: 'btn primary', type: 'button', text: 'Salva', onClick: save }),
    ],
  });

  async function save() {
    dlg.setBanner('');
    let priceCents = null;
    if (String(v.kwh_price || '').trim()) {
      priceCents = parseEuro(v.kwh_price);
      if (priceCents === null || priceCents <= 0) { setFieldError(controls.kwh_price, 'Prezzo non valido'); dlg.setBanner('Controlla il prezzo dei kWh.'); return; }
    }
    const input = { ...v, kwh_price_cents: priceCents };
    delete input.kwh_price;
    for (const k of ['kwh_day', 'advance_pct']) input[k] = String(input[k] ?? '').trim() ? Number(String(input[k]).trim()) : null;
    const r = checkContractInfo(input);
    if (!r.ok) {
      const ctl = controls[r.field === 'kwh_price_cents' ? 'kwh_price' : r.field];
      if (ctl) setFieldError(ctl, r.error);
      dlg.setBanner(r.error);
      return;
    }
    try {
      await ctx.act('house.update', { id: house.id, version: house.version, changes: { contract_info: r.value } }, { message: 'Dati del contratto salvati' });
      dlg.close();
    } catch (e) {
      if (e.body?.errors) for (const [k, msg] of Object.entries(e.body.errors)) if (controls[k]) setFieldError(controls[k], msg);
      dlg.setBanner(e.message);
    }
  }
}

/* --------------------------- Listino --------------------------- */

/** Regole del listino: settimane, stagione, sconti attivi sui portali, netto minimo, suggerimenti. */
function pricingSettingsDialog(ctx, house) {
  const cur = pricingSettings(house);
  const num = (value, label) => h('input', { class: 'input', inputmode: 'numeric', value: value ? String(value) : '', attrs: { 'aria-label': label }, placeholder: '0' });
  const select = (options, value, label) => h('select', { class: 'input', attrs: { 'aria-label': label } },
    options.map(([v, t]) => h('option', { value: String(v), text: t, selected: v === value })));
  const weekStart = select(WEEKDAYS.map((t, i) => [i, t]), cur.week_start, 'Le settimane iniziano di');
  const monthOpts = MONTHS_LONG.map((t, i) => [i + 1, t]);
  const fromM = select(monthOpts, cur.months[0], 'Primo mese della stagione');
  const toM = select(monthOpts, cur.months[1], 'Ultimo mese della stagione');
  const discA = num(cur.discounts.airbnb, 'Sconto attivo su Airbnb in percentuale');
  const discB = num(cur.discounts.booking, 'Sconto attivo su Booking in percentuale');
  const share = num(cur.portal_guest_share, 'Commissione a carico dell’ospite in percentuale');
  const floor = h('input', { class: 'input', inputmode: 'decimal', value: centsToInput(cur.floor_cents), placeholder: 'nessuno' });
  const hold = num(cur.hold_days, 'Giorni prima dell’arrivo senza sconti');
  const lm = [0, 1, 2].map((i) => ({ days: num(cur.last_minute[i]?.days, 'Entro giorni dall’arrivo'), pct: num(cur.last_minute[i]?.pct, 'Sconto in percentuale') }));
  const gap = num(cur.pace.gap_pts, 'Differenza in punti');
  const up = num(cur.pace.up_pct, 'Aumento in percentuale');
  const down = num(cur.pace.down_pct, 'Sconto in percentuale');
  const pair = (a, b, la, lb) => h('div', { class: 'form-grid' }, field(la, a), field(lb, b));
  const dlg = openDialog({
    title: `Listino · ${house.name}`,
    content: h('div', { class: 'stack' },
      h('div', { class: 'form-grid' },
        field('Le settimane iniziano di', weekStart, { hint: 'Il prezzo a notte vale anche per soggiorni con altri giorni di arrivo' }),
        field('Prezzo diretto minimo a settimana (€)', floor, { hint: 'I suggerimenti non scendono mai sotto. Vuoto = nessuno' })),
      h('h3', { text: 'Prezzi su Airbnb e Booking' }),
      field('Commissione a carico dell’ospite (%)', share, { hint: 'Il resto lo metti tu. Più è alta, più incassi ma più è caro l’annuncio' }),
      h('p', { class: 'muted small', text: 'Consiglio: 93% di solito (2.100 € in diretta → circa 2.550 € su Airbnb). Scendi verso 70% (→ circa 2.420 €) se il listino dice spesso «Troppo alto» o se le settimane restano vuote, soprattutto a giugno e settembre.' }),
      pair(fromM, toM, 'Stagione: dal mese', 'al mese'),
      h('h3', { text: 'Sconti attivi sui portali' }),
      h('p', { class: 'muted small', text: 'Solo se ne hai attivati (es. Genius o tariffe mobile su Booking, promozioni su Airbnb): il prezzo da inserire diventa più alto, così dopo lo sconto l’ospite paga quello giusto. Vuoto = nessuno.' }),
      pair(discA, discB, 'Airbnb (%)', 'Booking (%)'),
      h('h3', { text: 'Suggerimenti' }),
      field('Niente sconti se mancano più di (giorni all’arrivo)', hold, { hint: 'Le prenotazioni arrivano presto: lontano dall’arrivo si tiene il prezzo' }),
      h('p', { class: 'muted small', text: 'Ultimo minuto, solo per settimane ancora da vendere (vale lo scaglione più forte raggiunto):' }),
      lm.map((x, i) => pair(x.days, x.pct, `Scaglione ${i + 1}: entro giorni`, 'sconto %')),
      h('p', { class: 'muted small', text: 'Ritmo delle prenotazioni rispetto all’anno scorso:' }),
      h('div', { class: 'form-grid' },
        field('Differenza che conta (punti %)', gap, { hint: 'Es. 15: luglio venduto al 45% contro il 30% dell’anno scorso' }),
        field('Se va più veloce: aumento %', up),
        field('Se va più lento: sconto %', down, { hint: 'Solo vicino all’arrivo (entro i giorni sopra)' }))),
    actions: [
      h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.close() }),
      h('button', { class: 'btn primary', type: 'button', text: 'Salva', onClick: save }),
    ],
  });

  async function save() {
    dlg.setBanner('');
    const n = (el) => (String(el.value).trim() === '' ? 0 : Number(String(el.value).trim()));
    const fl = parseEuro(floor.value);
    if (fl === null) { setFieldError(floor, 'Importo non valido'); dlg.setBanner('Controlla il prezzo minimo.'); return; }
    const input = {
      week_start: Number(weekStart.value), months: [Number(fromM.value), Number(toM.value)],
      discounts: { airbnb: n(discA), booking: n(discB) }, portal_guest_share: n(share), floor_cents: fl, hold_days: n(hold),
      last_minute: lm.map((x) => ({ days: n(x.days), pct: n(x.pct) })).filter((x) => x.days || x.pct),
      pace: { gap_pts: n(gap), up_pct: n(up), down_pct: n(down) },
    };
    const r = checkPricingSettings(input);
    if (!r.ok) { dlg.setBanner(r.error); return; }
    try {
      await ctx.act('house.update', { id: house.id, version: house.version, changes: { pricing: r.value } }, { message: 'Impostazioni del listino salvate' });
      dlg.close();
    } catch (e) {
      dlg.setBanner(e.message);
    }
  }
}

/* --------------------------- Preventivi --------------------------- */

/** Regole dei preventivi di una casa: validità, cauzione, notti minime, correzioni del prezzo, extra, nota finale. */
function quoteSettingsDialog(ctx, house) {
  const cur = quoteSettings(house);
  const num = (value, label, attrs = {}) => h('input', { class: 'input', inputmode: 'numeric', value: value === null || value === undefined ? '' : String(value), attrs: { 'aria-label': label }, ...attrs });
  const validity = num(cur.validity_days, 'Validità in giorni');
  const security = h('input', { class: 'input', inputmode: 'decimal', value: centsToInput(cur.security_cents) });
  const windowDays = num(cur.window_days, 'Giorni prima e dopo');
  const minInputs = cur.min_nights.map((v, i) => num(v || '', `Notti minime a ${MONTHS_SHORT[i]}`, { placeholder: '–' }));
  const minGrid = h('div', { class: 'tax-grid' }, minInputs.map((el, i) => h('label', { class: 'tax-month' }, h('span', { text: MONTHS_SHORT[i] }), el)));
  const long = [0, 1].map((i) => ({ nights: num(cur.long_stay[i]?.nights ?? '', 'Da quante notti'), pct: num(cur.long_stay[i]?.pct ?? '', 'Sconto in percentuale') }));
  const early = { days: num(cur.early.days || '', 'Giorni di anticipo'), pct: num(cur.early.pct || '', 'Aumento in percentuale') };
  const last = { days: num(cur.last_minute.days || '', 'Giorni prima dell’arrivo'), pct: num(cur.last_minute.pct || '', 'Sconto in percentuale') };
  const site = h('input', { class: 'input', type: 'url', inputmode: 'url', autocomplete: 'off', value: cur.site_url || '', placeholder: 'https://…' });
  const note = h('textarea', { class: 'input', rows: '2', value: cur.note });
  const noteEn = h('textarea', { class: 'input', rows: '2', value: cur.note_en });

  const extras = cur.extras.map((x) => ({ ...x, price: centsToInput(x.price_cents) }));
  const extrasBox = h('div', { class: 'stack' });
  const drawExtras = () => extrasBox.replaceChildren(
    ...extras.map((x, i) => h('div', { class: 'form-grid extra-row' },
      field('Nome', h('input', { class: 'input', value: x.label, onInput: (e) => { x.label = e.target.value; } })),
      field('Nome in inglese', h('input', { class: 'input', value: x.label_en || '', onInput: (e) => { x.label_en = e.target.value; } })),
      field('Prezzo (€)', h('input', { class: 'input', inputmode: 'decimal', value: x.price, onInput: (e) => { x.price = e.target.value; } })),
      field('Si conta', h('select', { class: 'input', onChange: (e) => { x.unit = e.target.value; } },
        Object.entries(EXTRA_UNITS).map(([k, u]) => h('option', { value: k, text: u.it, selected: x.unit === k })))),
      h('div', { class: 'field full' }, h('button', { class: 'btn ghost danger small', type: 'button', text: `Togli ${x.label || 'questo extra'}`, onClick: () => { extras.splice(i, 1); drawExtras(); } })))),
    extras.length < 10 ? h('div', null, h('button', { class: 'btn small', type: 'button', onClick: () => { extras.push({ label: '', label_en: '', price: '', unit: 'soggiorno' }); drawExtras(); } }, icon('plus', { size: 16 }), 'Aggiungi un extra')) : null);
  drawExtras();

  const pair = (a, b, la, lb) => h('div', { class: 'form-grid' }, field(la, a), field(lb, b));
  const dlg = openDialog({
    title: `Preventivi · ${house.name}`,
    content: h('div', { class: 'stack' },
      h('div', { class: 'form-grid' },
        field('Validità del preventivo (giorni)', validity),
        field('Cauzione proposta (€)', security, { hint: 'Si può cambiare in ogni preventivo' })),
      h('h3', { text: 'Notti minime per mese' }),
      h('p', { class: 'muted small', text: 'Solo un avviso nel preventivo, non un blocco. Vuoto = nessun minimo.' }),
      minGrid,
      h('h3', { text: 'Prezzo consigliato' }),
      field('Periodo simile: giorni prima e dopo la settimana', windowDays, { hint: 'Lo storico usa la stessa settimana degli anni passati ± questi giorni (da 0 a 3: i prezzi cambiano di settimana in settimana)' }),
      h('p', { class: 'muted small', text: 'Correzioni automatiche (vuoto o 0 = nessuna):' }),
      pair(long[0].nights, long[0].pct, 'Soggiorno lungo: da notti', 'sconto %'),
      pair(long[1].nights, long[1].pct, 'Soggiorno più lungo: da notti', 'sconto %'),
      pair(early.days, early.pct, 'Richiesta anticipata: almeno giorni prima', 'aumento %'),
      pair(last.days, last.pct, 'Ultimo minuto: entro giorni dall’arrivo', 'sconto %'),
      h('h3', { text: 'Extra' }),
      extrasBox,
      h('h3', { text: 'Sito della casa' }),
      field('Indirizzo del sito', site, { full: true, hint: 'Nel messaggio: "Qui trovi più foto e altre informazioni sulla casa". Vuoto = niente link.' }),
      h('h3', { text: 'Nota in fondo al messaggio' }),
      h('div', { class: 'form-grid' }, field('In italiano', note, { full: true, hint: 'Facoltativa, es. "Per qualsiasi domanda sono a disposizione."' }), field('In inglese', noteEn, { full: true }))),
    actions: [
      h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.close() }),
      h('button', { class: 'btn primary', type: 'button', text: 'Salva', onClick: save }),
    ],
  });

  async function save() {
    dlg.setBanner('');
    const n = (el) => (String(el.value).trim() === '' ? 0 : Number(String(el.value).trim()));
    const sec = parseEuro(security.value);
    if (sec === null) { setFieldError(security, 'Importo non valido'); dlg.setBanner('Controlla la cauzione.'); return; }
    const ex = [];
    for (const x of extras) {
      if (!String(x.label).trim() && !String(x.price).trim()) continue;
      const c = parseEuro(x.price);
      if (c === null) { dlg.setBanner(`Prezzo non valido per ${x.label || 'un extra'}.`); return; }
      ex.push({ id: x.id, label: x.label, label_en: x.label_en, price_cents: c, unit: x.unit });
    }
    const input = {
      validity_days: n(validity), security_cents: sec, window_days: n(windowDays),
      min_nights: minInputs.map(n),
      long_stay: long.map((x) => ({ nights: n(x.nights), pct: n(x.pct) })).filter((x) => x.nights || x.pct),
      early: { days: n(early.days), pct: n(early.pct) },
      last_minute: { days: n(last.days), pct: n(last.pct) },
      extras: ex, site_url: site.value, note: note.value, note_en: noteEn.value,
    };
    const r = checkQuoteSettings(input);
    if (!r.ok) { if (r.field === 'site_url') setFieldError(site, r.error); dlg.setBanner(r.error); return; }
    try {
      await ctx.act('house.update', { id: house.id, version: house.version, changes: { quote_settings: r.value } }, { message: 'Impostazioni dei preventivi salvate' });
      dlg.close();
    } catch (e) {
      dlg.setBanner(e.message);
    }
  }
}
