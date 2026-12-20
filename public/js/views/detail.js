// Scheda della prenotazione e procedure guidate di check-in e check-out.

import { h, icon, newId } from '../dom.js';
import { houseVars, tag, chan, field, setFieldError, openDialog, switchRow, confirmDialog, segmented, alertIcon } from '../ui.js';
import { fmtLong, fmtShort, nights, todayRome } from '../../shared/dates.js';
import { fmtEuro, parseEuro, centsToInput } from '../../shared/money.js';
import {
  CHANNELS, arrivalReminderItems, MINORS, SECURITY_STATUS, balanceDue, bookingAlerts, checkinSteps, checkoutSteps,
  missingRequired, nextStep, parseSteps, phase, statusTags, stepLabel, guestsLabel,
  extraLabel, extrasTotal, enteredAfterStay } from '../../shared/booking.js';
import { openBookingForm } from './form.js';
import { runNextAction, patchSteps, cancelBooking, restoreBooking } from './actions.js';
import { alertActions, waLink, waNumber } from './contact.js';
import { arrivalMessage } from '../../shared/welcome.js';
import { contractPanel, contractOf, openContract } from './contract.js';
import { meterSummary, openMeter } from './meter.js';
import { fmtKwh } from '../../shared/meter.js';
import { PAY_METHODS } from '../../shared/accounting.js';
import { stayAccountPanel, addStayCosts, askPayMethod } from './accounting.js';
import { guestsPanel, openGuests, alloggiatiReady } from './guests.js';
import { euroIt, receiptBlocks, receiptFileName } from '../../shared/receipt.js';
import { buildReceiptPdf } from '../pdf.js';

function notFound(ctx) {
  return h('div', { class: 'card' }, h('div', { class: 'empty' },
    h('p', { text: 'Prenotazione non trovata. Forse è stata eliminata o il collegamento non è corretto.' }),
    h('p', null, h('a', { href: '#/prenotazioni', text: 'Torna alle prenotazioni' }))));
}

function backLink(ctx, b) {
  return h('a', { class: 'btn ghost', href: '#/prenotazioni', onClick: () => { ctx.ui.houseId = b.house_id; } }, icon('back'), 'Prenotazioni');
}

