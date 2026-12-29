// Preventivo: date, persone ed extra → prezzo consigliato dallo storico → messaggio WhatsApp.
// La casa è quella scelta in alto (resta la stessa passando da una sezione all'altra).
// Il preventivo NON si salva: i dati scritti restano solo finché l'app è aperta (niente bozze con nomi e telefoni).

import { h, icon } from '../dom.js';
import { houseVars, segmented, field, switchRow, setFieldError, chan } from '../ui.js';
import { addDays, daysBetween, isIsoDate, formatItDate } from '../../shared/dates.js';
import { fmtEuro, parseEuro, centsToInput } from '../../shared/money.js';
import { touristTax, taxSettings, explainTax } from '../../shared/tax.js';
import { parseContractInfo } from '../../shared/contract.js';
import { EXTRA_UNITS, MARKET_WEIGHT, depositFor, extraAmount, historyPrice, marketDirectNight, quoteChecks, quoteMessage, quoteSettings, suggestPrice } from '../../shared/quote.js';
import { waNumber } from './contact.js';
import { dateRangeField } from '../pickers.js';
import { occupiedNights } from '../../shared/booking.js';
import { accountingSettings } from '../../shared/accounting.js';
import { channelPrices, directPriceFromList, listWeeks, pricingSettings, seasonWeeks } from '../../shared/pricing.js';
import { quoteMarket } from '../../shared/market.js';
import { renderPricing } from './pricing.js';

// Bozza del preventivo in memoria (si perde chiudendo l'app: è voluto).
let draft = null;
const fresh = () => ({
  checkIn: '', checkOut: '', guests: 2, name: '', phone: '', lang: 'it',
  linens: null, towels: null, extras: {}, security: null,
  price: '', priceTouched: false, deposit: '', depositTouched: false,
  message: '', messageTouched: false,
});

/** Regole della casa che servono al messaggio (luce compresa, acconto): per i collaboratori senza dati personali. */
function houseRules(house) {
  if (house.contract_info) return parseContractInfo(house);
  try { return JSON.parse(house.contract_public || '{}') || {}; } catch { return {}; }
}

/** Schede in alto: Preventivo | Listino (il listino sta "nei preventivi", come chiesto da Mattia). */
function quoteTabs(ctx, current) {
  const t = h('div', { class: 'pl-tabs' }, segmented([{ value: 'preventivo', label: 'Preventivo' }, { value: 'listino', label: 'Listino prezzi' }], current,
    (v) => ctx.go(v === 'listino' ? 'preventivo/listino' : 'preventivo'), 'Sezione'));
  return t;
}

