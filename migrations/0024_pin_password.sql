-- PIN di accesso all'app (uno solo per tutti, scelto dall'amministratore) e password in comune (Mattia, 30/12/2026).
-- Il PIN non si salva: c'è solo la sua impronta, calcolata con il segreto CHIAVE_CREDENZIALI di Cloudflare.
CREATE TABLE app_pin (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  hash   TEXT NOT NULL,
  salt   TEXT NOT NULL,
  set_at TEXT NOT NULL,
  set_by TEXT NOT NULL
);
-- Accessi aperti con il PIN: una riga per dispositivo; il codice sta solo nel cookie, qui c'è la sua impronta.
CREATE TABLE pin_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  last_seen  INTEGER NOT NULL
);
-- PIN sbagliati per persona: dopo 5 si aspetta 15 minuti.
CREATE TABLE pin_attempts (
  user_id      TEXT PRIMARY KEY,
  fails        INTEGER NOT NULL,
  at           INTEGER NOT NULL,
  locked_until INTEGER
);
-- Password in comune (bollette, Wi-Fi, portali): nome utente, password e note sono cifrati insieme in "sealed".
CREATE TABLE shared_accounts (
  id         TEXT PRIMARY KEY,
  portal     TEXT NOT NULL,
  sealed     TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