export function renderDetail(ctx, id) {
  const { store, ui } = ctx;
  const d = store.data;
  const b = d.bookings.find((x) => x.id === id);
  if (!b) return notFound(ctx);
  const house = d.houses.find((x) => x.id === b.house_id);
  const p = phase(b, ui.today, ctx.clock(b));
  const step = nextStep(b, ui.today, house, ui.now);
  const alerts = bookingAlerts(b, ui.today, d.bookings, ctx.clock(b));
  const n = nights(b.check_in, b.check_out);
  const year = Number(ui.today.slice(0, 4));
  // Storico (inserito a soggiorno finito): niente ospiti, Questura, contratto, check-in e check-out da rivedere.
  const history = b.stage === 'chiusa' && enteredAfterStay(b);
  const editable = b.stage !== 'cancellata';

  const head = h('div', { class: 'detail-head' },
    h('div', { class: 'detail-band' }),
    h('div', { class: 'detail-top' },
      h('div', { class: 'stack' },
        h('div', { class: 'row-sub' }, h('span', { class: 'house-dot' }), house.name, chan(b.channel), h('span', { class: 'tag', text: p.label })),
        h('h1', { text: b.guest_name }),
        h('div', { class: 'muted', text: `${fmtLong(b.check_in, year)} → ${fmtLong(b.check_out, year)} · ${n} ${n === 1 ? 'notte' : 'notti'} · ${guestsLabel(b)}` }),
        b.ext_uid || b.ext_url ? h('div', { class: 'row-sub' },
          h('span', { text: `Collegata al calendario ${CHANNELS[b.channel].label}: le date si aggiornano da sole.` }),
          b.ext_url ? h('a', { href: b.ext_url, target: '_blank', rel: 'noopener noreferrer', text: `Apri su ${CHANNELS[b.channel].label}` }) : null) : null,
        h('div', { class: 'tags' }, statusTags(b, ui.today).map(tag), history ? tag({ text: 'Storico', tone: 'neutral' }) : null)),
      h('div', { class: 'btn-row' },
        editable ? h('button', { class: 'btn', type: 'button', onClick: () => openBookingForm(ctx, { existing: b }) }, icon('edit', { size: 16 }), 'Modifica') : null)));

  const next = step.action || b.stage === 'confermata' ? h('div', { class: ['next-box', step.urgent && 'urgent'] },
    h('div', { class: 'next-label', text: 'Prossimo passo' }),
    h('div', { text: step.text }),
    step.action ? h('button', { class: 'btn house', type: 'button', text: step.label, onClick: () => runNextAction(ctx, b, step.action) }) : null) : null;
  if (next) next.style.marginBottom = '18px';

  // Ogni avviso ha il suo pulsante per sistemarlo subito (chiedere, segnare, completare).
  const alertBox = alerts.length ? h('div', { class: 'card' }, h('div', { class: 'rows' }, alerts.map((a) =>
    h('div', { class: 'row alert-row' }, h('span', { class: ['lvl', a.level] }, alertIcon(a.key)),
      h('span', { class: 'row-main' }, h('span', { class: 'row-title', text: a.text }), alertActions(ctx, b, a)))))) : null;

  // Promemoria per l'arrivo: cosa preparare e cosa incassare.
  const reminders = b.stage === 'confermata' ? panel('Promemoria per l’arrivo',
    remindList(arrivalReminderItems(b, house, ctx.clock(b).extras))) : null;
  if (reminders) reminders.style.marginBottom = '18px';
  const welcome = history ? null : welcomePanel(ctx, b, house);
  if (welcome) welcome.style.marginBottom = '18px';
  if (alertBox) alertBox.style.marginBottom = '18px';

  const due = balanceDue(b);
  const money = [
    ['Totale', b.total_cents ? fmtEuro(b.total_cents) : '—'],
    b.channel === 'diretto' ? ['Acconto', b.deposit_cents ? `${fmtEuro(b.deposit_cents)} · ${b.deposit_paid ? 'ricevuto' : 'non ancora ricevuto'}` : '—'] : ['Pagamento', `tramite ${CHANNELS[b.channel].label}`],
    b.channel === 'diretto' && b.stage === 'confermata' && b.total_cents > 0 ? [b.deposit_paid ? 'Saldo all’arrivo' : 'Ancora da incassare', fmtEuro(due)] : null,
    ['Cauzione', b.security_cents ? `${fmtEuro(b.security_cents)} · ${SECURITY_STATUS[b.security_status].toLowerCase()}` : 'nessuna'],
    b.security_status === 'trattenuta' ? ['Trattenuto', `${fmtEuro(b.security_withheld_cents)} · ${b.security_note || ''}`] : null,
  ].filter(Boolean);

  const phoneDigits = (b.phone || '').replace(/[^\d+]/g, '');
  const wa = waNumber(b.phone);
  const contacts = h('div', { class: 'stack' },
    kv([
      ['Telefono', b.phone || '—'],
      ['Email', b.email || '—'],
      ['Orario di arrivo', b.arrival_time || 'da chiedere'],
    ]),
    b.phone ? h('div', { class: 'btn-row' },
      h('a', { class: 'btn small', href: `tel:${phoneDigits}` }, icon('phone', { size: 16 }), 'Chiama'),
      wa ? h('a', { class: 'btn small', href: `https://wa.me/${wa}`, target: '_blank', rel: 'noopener noreferrer' }, icon('chat', { size: 16 }), 'WhatsApp') : null) : null);

  const details = kv([
    ['Lenzuola', b.linens ? 'sì' : 'no'],
    ['Asciugamani', b.towels ? 'sì' : 'no'],
    ['Delega minorenni', MINORS[b.minors_delegation]],
    meterSummary(b, house) ? ['Contatore della luce', meterSummary(b, house)] : null,
    b.stage === 'chiusa' && !history ? ['Recensione', b.review_ok ? 'si può chiedere' : 'meglio di no'] : null,
    history && b.booked_on ? ['Prenotata il', fmtShort(b.booked_on)] : null,
    b.notes ? ['Note della prenotazione', b.notes] : null,
  ].filter(Boolean));

  const flows = [];
  if (history) { /* storico: niente check-in e check-out da rivedere */ } else if (b.stage !== 'confermata' && b.stage !== 'cancellata') flows.push(h('a', { class: 'btn small', href: `#/p/${b.id}/checkin`, text: 'Rivedi check-in' }));
  if (!history && (b.stage === 'partita' || b.stage === 'chiusa')) flows.push(h('a', { class: 'btn small', href: `#/p/${b.id}/checkout`, text: 'Rivedi check-out' }));

  return h('div', { vars: houseVars(house) },
    h('div', { class: 'page-head' }, backLink(ctx, b), ctx.syncChip()),
    head, next, alertBox, reminders, welcome,
    h('div', { class: 'grid-2' },
      panel('Soldi', h('div', { class: 'stack' }, kv(money), extrasBlock(ctx, b), receiptBlock(ctx, b, house))),
      // Contatti e dettagli insieme (giro di semplificazione 23/11): una scheda in meno.
      panel('Contatti e dettagli', h('div', { class: 'stack' }, contacts, h('hr', { class: 'soft' }), details)),
      panel('Note', notesBlock(ctx, b)),
      b.channel === 'diretto' && !history ? contractPanel(ctx, b) : null),
    b.stage !== 'cancellata' && !history ? h('div', { class: 'section' }, guestsPanel(ctx, b)) : null,
    h('div', { class: 'section' }, stayAccountPanel(ctx, b)),
    h('div', { class: 'section' },
      h('div', { class: 'btn-row' }, flows,
        b.stage === 'cancellata'
          ? h('button', { class: 'btn', type: 'button', text: 'Ripristina prenotazione', onClick: () => restoreBooking(ctx, b) })
          : h('button', { class: 'btn danger', type: 'button', text: 'Cancella prenotazione', onClick: () => cancelBooking(ctx, b) }))),
    historyBlock(ctx, b));
}

/* ------------------------------- Messaggio prima dell'arrivo ------------------------------- */

const autoLinkAsked = new Set(); // prenotazioni per cui il link del modulo è già stato chiesto (una volta sola)
let welcomeLang = 'it';

/**
 * Messaggio per l'ospite prima dell'arrivo (testo deciso da Mattia il 20/12): indirizzo, check-in, link del modulo
 * ospiti, cosa pagare all'arrivo, asciugamani, guida della casa. Il link del modulo si crea da solo se manca.
 */
