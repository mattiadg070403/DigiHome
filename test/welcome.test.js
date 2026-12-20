// Messaggio per l'ospite prima dell'arrivo (testo deciso da Mattia il 20/12/2026). Dati inventati.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrivalMessage, arrivalMoney, mapsLink } from '../public/shared/welcome.js';

const house = { id: 'faro-blu', checkin_time: '14:00' };
const base = { house_id: 'faro-blu', guest_name: 'Luca Prova', channel: 'diretto', check_in: '2027-08-01', check_out: '2027-08-08',
  total_cents: 140000, deposit_cents: 35000, deposit_paid: 1, security_cents: 0, security_status: 'nessuna', towels: 0, linens: 1 };
const tax = { kind: 'tassa_soggiorno', amount_cents: 3200, paid: 0, persons: 4 };

test('messaggio: testo esatto di Mattia (italiano), con modulo, soldi, asciugamani e guida', () => {
  const t = arrivalMessage({ b: { ...base, total_cents: 140000, deposit_cents: 35000 }, house, extras: [tax], formLink: 'https://registrazione.faroblugallipoli.it/abc123' });
  assert.equal(t, [
    'Ciao Luca, sono Mattia. Vi aspettiamo a Gallipoli domenica 1 agosto!',
    'L’indirizzo è Via Antonio Rosmini n. 5, Gallipoli:',
    'https://www.google.com/maps/search/?api=1&query=Via+Antonio+Rosmini+5+Gallipoli',
    '',
    'Il check-in è dalle 14:00 in poi: a che ora pensate di arrivare?',
    'Per velocizzare il check-in, inserisci qui prima dell’arrivo i dati di tutti gli ospiti (serve il documento di chi ha prenotato). Puoi girare il link anche agli altri, così ognuno inserisce i suoi dati dal proprio telefono:',
    'https://registrazione.faroblugallipoli.it/abc123',
    'All’arrivo: saldo 1.050 € + tassa di soggiorno 32 € = 1.082 €.',
    'Asciugamani e teli mare non sono inclusi.',
    'Qui trovi la guida della casa, con le informazioni utili e i nostri consigli sulla zona:',
    'https://guidaospiti.faroblugallipoli.it',
    '',
    'A presto,',
    'Mattia',
  ].join('\n'));
});

test('messaggio: le parti tra quadre spariscono quando non servono', () => {
  const t = arrivalMessage({ b: { ...base, channel: 'airbnb', towels: 1, arrival_time: '16:00', house_id: 'isola-bella' }, house: { checkin_time: '14:00' }, extras: [] });
  assert.doesNotMatch(t, /registrazione|All’arrivo|Asciugamani|a che ora/);
  assert.match(t, /Il check-in è dalle 14:00 in poi\.\n/);
  assert.match(t, /guidaospiti\.isolabellagallipoli\.it/);
  // Airbnb: solo la tassa, niente saldo.
  assert.equal(arrivalMoney({ ...base, channel: 'airbnb' }, [tax]), 'All’arrivo: tassa di soggiorno 32 €.');
  // Extra già incassati o tassa a zero (esenti) non compaiono; cauzione da incassare sì.
  assert.equal(arrivalMoney({ ...base, deposit_paid: 0, security_cents: 20000, security_status: 'da_incassare' }, [{ ...tax, paid: 1 }, { kind: 'tassa_soggiorno', amount_cents: 0, paid: 0 }]),
    'All’arrivo: totale 1.400 € + cauzione 200 € = 1.600 €.');
});

test('messaggio in inglese, firmato Mattia', () => {
  const t = arrivalMessage({ b: base, house, extras: [tax, { kind: 'altro', label: 'Garage', amount_cents: 4000, paid: 0 }], formLink: 'https://x.invalid/abc', lang: 'en' });
  assert.match(t, /^Hi Luca, this is Mattia\. We look forward to welcoming you to Gallipoli on Sunday 1 August!/);
  assert.match(t, /Check-in is from 2:00 pm onwards: what time do you expect to arrive\?/);
  assert.match(t, /On arrival: balance €1,050 \+ tourist tax €32 \+ Garage €40 = €1,122\./);
  assert.match(t, /Towels and beach towels are not included\./);
  assert.match(t, /See you soon,\nMattia$/);
  assert.equal(mapsLink('Via Antonio Rosmini 5 Gallipoli'), 'https://www.google.com/maps/search/?api=1&query=Via+Antonio+Rosmini+5+Gallipoli');
});
