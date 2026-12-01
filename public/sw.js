// DigiHome — service worker: tiene sul dispositivo SOLO i file dell'app (pagina, codice, stili, icone),
// così l'app si apre anche quando la rete o il DNS non rispondono per un attimo (es. iPad appena acceso):
// invece dell'errore di Safari compare "Connessione assente. Il gestionale riproverà da solo." e riparte da sola.
// I DATI non passano mai di qui: tutto ciò che sta sotto /api/ va sempre e solo in rete, niente copia sul dispositivo.
// Sempre prima la rete (così ogni aggiornamento arriva subito); la copia si usa solo se la rete non risponde.

const CACHE = 'digihome-app-v1';
const NAV_TIMEOUT_MS = 6000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add(new Request('/', { cache: 'no-cache' }))).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('digihome-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/** Solo i file dell'app: stessa origine, GET, niente /api/ né altro che possa contenere dati. */
function isAppFile(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/cdn-cgi/')) return false;
  return url.pathname === '/' || /\.(?:js|css|webmanifest|png|svg|ico|woff2?)$/.test(url.pathname);
}

/** Una risposta va tenuta solo se è il file vero (200, stessa origine): mai i rimandi alla pagina di accesso. */
const keepable = (res) => res && res.ok && res.status === 200 && res.type === 'basic' && !res.redirected;

async function remember(key, res) {
  if (!keepable(res)) return;
  try {
    const c = await caches.open(CACHE);
    await c.put(key, res.clone());
  } catch { /* spazio pieno o modalità privata: si continua senza copia */ }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Apertura dell'app (qualsiasi indirizzo dell'app: la pagina è sempre la stessa, le sezioni sono dopo il #).
  if (req.mode === 'navigate') {
    if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/cdn-cgi/')) return;
    event.respondWith((async () => {
      const net = fetch(req);
      try {
        const res = await withTimeout(net, NAV_TIMEOUT_MS);
        // La pagina vera si ricorda; un rimando (es. accesso scaduto) passa così com'è, senza copia.
        if (url.pathname === '/' || url.pathname === '/index.html') event.waitUntil(remember('/', res));
        return res;
      } catch {
        const copy = await caches.match('/');
        if (copy) return copy;
        return net; // nessuna copia: si aspetta la rete (o si mostra il suo errore)
      }
    })());
    return;
  }

  if (!isAppFile(url)) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      event.waitUntil(remember(req, res));
      return res;
    } catch (e) {
      const copy = await caches.match(req, { ignoreSearch: false });
      if (copy) return copy;
      throw e;
    }
  })());
});

// L'app chiede di tenere i file che ha già caricato prima che il service worker fosse attivo (prima apertura).
self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || msg.type !== 'tieni-file' || !Array.isArray(msg.urls)) return;
  if (event.origin && event.origin !== self.location.origin) return;
  const urls = msg.urls.slice(0, 200).map((u) => { try { return new URL(u, self.location.origin); } catch { return null; } })
    .filter((u) => u && isAppFile(u));
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    for (const u of urls) {
      const key = u.pathname + u.search;
      if (await c.match(key)) continue;
      try { await remember(key, await fetch(key, { cache: 'no-cache' })); } catch { /* si riprova alla prossima apertura */ }
    }
  })());
});