function welcomePanel(ctx, b, house) {
  const { store, ui } = ctx;
  if (b.stage !== 'confermata' || ui.today > b.check_in) return null;
  const base = (store.info.formBases || {})[b.house_id] || store.info.formBase;
  const formUsable = Boolean(base) && !b.alloggiati_at && !b.guest_form_at;
  const waiting = formUsable && !b.guest_form_token;
  if (waiting && !autoLinkAsked.has(b.id)) {
    autoLinkAsked.add(b.id);
    // Dopo il disegno della pagina (la creazione aggiorna i dati e ridisegna).
    setTimeout(() => { ctx.act('booking.guest_link', { id: b.id, action: 'create' }, { quiet: true }).catch(() => {}); }, 0);
  }
  const formLink = formUsable && b.guest_form_token ? `${base}/${b.guest_form_token}` : null;
  const extras = ctx.clock(b).extras || [];
  const box = h('div', { class: 'stack' });
  const draw = () => {
    const text = arrivalMessage({ b, house, extras, formLink, lang: welcomeLang });
    const wa = waLink(b.phone, text);
    box.replaceChildren(...[
      segmented([{ value: 'it', label: 'Italiano' }, { value: 'en', label: 'English' }], welcomeLang, (v) => { welcomeLang = v; draw(); }, 'Lingua del messaggio'),
      h('div', { class: 'welcome-text', text }),
      waiting ? h('p', { class: 'hint', text: 'Sto preparando il link del modulo per gli ospiti: compare nel messaggio tra un attimo.' }) : null,
      h('div', { class: 'btn-row' },
        wa ? h('a', { class: 'btn small primary', href: wa, target: '_blank', rel: 'noopener noreferrer' }, icon('chat', { size: 16 }), 'Apri WhatsApp')
          : h('button', { class: 'btn small', type: 'button', onClick: () => openBookingForm(ctx, { existing: b, focus: 'phone' }) }, 'Aggiungi il telefono per WhatsApp'),
        h('button', { class: 'btn small', type: 'button', onClick: async () => {
          try { await navigator.clipboard.writeText(text); ctx.toast('Messaggio copiato'); } catch { ctx.toast('Non riesco a copiare: tieni premuto sul testo', { bad: true }); }
        } }, 'Copia')),
    ].filter(Boolean));
  };
  draw();
  return panel('Messaggio per l’ospite', box);
}

/* ------------------------------- Ricevuta del saldo ------------------------------- */

/**
 * Ricevuta del saldo (solo dirette, solo se attiva per la casa, solo l'amministratore).
 * Si crea una volta (numero progressivo); poi si scarica o si condivide in italiano o in inglese.
 */
function receiptBlock(ctx, b, house) {
  const { store } = ctx;
  if (!house.receipts_enabled || b.channel !== 'diretto' || b.stage === 'cancellata') return null;
  const r = (store.data.payReceipts || []).find((x) => x.booking_id === b.id);
  const due = balanceDue(b);
  const out = h('div', { class: 'stack acc-tight receipt-block' }, h('hr', { class: 'soft' }), h('strong', { text: 'Ricevuta del saldo' }));
  if (!r) {
    if (!(due > 0)) return null;
    const year = Number(ctx.ui.today.slice(0, 4));
    const next = 1 + Math.max(0, ...(store.data.payReceipts || []).filter((x) => x.house_id === house.id && x.year === year).map((x) => x.number));
    out.append(
      h('p', { class: 'muted small', text: `Per ${euroIt(due)} (il saldo all’arrivo). Si crea una volta sola, con il numero successivo.` }),
      h('div', null, h('button', { class: 'btn small', type: 'button', onClick: async () => {
        if (!(await confirmDialog({ title: 'Creare la ricevuta?', text: `Ricevuta n. ${next}/${year} a ${b.guest_name} per ${euroIt(due)}. Il numero non si può più riusare.`, okLabel: 'Crea' }))) return;
        ctx.act('payreceipt.issue', { booking_id: b.id }, { message: 'Ricevuta creata' }).catch(() => {});
      } }, icon('plus', { size: 16 }), 'Crea la ricevuta')));
    return out;
  }
  let data = {};
  try { data = JSON.parse(r.data); } catch { data = {}; }
  const rec = { ...r, data };
  const make = async (lang) => {
    const title = lang === 'en' ? `Receipt ${r.number}/${r.year}` : `Ricevuta ${r.number}/${r.year}`;
    const bytes = buildReceiptPdf({ blocks: receiptBlocks(rec, lang), lang, title, issuedAt: r.issued_at, houseName: house.name });
    const file = new File([bytes], receiptFileName(rec, house.name, lang), { type: 'application/pdf' });
    let shared = false;
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title }); shared = true; }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    if (!shared) {
      const url = URL.createObjectURL(file);
      const a = h('a', { href: url, download: file.name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  };
  out.append(...[
    h('p', { class: 'small', text: `N. ${r.number}/${r.year} · ${euroIt(r.amount_cents)} · del ${data.issued_on ? data.issued_on.split('-').reverse().join('/') : ''}` }),
    due !== r.amount_cents ? h('p', { class: 'small warn-text', text: `Attenzione: dopo la ricevuta il saldo è cambiato (ora ${euroIt(due)}).` }) : null,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn small', type: 'button', onClick: () => make('it') }, icon('download', { size: 16 }), 'In italiano'),
      h('button', { class: 'btn small', type: 'button', onClick: () => make('en') }, icon('download', { size: 16 }), 'In inglese'))].filter(Boolean));
  return out;
}

/* ------------------------------- Extra ------------------------------- */

