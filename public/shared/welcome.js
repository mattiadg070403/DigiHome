// Messaggio per l'ospite prima dell'arrivo (WhatsApp), italiano e inglese, firmato da Mattia.
// Testo deciso da Mattia il 20/12/2026: le parti tra [quadre] compaiono solo quando servono.

import { balanceDue } from './booking.js';
import { fmtEuro } from './money.js';

/** Dati fissi delle case per il messaggio (indirizzo per Google Maps e guida digitale online dal 25/11/2026). */
export const HOUSE_INFO = {
  'faro-blu': { address: 'Via Antonio Rosmini n. 5, Gallipoli', maps: 'Via Antonio Rosmini 5 Gallipoli', guide: 'https://guidaospiti.faroblugallipoli.it', site: 'https://faroblugallipoli.it' },
  'isola-bella': { address: 'Via Antonio Rosmini n. 5, Gallipoli', maps: 'Via Antonio Rosmini 5 Gallipoli', guide: 'https://guidaospiti.isolabellagallipoli.it', site: 'https://isolabellagallipoli.it' },
};

export const mapsLink = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q).replace(/%20/g, '+')}`;

/** Euro all'inglese: €1,050 · €32.50 */
function eurEn(cents) {
  const c = Math.round(cents);
  const euros = Math.floor(c / 100);
  const rest = c % 100;
  return `€${String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

function dayLong(iso, lang) {
  const d = new Date(`${iso}T12:00:00Z`);
  if (lang === 'en') return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}

function firstName(b) {
  return String(b.guest_name || '').replace(/\s*\(prova\)$/, '').trim().split(/\s+/)[0] || '';
}

function extraName(x, lang) {
  if (x.kind === 'tassa_soggiorno') return lang === 'en' ? 'tourist tax' : 'tassa di soggiorno';
  if (x.kind === 'luce') return lang === 'en' ? 'electricity' : 'luce';
  const l = String(x.label || '').trim();
  return l ? (lang === 'en' ? l : l.charAt(0).toLowerCase() + l.slice(1)) : 'extra';
}

/** Cosa si paga all'arrivo: saldo (dirette), extra non ancora incassati (tassa compresa), cauzione da incassare. */
export function arrivalMoney(b, extras = [], lang = 'it') {
  const fmt = lang === 'en' ? eurEn : fmtEuro;
  const parts = [];
  let sum = 0;
  const due = balanceDue(b);
  if (due > 0) {
    parts.push(lang === 'en' ? `${b.deposit_paid ? 'balance' : 'total'} ${fmt(due)}` : `${b.deposit_paid ? 'saldo' : 'totale'} ${fmt(due)}`);
    sum += due;
  }
  for (const x of extras) {
    if (x.paid || !(x.amount_cents > 0)) continue;
    parts.push(`${extraName(x, lang)} ${fmt(x.amount_cents)}`);
    sum += x.amount_cents;
  }
  if (b.security_cents > 0 && b.security_status === 'da_incassare') {
    parts.push(`${lang === 'en' ? 'security deposit' : 'cauzione'} ${fmt(b.security_cents)}`);
    sum += b.security_cents;
  }
  if (!parts.length) return null;
  const list = parts.join(' + ');
  return `${lang === 'en' ? 'On arrival' : 'All’arrivo'}: ${list}${parts.length > 1 ? ` = ${fmt(sum)}` : ''}.`;
}

/**
 * Testo del messaggio. formLink: link del modulo ospiti (null = niente paragrafo del modulo).
 * checkinTime: orario della casa ("14:00"). La domanda sull'orario d'arrivo sparisce se è già noto.
 */
export function arrivalMessage({ b, house, extras = [], formLink = null, lang = 'it', sign = 'Mattia' }) {
  const info = HOUSE_INFO[b.house_id] || {};
  const name = firstName(b);
  const time = house?.checkin_time || '14:00';
  const lines = [];
  const money = arrivalMoney(b, extras, lang);
  if (lang === 'en') {
    const [hh, mm] = time.split(':').map(Number);
    const t12 = `${((hh + 11) % 12) + 1}${mm ? `:${String(mm).padStart(2, '0')}` : ':00'} ${hh < 12 ? 'am' : 'pm'}`;
    lines.push(`Hi${name ? ` ${name}` : ''}, this is ${sign}. We look forward to welcoming you to Gallipoli on ${dayLong(b.check_in, 'en')}!`);
    if (info.address) lines.push('The address is ' + info.address + ':', mapsLink(info.maps));
    lines.push('');
    lines.push(b.arrival_time ? `Check-in is from ${t12} onwards.` : `Check-in is from ${t12} onwards: what time do you expect to arrive?`);
    if (formLink) lines.push('To speed up check-in, please fill in the details of all guests here before you arrive (the ID document of the person who booked is needed). You can also forward the link to the other guests, so everyone enters their own details from their phone:', formLink);
    if (money) lines.push(money);
    if (!b.towels) lines.push('Towels and beach towels are not included.');
    if (info.guide) lines.push('Here you will find the house guide, with useful information and our tips on the area:', info.guide);
    lines.push('', 'See you soon,', sign);
  } else {
    lines.push(`Ciao${name ? ` ${name}` : ''}, sono ${sign}. Vi aspettiamo a Gallipoli ${dayLong(b.check_in, 'it')}!`);
    if (info.address) lines.push(`L’indirizzo è ${info.address}:`, mapsLink(info.maps));
    lines.push('');
    lines.push(b.arrival_time ? `Il check-in è dalle ${time} in poi.` : `Il check-in è dalle ${time} in poi: a che ora pensate di arrivare?`);
    if (formLink) lines.push('Per velocizzare il check-in, inserisci qui prima dell’arrivo i dati di tutti gli ospiti (serve il documento di chi ha prenotato). Puoi girare il link anche agli altri, così ognuno inserisce i suoi dati dal proprio telefono:', formLink);
    if (money) lines.push(money);
    if (!b.towels) lines.push('Asciugamani e teli mare non sono inclusi.');
    if (info.guide) lines.push('Qui trovi la guida della casa, con le informazioni utili e i nostri consigli sulla zona:', info.guide);
    lines.push('', 'A presto,', sign);
  }
  return lines.join('\n');
}
