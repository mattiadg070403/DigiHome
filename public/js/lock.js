// Schermata del PIN: copre tutta l'app (anche le finestre aperte) senza toccare quello che c'è sotto, così dopo il PIN
// si riprende da dove si era, moduli a metà compresi. Il controllo vero lo fa il server (src/pin.js).

import { h, icon } from './dom.js';
import { clearDraft } from './drafts.js';

export const IDLE_MS = 20 * 60 * 1000;

/** Campo del PIN: 6 cifre, tastiera numerica, puntini; niente suggerimenti di salvataggio della password. */
export function pinInput(label) {
  const el = h('input', { class: 'input pin-input', type: 'text', inputmode: 'numeric', maxlength: '6', autocomplete: 'off', attrs: { 'aria-label': label, autocorrect: 'off', spellcheck: 'false', 'data-1p-ignore': '', 'data-lpignore': 'true' } });
  el.addEventListener('input', () => { const v = el.value.replace(/\D/g, '').slice(0, 6); if (v !== el.value) el.value = v; });
  return el;
}

export function createLock({ store, onUnlocked }) {
  let dlg = null;
  let shown = false;

  function show() {
    if (shown) return;
    shown = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    dlg = h('dialog', { class: 'pin-lock', attrs: { 'aria-label': 'App bloccata' } });
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    // Alcuni browser chiudono comunque con un secondo Esc: si riapre subito.
    dlg.addEventListener('close', () => { if (shown) dlg.showModal(); });
    document.body.append(dlg);
    document.documentElement.classList.add('is-locked');
    ask();
    dlg.showModal();
    focusFirst();
  }

  function hide() {
    shown = false;
    document.documentElement.classList.remove('is-locked');
    if (dlg) { if (dlg.open) dlg.close(); dlg.remove(); dlg = null; }
  }

  const focusFirst = () => { const i = dlg && dlg.querySelector('input'); if (i) i.focus(); };

  function frame(title, sub, ...children) {
    dlg.replaceChildren(h('div', { class: 'pin-box' },
      h('img', { src: '/icons/logo.svg', alt: '', width: '56', height: '56' }),
      h('h1', { text: title }), h('p', { class: 'muted', text: sub }), ...children.filter(Boolean)));
  }

  /** Invia al server; in caso di errore lo mostra e svuota i campi. */
  async function send(path, body, inputs, err) {
    for (const i of inputs) i.disabled = true;
    err.textContent = '';
    try {
      await store.request(path, { method: 'POST', body });
      hide();
      onUnlocked();
    } catch (e) {
      err.textContent = e.message;
      for (const i of inputs) { i.disabled = false; i.value = ''; }
      if (inputs[0].isConnected) inputs[0].focus();
      if (e.code === 'auth') frame('Sessione scaduta', 'Rientra con il codice via email.', h('button', { class: 'btn primary', type: 'button', text: 'Accedi', onClick: () => location.reload() }));
    }
  }

  function ask() {
    const pin = pinInput('PIN di 6 cifre');
    const err = h('p', { class: 'pin-err', attrs: { role: 'alert' } });
    const go = () => { if (pin.value.length === 6 && !pin.disabled) send('/api/pin/unlock', { pin: pin.value }, [pin], err); };
    pin.addEventListener('input', go);
    frame('Inserisci il PIN', 'DigiHome è bloccata.', pin, err,
      h('button', { class: 'btn ghost small', type: 'button', text: 'PIN dimenticato?', onClick: forgot }));
  }

  function forgot() {
    const back = h('button', { class: 'btn ghost small', type: 'button', text: 'Indietro', onClick: () => { ask(); focusFirst(); } });
    const { admin, canReset } = store.lockInfo;
    if (!admin) { frame('PIN dimenticato?', 'Chiedilo a un amministratore: può anche sceglierne uno nuovo.', back); return; }
    if (!canReset) {
      frame('PIN dimenticato?', 'Per sceglierne uno nuovo devi prima rientrare con il codice via email. Poi torna qui, entro 10 minuti.',
        h('a', { class: 'btn primary', href: '/cdn-cgi/access/logout', text: 'Esci e rientra', onClick: () => clearDraft() }), back);
      return;
    }
    const a = pinInput('Nuovo PIN');
    const b = pinInput('Ripeti il nuovo PIN');
    const err = h('p', { class: 'pin-err', attrs: { role: 'alert' } });
    const save = () => {
      if (a.value.length !== 6) { err.textContent = 'Il PIN è di 6 cifre.'; a.focus(); return; }
      if (a.value !== b.value) { err.textContent = 'I due PIN non sono uguali.'; b.value = ''; b.focus(); return; }
      send('/api/pin/set', { pin: a.value }, [a, b], err);
    };
    frame('Scegli un nuovo PIN', 'Vale per tutti: poi comunicalo ai collaboratori.',
      h('label', { class: 'pin-label' }, 'Nuovo PIN', a), h('label', { class: 'pin-label' }, 'Ripeti il PIN', b), err,
      h('button', { class: 'btn primary', type: 'button', text: 'Salva il PIN', onClick: save }), back);
    a.focus();
  }

  return { show, get shown() { return shown; } };
}

/** Chiama `onIdle` dopo 20 minuti senza toccare l'app. `take()` dice al server, una volta, che l'app è stata usata. */
export function createIdle({ onIdle, now = () => Date.now(), idleMs = IDLE_MS }) {
  let last = now();
  let used = true; // aprire l'app conta come uso
  const touch = () => { last = now(); used = true; };
  const check = () => { if (now() - last >= idleMs) onIdle(); };
  return { touch, check, take: () => { const u = used; used = false; return u; } };
}