/** Extra della prenotazione (es. tassa di soggiorno): elenco, incassato sì/no, totale. */
function extrasBlock(ctx, b) {
  const list = ctx.clock(b).extras;
  const editable = b.stage !== 'cancellata';
  const latest = (x) => ctx.store.data.extras.find((e) => e.id === x.id) || x;
  const togglePaid = async (x) => {
    const paid = latest(x).paid ? 0 : 1;
    // Per ogni incasso si segna se è arrivato con bonifico o in contanti.
    const method = paid ? await askPayMethod(`${extraLabel(x)} · ${fmtEuro(x.amount_cents)}: come è stato pagato?`) : null;
    if (method === undefined) return;
    const cur = latest(x);
    const changes = { paid, paid_method: method };
    ctx.act('extra.update', { id: x.id, version: cur.version, changes }, {
      optimistic: (d) => ({ ...d, extras: d.extras.map((e) => (e.id === x.id ? { ...e, ...changes } : e)) }),
      message: paid ? 'Segnato come incassato' : 'Segnato come da incassare',
    }).catch(() => {});
  };
  const remove = async (x) => {
    const ok = await confirmDialog({ title: 'Togliere questo extra?', text: `${extraLabel(x)} · ${fmtEuro(x.amount_cents)}`, okLabel: 'Togli', danger: true });
    if (!ok) return;
    ctx.act('extra.delete', { id: x.id }, {
      optimistic: (d) => ({ ...d, extras: d.extras.filter((e) => e.id !== x.id) }),
      message: 'Extra tolto',
      undo: () => ctx.act('extra.restore', { id: x.id }),
    }).catch(() => {});
  };
  const rows = list.map((x) => h('div', { class: 'extra-row' },
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title', text: `${extraLabel(x)} · ${fmtEuro(x.amount_cents)}` }),
      h('span', { class: 'row-sub' }, tag({ text: x.paid ? `Incassato${x.paid_method ? ` · ${PAY_METHODS[x.paid_method].toLowerCase()}` : ''}` : 'Da incassare', tone: x.paid ? 'ok' : 'warn' }))),
    editable ? h('span', { class: 'btn-row' },
      h('button', { class: 'btn small', type: 'button', text: x.paid ? 'Segna da incassare' : 'Segna incassato', onClick: () => togglePaid(x) }),
      x.kind === 'tassa_soggiorno'
        ? h('button', { class: 'btn small ghost', type: 'button', text: 'Modifica', onClick: () => openBookingForm(ctx, { existing: ctx.store.data.bookings.find((y) => y.id === b.id) || b, focus: 'tax_amount' }) })
        : [h('button', { class: 'btn small ghost', type: 'button', text: 'Modifica', onClick: () => extraDialog(ctx, b, latest(x)) }),
          h('button', { class: 'btn small ghost', type: 'button', attrs: { 'aria-label': `Togli ${extraLabel(x)}` }, onClick: () => remove(x) }, icon('close', { size: 16 }))]) : null));
  const sum = extrasTotal(list);
  const grand = (b.total_cents || 0) + sum;
  return h('div', { class: 'stack extras' },
    h('div', { class: 'extras-head' }, h('strong', { text: 'Extra (a parte)' }),
      editable ? h('button', { class: 'btn small', type: 'button', onClick: () => extraDialog(ctx, b, null) }, icon('plus', { size: 16 }), 'Aggiungi extra') : null),
    list.length ? rows : h('p', { class: 'hint', text: `Nessun extra. La tassa di soggiorno si inserisce in "Modifica"; qui puoi aggiungere altro che l’ospite paga a parte${b.channel !== 'diretto' ? `, fuori da ${CHANNELS[b.channel].label}` : ''}.` }),
    list.length ? kv([
      ['Totale extra', `${fmtEuro(sum)}${extrasTotal(list, { unpaid: true }) ? ` · da incassare ${fmtEuro(extrasTotal(list, { unpaid: true }))}` : ' · tutto incassato'}`],
      b.total_cents > 0
        ? ['Totale prenotazione', `${fmtEuro(grand)} (${b.channel === 'diretto' ? 'soggiorno' : CHANNELS[b.channel].label} ${fmtEuro(b.total_cents)} + extra ${fmtEuro(sum)})`]
        : ['Totale prenotazione', `manca il prezzo del soggiorno${b.channel !== 'diretto' ? ` su ${CHANNELS[b.channel].label}` : ''} (extra ${fmtEuro(sum)})`],
    ]) : null);
}

