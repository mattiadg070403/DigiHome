-- Mercato (Apify): Isola Bella con l'aggiornamento dei prezzi SOLO A MANO, Faro Blu resta automatico ogni settimana
-- (Mattia, 09/12/2026: il credito gratuito di Apify, 5 $ al mese, basta per l'aggiornamento automatico di una casa sola).
-- Si cambia dall'app: Impostazioni → Case → Mercato (Apify) → "Aggiorna i prezzi da solo ogni settimana".
-- Il contatore generale (meta.rev) non si tocca: i dispositivi aperti vedono il cambio al prossimo aggiornamento.
UPDATE houses
  SET rev = (SELECT value FROM meta WHERE key = 'rev'),
      market_settings = json_set(CASE WHEN json_valid(market_settings) THEN market_settings ELSE '{}' END, '$.auto_refresh', json('false')),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
      version = version + 1
  WHERE id = 'isola-bella';