export function renderQuote(ctx) {
  const { store, ui } = ctx;
  if (ui.route.params.tab === 'listino') return renderPricing(ctx, { tabs: quoteTabs(ctx, 'listino') });
  const d = store.data;
  const house = d.houses.find((x) => x.id === ui.houseId) || d.houses[0];
  if (!draft) draft = fresh();
  const q = draft;
  const settings = quoteSettings(house);
  const rules = houseRules(house);
  const taxSet = taxSettings(house);
  const pct = rules.advance_pct || 30;
  const linens = () => (q.linens === null ? Boolean(house.default_linens ?? 1) : q.linens);
  const towels = () => (q.towels === null ? Boolean(house.default_towels ?? 0) : q.towels);
  const security = () => (q.security === null ? settings.security_cents : q.security);

  /* ------------------------------ Campi ------------------------------ */
  const inputs = {};
  const onChange = () => refresh();
  let built = false; // finché la pagina non è pronta, il calendario non fa ricalcolare niente
  // Date: lo stesso calendario delle prenotazioni (stile Airbnb, notti occupate barrate, date scrivibili a mano).
  const range = dateRangeField({
    checkIn: q.checkIn, checkOut: q.checkOut, today: ui.today,
    occupied: occupiedNights(d.bookings, house.id),
    onChange: (ci, co) => { q.checkIn = ci || ''; q.checkOut = co || ''; if (built) onChange(); },
  });
  const guestsIn = h('input', { class: 'input', dataset: { key: 'q-guests' }, type: 'number', inputmode: 'numeric', min: '1', max: String(house.max_guests), value: String(q.guests),
    onInput: (e) => { q.guests = Math.max(0, Math.floor(Number(e.target.value) || 0)); onChange(); } });
  const nameIn = h('input', { class: 'input', dataset: { key: 'q-name' }, autocomplete: 'off', value: q.name, placeholder: 'Facoltativo', onInput: (e) => { q.name = e.target.value; onChange(); } });
  const phoneIn = h('input', { class: 'input', dataset: { key: 'q-phone' }, type: 'tel', autocomplete: 'off', value: q.phone, placeholder: 'Facoltativo', onInput: (e) => { q.phone = e.target.value; setFieldError(phoneIn, ''); } });
  Object.assign(inputs, { guestsIn });

  const langSeg = h('div');
  const drawLang = () => langSeg.replaceChildren(segmented([{ value: 'it', label: 'Italiano' }, { value: 'en', label: 'English' }], q.lang,
    (v) => { q.lang = v; drawLang(); onChange(); }, 'Lingua del messaggio'));
  drawLang();

  const extrasBox = h('div', { class: 'stack' },
    switchRow('Lenzuola', { checked: linens(), onChange: (c) => { q.linens = c; onChange(); } }),
    switchRow('Asciugamani', { checked: towels(), onChange: (c) => { q.towels = c; onChange(); } }),
    settings.extras.map((x) => switchRow(`${x.label} · ${fmtEuro(x.price_cents)} ${EXTRA_UNITS[x.unit].short}`, {
      checked: Boolean(q.extras[x.id]), onChange: (c) => { q.extras[x.id] = c; onChange(); } })));

  const stayCard = h('section', { class: 'card card-pad stack' },
    h('h2', { text: 'Soggiorno' }),
    range.el,
    h('div', { class: 'form-grid' },
      field('Persone', guestsIn, { hint: `Massimo ${house.max_guests}` }),
      field('Nome dell’ospite', nameIn),
      field('Telefono (per aprire la chat)', phoneIn, { full: true, hint: 'Facoltativo: senza numero scegli tu la chat in WhatsApp' })),
    h('div', { class: 'field' }, h('div', { class: 'label', text: 'Lingua del messaggio' }), langSeg),
    h('h3', { text: 'Compreso ed extra' }),
    extrasBox);

  /* ------------------------------ Risultati ------------------------------ */
  const checksBox = h('div', { class: 'stack' });
  const suggestBox = h('div', { class: 'stack' });
  const priceIn = h('input', { class: 'input', dataset: { key: 'q-price' }, inputmode: 'decimal', value: q.price, onInput: (e) => { q.price = e.target.value; q.priceTouched = true; setFieldError(priceIn, ''); onChange(); } });
  const depositIn = h('input', { class: 'input', dataset: { key: 'q-deposit' }, inputmode: 'decimal', value: q.deposit, onInput: (e) => { q.deposit = e.target.value; q.depositTouched = true; setFieldError(depositIn, ''); onChange(); } });
  const securityIn = h('input', { class: 'input', dataset: { key: 'q-security' }, inputmode: 'decimal', value: centsToInput(security()), onInput: (e) => {
    const c = parseEuro(e.target.value);
    q.security = c === null ? security() : c;
    setFieldError(securityIn, c === null ? 'Importo non valido' : '');
    onChange();
  } });
  const taxLine = h('p', { class: 'muted small' });
  const marketBox = h('div', { class: 'stack acc-tight' });
  const useSuggested = h('button', { class: 'btn ghost small', type: 'button', text: 'Usa il prezzo consigliato', hidden: true, onClick: () => { q.priceTouched = false; q.depositTouched = false; refresh(); } });

  const priceCard = h('section', { class: 'card card-pad stack' },
    h('h2', { text: 'Prezzo consigliato' }),
    suggestBox,
    marketBox,
    h('div', { class: 'form-grid' },
      field('Prezzo del soggiorno (€)', priceIn),
      field(`Acconto (€) · circa ${pct}%`, depositIn, { hint: 'Arrotondato a 50 €; puoi cambiarlo' }),
      field('Cauzione (€)', securityIn)),
    useSuggested,
    taxLine);

  const msgArea = h('textarea', { class: 'input quote-msg', dataset: { key: 'q-msg' }, rows: '18', onInput: (e) => { q.message = e.target.value; q.messageTouched = true; regenBtn.hidden = false; } });
  const regenBtn = h('button', { class: 'btn ghost small', type: 'button', text: 'Rifai il messaggio dai dati', hidden: !q.messageTouched,
    onClick: () => { q.messageTouched = false; regenBtn.hidden = true; refresh(); } });
  const sendBtn = h('button', { class: 'btn house', type: 'button', onClick: send }, icon('chat', { size: 16 }), 'Invia su WhatsApp');
  const copyBtn = h('button', { class: 'btn', type: 'button', onClick: copy }, 'Copia il testo');
  const msgBanner = h('div', { class: 'banner warn', hidden: true });
  const msgCard = h('section', { class: 'card card-pad stack' },
    h('div', { class: 'sig-head' }, h('h2', { text: 'Messaggio' }), regenBtn),
    h('p', { class: 'muted small', text: 'Si aggiorna da solo con i dati qui sopra. Puoi anche correggerlo a mano prima di inviarlo.' }),
    msgBanner, msgArea,
    h('div', { class: 'btn-row' }, copyBtn, sendBtn));

  function amounts() {
    const ok = isIsoDate(q.checkIn) && isIsoDate(q.checkOut) && q.checkOut > q.checkIn;
    const n = ok ? daysBetween(q.checkIn, q.checkOut) : 0;
    return { ok, n };
  }

  function refresh() {
    const { ok, n } = amounts();
    // Avvisi sulle date
    const checks = ok ? quoteChecks(d.bookings, house, settings, { checkIn: q.checkIn, checkOut: q.checkOut, guests: q.guests, today: ui.today }) : [];
    checksBox.replaceChildren(...(ok ? checks.map((c) => h('div', { class: ['quote-check', c.level] },
      icon(c.level === 'ok' ? 'check' : 'alert', { size: 16 }), h('span', { text: c.text })))
      : [h('p', { class: 'muted', text: 'Scegli le date di arrivo e partenza.' })]));

    // Mercato: case simili su Airbnb nelle settimane del soggiorno (se il confronto è impostato).
    const acc = accountingSettings(house);
    let qm = null;
    let marketNight = null;
    const ps = pricingSettings(house);
    const share = ps.portal_guest_share;
    if (ok) {
      const yearWeeks = seasonWeeks(Number(q.checkIn.slice(0, 4)), ps).filter((ws) => ws < q.checkOut && addDays(ws, 7) > q.checkIn);
      qm = quoteMarket(d.marketPrices || [], d.marketComps || [], house.id, yearWeeks, { checkIn: q.checkIn, checkOut: q.checkOut });
      marketNight = qm && qm.perNight ? marketDirectNight(qm.perNight, acc, q.checkIn, share) : null;
    }

    // Prezzo consigliato: storico della stessa settimana (± pochi giorni) + mercato delle case simili su Airbnb.
    let sug = null;
    let fromList = null;
    if (ok) {
      const hist = historyPrice(d.bookings, house.id, q.checkIn, q.checkOut, { windowDays: settings.window_days, today: ui.today, acc, share });
      sug = suggestPrice(hist, { checkIn: q.checkIn, checkOut: q.checkOut, today: ui.today, settings, marketNight });
      // Prima il listino (il prezzo deciso per quelle settimane), poi la valutazione come confronto.
      // (Le notti che non sono nel listino di quell'anno, es. a cavallo di capodanno, lasciano il consiglio alla valutazione.)
      fromList = directPriceFromList(listWeeks(d.prices, house.id, Number(q.checkIn.slice(0, 4))), { checkIn: q.checkIn, checkOut: q.checkOut });
      const round1 = (c) => Math.round(c / 100) * 100;
      const histLine = hist.perNight
        ? `Storico, stessa settimana degli anni scorsi${hist.windowDays ? ` (± ${hist.windowDays} ${hist.windowDays === 1 ? 'giorno' : 'giorni'})` : ''}: ${fmtEuro(round1(hist.perNight))} a notte (${hist.count} ${hist.count === 1 ? 'soggiorno' : 'soggiorni'})`
        : 'Storico: nessun soggiorno nella stessa settimana degli anni scorsi';
      const mktLine = marketNight
        ? `Case simili su Airbnb: ${fmtEuro(round1(qm.perNight))} a notte per l’ospite → ${fmtEuro(round1(marketNight))} a notte in diretta`
        : qm ? 'Case simili su Airbnb: quasi tutte già occupate in quelle settimane, nessun prezzo da confrontare' : 'Case simili su Airbnb: nessun dato per queste settimane';
      const mixLine = sug && sug.source === 'mix' ? `Peso: ${Math.round(MARKET_WEIGHT * 100)}% mercato, ${Math.round((1 - MARKET_WEIGHT) * 100)}% storico → ${fmtEuro(round1(sug.baseNight))} a notte` : null;
      const staysBox = hist.count ? h('details', { class: 'quote-hist' }, h('summary', { text: 'Vedi i soggiorni usati' }),
        h('ul', null, hist.stays.map((st) => h('li', null,
          h('span', { text: `${formatItDate(st.check_in)} → ${formatItDate(st.check_out)} · ${st.guests} pers. · ` }), chan(st.channel),
          h('span', { text: st.channel === 'diretto' ? ` · ${fmtEuro(st.perNight)} a notte` : ` · ${fmtEuro(st.paidNight)} a notte (in diretta: ${fmtEuro(round1(st.perNight))})` })))),
        h('p', { class: 'muted small', text: `Le dirette contano per intero. Airbnb e Booking: riportati alla diretta con la stessa regola del listino (commissione di allora).` })) : null;
      const listBox = fromList ? h('div', { class: 'stack acc-tight' },
        h('div', { class: 'quote-suggest' },
          h('div', { class: 'quote-big', text: fmtEuro(fromList.total) }),
          h('div', { class: 'muted', text: `dal listino · circa ${fmtEuro(round1(fromList.total / n))} a notte` })),
        h('a', { class: 'small pl-link', href: '#/preventivo/listino', text: 'Apri il listino' })) : null;
      if (fromList) {
        suggestBox.replaceChildren(...[listBox,
          sug ? h('p', { class: 'muted small', text: `Per confronto, dalla valutazione: ${fmtEuro(sug.total)}.` }) : null,
          h('ul', { class: 'quote-why' }, h('li', { text: histLine }), h('li', { text: mktLine }), mixLine ? h('li', { text: mixLine }) : null),
          staysBox].filter(Boolean));
      } else if (!sug) {
        suggestBox.replaceChildren(h('p', { class: 'muted', text: hist.count ? 'Lo storico non basta per un consiglio.'
          : qm ? 'Nessun soggiorno nella stessa settimana degli anni passati, e le case simili su Airbnb risultano tutte non disponibili (senza prezzo) in queste settimane: scrivi tu il prezzo.'
            : 'Nessun soggiorno nella stessa settimana degli anni passati e nessun dato delle case simili su Airbnb per queste settimane: scrivi tu il prezzo. Lo storico si riempie caricando le prenotazioni degli anni scorsi.' }));
      } else {
        suggestBox.replaceChildren(...[
          h('div', { class: 'quote-suggest' },
            h('div', { class: 'quote-big', text: fmtEuro(sug.total) }),
            h('div', { class: 'muted', text: `${fmtEuro(sug.perNight)} a notte · ${n} ${n === 1 ? 'notte' : 'notti'}` })),
          h('ul', { class: 'quote-why' },
            h('li', { text: histLine }),
            h('li', { text: mktLine }),
            mixLine ? h('li', { text: mixLine }) : null,
            sug.adjustments.map((a) => h('li', { text: `${a.label}: ${a.pct > 0 ? '+' : '−'}${Math.abs(a.pct)}%` }))),
          staysBox].filter(Boolean));
      }
    } else suggestBox.replaceChildren(h('p', { class: 'muted', text: 'Il consiglio compare quando scegli le date.' }));

    // Prezzo, acconto (se non cambiati a mano seguono il consiglio)
    const proposed = fromList ? fromList.total : sug ? sug.total : null;
    if (!q.priceTouched) { q.price = proposed ? centsToInput(proposed) : q.price; priceIn.value = q.price; }
    const priceC = parseEuro(q.price);
    if (!q.depositTouched) { q.deposit = priceC ? centsToInput(depositFor(priceC, pct)) : ''; depositIn.value = q.deposit; }
    useSuggested.hidden = !(proposed && (q.priceTouched || q.depositTouched));
    useSuggested.textContent = fromList ? 'Usa il prezzo del listino' : 'Usa il prezzo consigliato';

    const tax = ok ? touristTax(q.checkIn, q.checkOut, q.guests, taxSet) : null;
    taxLine.textContent = tax ? `Tassa di soggiorno (a parte): ${explainTax(tax, q.guests)}` : '';

    // Quanto pagherebbe lo stesso ospite su Airbnb (testo voluto da Mattia, 29/12: solo questo).
    marketBox.replaceChildren();
    if (ok && priceC) {
      const air = channelPrices((priceC / n) * 7, { acc, date: q.checkIn, discounts: ps.discounts, share }).airbnb;
      if (air) marketBox.append(h('p', { class: 'small', text: `In diretta ti restano ${fmtEuro(priceC)}. Su Airbnb l’ospite pagherebbe ${fmtEuro(air.guestNight * n)}.` }));
    }
    // Mercato: quanto sono occupate le case simili e come sta il tuo prezzo rispetto a loro.
    if (ok && qm) {
      const mine = priceC && n ? Math.round(priceC / n) : null;
      const diff = mine && marketNight ? Math.round(((mine - marketNight) / marketNight) * 100) : null;
      const takenPct = qm.checked ? Math.round((qm.taken / qm.checked) * 100) : 0;
      const tip = takenPct >= 70 ? 'Date molto richieste: puoi tenere il prezzo pieno, senza sconti.'
        : takenPct <= 30 ? 'Molte case simili ancora libere: se l’ospite tratta, hai margine per un piccolo sconto.' : null;
      marketBox.append(h('div', { class: 'quote-market' },
        h('strong', { text: 'Mercato su Airbnb' }),
        h('p', { class: 'small', text: [
          qm.perNight ? `Case simili libere in quelle settimane: circa ${fmtEuro(Math.round(qm.perNight / 100) * 100)} a notte per l’ospite (pulizie comprese).` : 'Quasi tutte le case simili sono già occupate in quelle settimane.',
          `Già prenotate: ${qm.taken} su ${qm.checked}.`,
          diff !== null ? `Il tuo prezzo diretto: ${fmtEuro(Math.round(mine / 100) * 100)} a notte (${diff === 0 ? 'uguale' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)}%`} rispetto al loro prezzo riportato in diretta).` : null,
        ].filter(Boolean).join(' ') }),
        tip ? h('p', { class: 'small ok-text', text: tip }) : null));
    }

    // Messaggio
    if (!q.messageTouched) {
      const depositC = parseEuro(q.deposit);
      q.message = ok && priceC ? quoteMessage({
        lang: q.lang, name: q.name, checkIn: q.checkIn, checkOut: q.checkOut, guests: q.guests,
        price: priceC, deposit: depositC || 0, security: security(), linens: linens(), towels: towels(),
        extras: settings.extras.filter((x) => q.extras[x.id]).map((x) => ({ ...x, amount: extraAmount(x, { guests: q.guests, nights: n }) })),
        validUntil: addDays(ui.today, settings.validity_days), siteUrl: settings.site_url, note: settings.note, note_en: settings.note_en,
      }, house, rules, taxSet) : '';
      msgArea.value = q.message;
      msgArea.placeholder = ok ? 'Scrivi il prezzo per preparare il messaggio.' : 'Scegli date e prezzo per preparare il messaggio.';
    }
  }

  function problems() {
    const { ok } = amounts();
    if (!ok) return range.problem || 'Scegli le date.';
    if (!(q.guests >= 1)) { setFieldError(guestsIn, 'Indica quante persone'); return 'Indica quante persone.'; }
    const p = parseEuro(q.price);
    if (!p) { setFieldError(priceIn, 'Scrivi il prezzo'); return 'Scrivi il prezzo del soggiorno.'; }
    const dep = parseEuro(q.deposit);
    if (dep === null || dep > p) { setFieldError(depositIn, 'Acconto non valido'); return 'Controlla l’acconto.'; }
    if (!q.message.trim()) return 'Il messaggio è vuoto.';
    return '';
  }

  function showBanner(text) { msgBanner.textContent = text; msgBanner.hidden = !text; }

  function send() {
    const err = problems();
    showBanner(err);
    if (err) return;
    let num = '';
    if (q.phone.trim()) {
      num = waNumber(q.phone);
      if (!num) { setFieldError(phoneIn, 'Numero non valido'); showBanner('Controlla il numero di telefono (o lascialo vuoto).'); return; }
    }
    const url = `https://wa.me/${num}?text=${encodeURIComponent(q.message)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async function copy() {
    const err = problems();
    showBanner(err);
    if (err) return;
    try {
      await navigator.clipboard.writeText(q.message);
      ctx.toast('Testo copiato');
    } catch {
      msgArea.focus();
      msgArea.select();
      showBanner('Non riesco a copiare da solo: il testo è selezionato, usa Copia del menu.');
    }
  }

  const head = h('div', { class: 'page-head' },
    h('div', null, h('h1', { text: 'Preventivo' }), h('div', { class: 'sub', text: 'Prezzo consigliato e messaggio per WhatsApp. Non blocca le date e non si salva.' })),
    h('div', { class: 'btn-row' },
      ctx.syncChip(),
      h('button', { class: 'btn', type: 'button', onClick: () => { draft = fresh(); ctx.render(); } }, icon('refresh', { size: 16 }), 'Nuovo preventivo')));

  const switches = h('div', { class: 'btn-row' },
    segmented(d.houses.map((x) => ({ value: x.id, label: x.name, swatch: true, vars: houseVars(x) })), house.id, (id) => {
      // Cambiando casa: lenzuola, cauzione ed extra tornano quelli della nuova casa; il prezzo si ricalcola.
      Object.assign(q, { linens: null, towels: null, security: null, extras: {}, priceTouched: false, depositTouched: false, messageTouched: false });
      ctx.setHouse(id);
    }, 'Casa'));
  switches.style.marginBottom = '20px';

  const page = h('div', { vars: houseVars(house) }, head, quoteTabs(ctx, 'preventivo'), switches,
    h('div', { class: 'quote-grid' },
      h('div', { class: 'stack' }, stayCard),
      h('div', { class: 'stack' },
        h('section', { class: 'card card-pad stack' }, h('h2', { text: 'Date' }), checksBox),
        priceCard)),
    h('div', { class: 'quote-msg-wrap' }, msgCard));
  if (q.messageTouched) msgArea.value = q.message;
  built = true;
  refresh();
  return page;
}