/** Aggiungi o modifica un extra "a parte" (garage, transfer…). La tassa di soggiorno si gestisce nel modulo della prenotazione. */
function extraDialog(ctx, b, existing) {
  const v = existing ? { label: existing.label || '', amount: existing.amount_cents, paid: existing.paid, method: existing.paid_method || null } : { label: '', amount: 0, paid: 0, method: null };
  const methodBox = h('div', { class: 'field' });
  const drawMethod = () => {
    methodBox.hidden = !v.paid;
    methodBox.replaceChildren(h('div', { class: 'label', text: 'Come è stato pagato' }),
      segmented(Object.entries(PAY_METHODS).map(([k, l]) => ({ value: k, label: l })), v.method, (m) => { v.method = m; dirty = true; drawMethod(); }, 'Come è stato pagato'));
  };
  drawMethod();
  let dirty = false;
  const amount = h('input', { class: 'input', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', value: centsToInput(v.amount),
    attrs: { 'aria-label': 'Importo in euro' },
    onInput: (e) => { const c = parseEuro(e.target.value); setFieldError(amount, c === null ? 'Importo non valido' : ''); if (c !== null) v.amount = c; dirty = true; } });
  const label = h('input', { class: 'input', maxlength: '80', value: v.label, autocomplete: 'off', placeholder: 'es. garage, transfer, animale',
    onInput: (e) => { v.label = e.target.value; setFieldError(label, ''); dirty = true; } });
  const dlg = openDialog({
    title: existing ? 'Modifica extra' : 'Aggiungi extra',
    canClose: () => !dirty || confirmDialog({ title: 'Uscire senza salvare?', text: 'L’extra non verrà salvato.', okLabel: 'Esci senza salvare' }),
    content: h('div', { class: 'stack' },
      field('Descrizione', label), field('Importo (€)', amount),
      switchRow('Già incassato', { checked: Boolean(v.paid), onChange: (c) => { v.paid = c ? 1 : 0; dirty = true; drawMethod(); } }),
      methodBox,
      h('p', { class: 'hint', text: 'La tassa di soggiorno si inserisce in "Modifica" della prenotazione, dove si calcola da sola.' })),
    actions: [
      h('button', { class: 'btn', type: 'button', text: 'Annulla', onClick: () => dlg.requestClose() }),
      h('button', { class: 'btn primary', type: 'button', text: 'Salva', onClick: save }),
    ],
  });
  setTimeout(() => label.focus(), 50);
  async function save() {
    if (!v.label.trim()) { setFieldError(label, 'Scrivi a cosa si riferisce'); label.focus(); return; }
    if (!v.amount) { setFieldError(amount, 'Scrivi l’importo'); amount.focus(); return; }
    const extra = { label: v.label.trim(), amount_cents: v.amount, paid: v.paid, paid_method: v.paid ? v.method : null };
    try {
      if (existing) {
        const cur = ctx.store.data.extras.find((e) => e.id === existing.id) || existing;
        await ctx.act('extra.update', { id: existing.id, version: cur.version, changes: extra }, { message: 'Extra aggiornato' });
      } else {
        const id = newId();
        await ctx.act('extra.add', { id, bookingId: b.id, extra: { kind: 'altro', ...extra } }, {
          optimistic: (d) => ({ ...d, extras: [...d.extras, { id, booking_id: b.id, kind: 'altro', ...extra, persons: null, deleted: 0, rev: -1, version: 1 }] }),
          message: 'Extra aggiunto',
        });
      }
      dirty = false;
      dlg.close();
    } catch (e) {
      dlg.setBanner(e.message);
    }
  }
}

/** Elenco dei promemoria: soldi in verde e grassetto, obblighi in evidenza, il resto normale. */
function remindList(items) {
  const label = { money: 'Da incassare', must: 'Da fare' };
  return h('ul', { class: 'remind' }, items.map((x) => h('li', { class: ['remind-' + x.level] },
    x.level !== 'info' ? h('span', { class: 'remind-tag', text: label[x.level] }) : null,
    h('span', { text: x.text }))));
}

function panel(title, content) {
  return h('section', { class: 'card card-pad stack' }, h('h2', { text: title }), content);
}

function kv(pairs) {
  return h('dl', { class: 'kv' }, pairs.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]));
}

function notesBlock(ctx, b) {
  const { store, ui } = ctx;
  const users = Object.fromEntries(store.data.users.map((u) => [u.email, u.name]));
  const notes = store.data.notes.filter((x) => x.booking_id === b.id);
  const key = `note-${b.id}`;
  const input = h('textarea', { class: 'input', placeholder: 'Scrivi una nota…', maxlength: '1000', dataset: { key },
    attrs: { 'aria-label': 'Nuova nota' }, onInput: (e) => { ui.drafts[key] = e.target.value; } });
  input.value = ui.drafts[key] || '';
  input.style.minHeight = '64px';
  function save() {
    const text = (ui.drafts[key] || '').trim();
    if (!text) { input.focus(); return; }
    const id = newId();
    ui.drafts[key] = '';
    input.value = '';
    ctx.act('note.add', { id, bookingId: b.id, text }, {
      optimistic: (d) => ({ ...d, notes: [...d.notes, { id, booking_id: b.id, text, created_at: new Date().toISOString(), created_by: d.me.email, rev: -1 }] }),
      message: 'Nota salvata',
      undo: () => ctx.act('note.delete', { id }),
    }).catch(() => { ui.drafts[key] = text; ctx.render(); });
  }
  const remove = (note) => ctx.act('note.delete', { id: note.id }, {
    optimistic: (d) => ({ ...d, notes: d.notes.filter((x) => x.id !== note.id) }),
    message: 'Nota eliminata',
    undo: () => ctx.act('note.restore', { id: note.id }),
  }).catch(() => {});
  return h('div', { class: 'stack' },
    notes.length ? notes.map((note) => h('div', { class: 'note' },
      h('div', { class: 'note-text' }, note.text,
        h('div', { class: 'note-meta', text: `${users[note.created_by] || note.created_by || ''} · ${formatWhen(note.created_at)}` })),
      h('button', { class: 'btn ghost icon-only small', type: 'button', onClick: () => remove(note), attrs: { 'aria-label': 'Elimina nota' } }, icon('trash', { size: 16 }))))
      : h('p', { class: 'muted small', text: 'Nessuna nota.' }),
    input,
    h('div', null, h('button', { class: 'btn', type: 'button', text: 'Salva nota', onClick: save })));
}

function formatWhen(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  } catch { return ''; }
}

const ACTIONS = {
  create: 'Prenotazione creata', update: 'Modificata', checkin: 'Check-in concluso', checkout: 'Check-out concluso',
  close: 'Soggiorno chiuso', cancel: 'Cancellata', restore: 'Ripristinata', step_back: 'Tornata alla fase precedente',
  checkin_step: 'Passaggio del check-in', checkout_step: 'Passaggio del check-out', delete: 'Nota eliminata',
  sync: 'Aggiornata dal calendario', ext_ack: 'Avviso del calendario segnato come visto',
};
const CONTRACT_ACTIONS = { sign: 'Contratto firmato sull’iPad', delete: 'Contratto eliminato', purge: 'Contratto cancellato (fine del periodo di conservazione)' };
const FIELDS = {
  guest_name: 'nome', phone: 'telefono', email: 'email', guests: 'persone', check_in: 'arrivo', check_out: 'partenza',
  arrival_time: 'orario di arrivo', total_cents: 'totale', deposit_cents: 'acconto', deposit_paid: 'acconto ricevuto',
  security_cents: 'cauzione', linens: 'lenzuola', towels: 'asciugamani', minors_delegation: 'delega minorenni', notes: 'note',
  channel: 'canale', security_status: 'cauzione', security_withheld_cents: 'trattenuto', review_ok: 'recensione', stage: 'fase',
  needs_details: 'dati completati', ext_gone: 'presenza nel calendario', ext_uid: 'collegamento al calendario',
};

function historyBlock(ctx, b) {
  const { ui, store } = ctx;
  const holder = h('div', { class: 'card card-pad' });
  const cached = ui.history[b.id];
  const stepTitles = Object.fromEntries([...checkinSteps({ ...b, channel: 'diretto', minors_delegation: 'da_chiedere' }), ...checkoutSteps(b)].map((s) => [s.key, s.title]));
  const show = (list) => {
    holder.replaceChildren(list.length ? h('div', null, list.map((x) => {
      let what = x.entity === 'note' ? (x.action === 'create' ? 'Nota aggiunta' : x.action === 'restore' ? 'Nota ripristinata' : 'Nota eliminata')
        : x.entity === 'contract' ? CONTRACT_ACTIONS[x.action] || 'Contratto'
          : ACTIONS[x.action] || x.action;
      if ((x.action === 'update' || x.action === 'sync') && x.changes) what += `: ${Object.keys(x.changes).map((k) => FIELDS[k] || k).join(', ')}`;
      if (x.action === 'cancel' && x.changes?.motivo) what += ` (${x.changes.motivo[1]})`;
      if ((x.action === 'checkin_step' || x.action === 'checkout_step') && x.changes) {
        const [k, v] = Object.entries(x.changes)[0] || [];
        what = `${stepTitles[k] || k}: ${v ? 'fatto' : 'tolto'} (${x.action === 'checkin_step' ? 'check-in' : 'check-out'})`;
      }
      return h('div', { class: 'hist-row' }, h('div', { text: what }), h('div', { class: 'muted tiny', text: `${x.who} · ${formatWhen(x.at)}` }));
    })) : h('p', { class: 'muted', text: 'Nessuna modifica registrata.' }));
  };
  const load = async () => {
    holder.replaceChildren(h('p', { class: 'muted', text: 'Caricamento…' }));
    try {
      const r = await store.request(`/api/bookings/${encodeURIComponent(b.id)}/history`);
      ui.history[b.id] = { rev: b.rev, list: r.history };
      show(r.history);
    } catch (e) {
      holder.replaceChildren(h('p', { class: 'err', text: e.message }));
    }
  };
  const details = h('details', { class: 'section', open: Boolean(cached) },
    h('summary', { class: 'group-title', text: 'Storico delle modifiche' }), holder);
  details.addEventListener('toggle', () => { if (details.open && (!ui.history[b.id] || ui.history[b.id].rev !== b.rev)) load(); });
  if (cached) {
    if (cached.rev === b.rev) show(cached.list); else queueMicrotask(load);
  }
  return details;
}

/* ---------------------------- Procedure guidate ---------------------------- */

export function renderFlow(ctx, id, flow) {
  const { store, ui } = ctx;
  const d = store.data;
  const b = d.bookings.find((x) => x.id === id);
  if (!b) return notFound(ctx);
  const house = d.houses.find((x) => x.id === b.house_id);
  const isIn = flow === 'checkin';
  const steps = isIn ? checkinSteps(b, { extras: ctx.clock(b).extras }) : checkoutSteps(b);
  const col = isIn ? 'checkin_steps' : 'checkout_steps';
  const done = parseSteps(b[col]);
  const editableStages = isIn ? ['confermata', 'in_casa'] : ['in_casa', 'partita'];
  const canEdit = editableStages.includes(b.stage);
  const finished = isIn ? b.stage !== 'confermata' : ['partita', 'chiusa'].includes(b.stage);
  const effectiveDone = isIn ? done : { ...done, cauzione: done.cauzione || false };
  const missing = missingRequired(steps, effectiveDone);
  const count = steps.filter((s) => effectiveDone[s.key]).length;
  // Scadenza delle 24 ore: ben visibile in cima alla procedura finché il check-in non è completo.
  const deadline = isIn ? bookingAlerts(b, ui.today, [], ctx.clock(b)).find((a) => a.key === 'checkin') : null;

  const toggle = (s) => {
    // Contratto: si apre per leggerlo e firmarlo sull'iPad (o per segnarlo firmato su carta).
    if (isIn && s.key === 'contratto') { openContract(ctx, store.data.bookings.find((x) => x.id === b.id) || b); return; }
    // Contatore della luce: si apre la finestra della lettura (il passaggio si spunta salvando).
    if (s.key === 'contatori') { if (canEdit) openMeter(ctx, store.data.bookings.find((x) => x.id === b.id) || b, isIn ? 'start' : 'end'); return; }
    // Schedine: con il collegamento impostato si aprono ospiti e invio (il passaggio si spunta da solo).
    if (isIn && s.key === 'alloggiati' && alloggiatiReady(house) && !done.alloggiati) { openGuests(ctx, store.data.bookings.find((x) => x.id === b.id) || b); return; }
    if (!canEdit) return;
    if (!isIn && s.key === 'cauzione') return;
    const target = !done[s.key];
    ctx.act('booking.step', { id: b.id, flow, step: s.key, done: target }, {
      optimistic: (st) => patchSteps(st, b.id, col, s.key, target ? 1 : 0), quiet: true,
    }).catch(() => {});
  };

  // Cauzione al check-out: scelta esplicita tra restituita e trattenuta.
  const sec = ui.drafts[`sec-${b.id}`] || (ui.drafts[`sec-${b.id}`] = { status: null, amount: '', note: '' });
  const secNeeded = !isIn && b.security_cents > 0 && b.stage === 'in_casa';
  const isSecValid = () => !secNeeded || sec.status === 'restituita'
    || (sec.status === 'trattenuta' && parseEuro(sec.amount) > 0 && parseEuro(sec.amount) <= b.security_cents && Boolean(sec.note.trim()));
  const secValid = isSecValid();
  // Mentre si scrive importo e motivo non si ridisegna niente: si aggiornano solo pulsante e spiegazione.
  let finishBtn = null;
  let finishHint = null;
  let secNum = null;
  const updateFinish = () => {
    const ok = isSecValid();
    const readyNow = missing.filter((s) => s.key !== 'cauzione').length === 0 && ok;
    if (finishBtn) finishBtn.disabled = !readyNow;
    if (finishHint) {
      finishHint.hidden = readyNow;
      if (!readyNow && missing.every((s) => s.key === 'cauzione')) finishHint.textContent = 'Indica cosa fare della cauzione.';
    }
    if (secNum) {
      secNum.closest('.flow-step').classList.toggle('done', ok && Boolean(sec.status));
      secNum.replaceChildren(ok && sec.status ? icon('check', { size: 16 }) : String(secNum.dataset.n));
    }
  };

  const rows = steps.map((s, i) => {
    const isDone = !isIn && s.key === 'cauzione' ? (finished ? true : Boolean(secNeeded && secValid && sec.status)) : Boolean(effectiveDone[s.key]);
    const content = [
      h('span', { class: 'flow-num' }, isDone ? icon('check', { size: 16 }) : String(i + 1)),
      h('span', { class: 'row-main' },
        h('span', { class: 'flow-title' }, s.title, s.required ? null : h('span', { class: 'opt', text: 'facoltativo' })),
        h('span', { class: 'flow-help', text: s.help }),
        // Dentro un pulsante si usano solo elementi "in linea": niente elenchi veri.
        s.reminders ? remindList(arrivalReminderItems(b, house, ctx.clock(b).extras)) : null),
    ];
    if (!isIn && s.key === 'cauzione') {
      secNum = content[0];
      secNum.dataset.n = String(i + 1);
      return h('div', { class: ['flow-step', isDone && 'done'] }, content[0],
        h('div', { class: 'row-main stack' }, content[1], secNeeded ? securityChoice(ctx, b, sec, updateFinish) : h('span', { class: 'muted small', text: b.security_cents ? `${SECURITY_STATUS[b.security_status]}${b.security_status === 'trattenuta' ? `: ${fmtEuro(b.security_withheld_cents)} (${b.security_note})` : ''}` : 'Nessuna cauzione per questa prenotazione.' })));
    }
    if (s.key === 'contatori') {
      const reading = isIn ? b.meter_start : b.meter_end;
      content[1].append(h('span', { class: 'flow-link', text: Number.isInteger(reading) ? `Lettura: ${fmtKwh(reading)} kWh · tocca per correggerla o inviarla` : 'Tocca per scrivere la lettura' }));
      if (!isIn && meterSummary(b, house)) content[1].append(h('span', { class: 'flow-help', text: meterSummary(b, house) }));
      return h('button', { class: ['flow-step', isDone && 'done'], type: 'button', disabled: !canEdit, onClick: () => toggle(s) }, content);
    }
    if (isIn && s.key === 'alloggiati' && alloggiatiReady(house)) {
      const sentDay = b.alloggiati_at ? todayRome(new Date(b.alloggiati_at)) : null;
      content[1].append(h('span', { class: 'flow-link', text: sentDay ? `Inviate dal gestionale il ${fmtShort(sentDay)}`
        : `Ospiti inseriti: ${b.guests_done || 0} completi su ${b.guests} · tocca per i dati e l’invio` }));
      return h('button', { class: ['flow-step', isDone && 'done'], type: 'button', disabled: !canEdit && !sentDay,
        onClick: () => (sentDay ? openGuests(ctx, b) : toggle(s)) }, content);
    }
    if (isIn && s.key === 'contratto') {
      // Il contratto firmato si può sempre riaprire (per inviarlo), anche a check-in concluso.
      const signed = contractOf(d, b.id);
      content[1].append(h('span', { class: 'flow-link', text: signed ? 'Firmato sull’iPad · tocca per inviare il PDF' : isDone ? 'Firmato su carta' : 'Tocca per aprire il contratto da firmare' }));
      return h('button', { class: ['flow-step', isDone && 'done'], type: 'button', disabled: !canEdit && !signed,
        onClick: () => toggle(s) }, content);
    }
    return h('button', { class: ['flow-step', isDone && 'done'], type: 'button', disabled: !canEdit,
      attrs: { 'aria-pressed': String(isDone) }, onClick: () => toggle(s) }, content);
  });

  const missingNow = missing.filter((s) => !(s.key === 'cauzione'));
  const ready = missingNow.length === 0 && secValid;
  const finishLabel = isIn ? 'Concludi check-in' : 'Concludi check-out';

  async function finish() {
    if (!isSecValid()) return;
    const cur = store.data.bookings.find((x) => x.id === b.id);
    try {
      if (isIn) {
        await ctx.act('booking.checkin', { id: b.id, version: cur.version }, {
          message: `Check-in concluso: ${house.name} ora risulta in casa`,
          undo: (r) => ctx.act('booking.step_back', { id: b.id, version: r.record.version }, { message: 'Check-in annullato' }),
        });
      } else {
        const security = secNeeded ? { status: sec.status, withheld_cents: sec.status === 'trattenuta' ? parseEuro(sec.amount) : 0, note: sec.note } : undefined;
        await ctx.act('booking.checkout', { id: b.id, version: cur.version, security }, {
          message: 'Check-out concluso',
          undo: (r) => ctx.act('booking.step_back', { id: b.id, version: r.record.version }, { message: 'Check-out annullato' }),
        });
        delete ui.drafts[`sec-${b.id}`];
      }
      ctx.go('oggi');
    } catch { /* il messaggio d'errore è già mostrato */ }
  }

  let footer;
  if (finished) {
    const left = isIn && b.stage === 'in_casa' ? missing : [];
    footer = left.length
      ? h('div', { class: 'banner bad', text: `Check-in incompleto. Spunta qui sopra: ${left.map(stepLabel).join(', ')}.` })
      : h('div', { class: 'banner', text: isIn ? 'Check-in concluso.' : 'Check-out concluso.' });
  } else if (!canEdit) {
    footer = h('div', { class: 'banner warn', text: isIn ? 'Il check-in non è possibile in questa fase.' : 'Il check-out si fa dopo il check-in.' });
  } else {
    finishBtn = h('button', { class: 'btn house', type: 'button', disabled: !ready, text: finishLabel, onClick: finish });
    finishHint = h('span', { class: 'muted small', hidden: ready, text: missingNow.length ? `Mancano: ${missingNow.map(stepLabel).join(', ')}.` : 'Indica cosa fare della cauzione.' });
    footer = h('div', { class: 'btn-row' }, finishBtn, finishHint);
  }

  return h('div', { vars: houseVars(house) },
    h('div', { class: 'page-head' },
      h('a', { class: 'btn ghost', href: `#/p/${b.id}` }, icon('back'), 'Scheda prenotazione'),
      ctx.syncChip()),
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { text: `${isIn ? 'Check-in' : 'Check-out'} · ${house.name}` }),
        h('div', { class: 'sub', text: `${b.guest_name} · ${guestsLabel(b)} · ${isIn ? `arrivo ${fmtShort(b.check_in)}${b.arrival_time ? ` alle ${b.arrival_time}` : ''}` : `partenza ${fmtShort(b.check_out)} entro le ${house.checkout_time}`}` })),
      h('span', { class: 'progress', text: `${count} di ${steps.length} fatti` })),
    deadline ? h('div', { class: ['banner', deadline.level === 'urgente' ? 'bad' : 'warn'], text: deadline.text, attrs: { role: 'status' } }) : null,
    h('div', { class: 'card' }, rows),
    !isIn ? h('div', { class: 'section card card-pad acc-checkout' },
      h('div', { class: 'row-main' }, h('strong', { text: 'Costi del soggiorno' }),
        h('span', { class: 'muted small', text: costsNote(d, b) })),
      h('button', { class: 'btn small', type: 'button', onClick: () => addStayCosts(ctx, b) }, icon('plus', { size: 16 }), 'Aggiungi costi del soggiorno')) : null,
    h('div', { class: 'section' }, footer));
}

/** Riassunto dei costi già segnati per il soggiorno (pulizie, lavanderia, danni). */
function costsNote(d, b) {
  const list = d.expenses.filter((x) => x.booking_id === b.id && !x.deleted);
  if (!list.length) return 'Pulizie, lavanderia o danni: segnali qui, anche da pagare più avanti.';
  const tot = list.reduce((s, x) => s + x.amount_cents, 0);
  const unpaid = list.filter((x) => !x.paid).reduce((s, x) => s + x.amount_cents, 0);
  return `Già segnati ${fmtEuro(tot)}${unpaid ? ` (da pagare ${fmtEuro(unpaid)})` : ''}. Puoi aggiungerne altri.`;
}

function securityChoice(ctx, b, sec, onChange) {
  const k = (s) => `sec-${s}-${b.id}`;
  const amountProblem = () => (sec.amount && (parseEuro(sec.amount) === null || parseEuro(sec.amount) <= 0 || parseEuro(sec.amount) > b.security_cents)
    ? `Scrivi un importo fino a ${fmtEuro(b.security_cents)}` : '');
  const amount = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0', value: sec.amount, dataset: { key: k('amount') },
    onInput: (e) => { sec.amount = e.target.value; setFieldError(amount, amountProblem()); onChange(); } });
  const note = h('input', { class: 'input', type: 'text', maxlength: '300', placeholder: 'Es. bicchieri rotti', value: sec.note, dataset: { key: k('note') },
    onInput: (e) => { sec.note = e.target.value; onChange(); } });
  const choose = (status) => { sec.status = status; ctx.render(); };
  return h('div', { class: 'stack' },
    h('div', { class: 'seg', attrs: { role: 'group', 'aria-label': 'Cauzione' } },
      h('button', { type: 'button', attrs: { 'aria-pressed': String(sec.status === 'restituita') }, onClick: () => choose('restituita') }, 'Restituita tutta'),
      h('button', { type: 'button', attrs: { 'aria-pressed': String(sec.status === 'trattenuta') }, onClick: () => choose('trattenuta') }, 'Ne trattengo una parte')),
    sec.status === 'trattenuta' ? h('div', { class: 'form-grid' },
      field('Quanto trattieni (€)', amount, { error: amountProblem() || null }),
      field('Motivo', note)) : null);
}
