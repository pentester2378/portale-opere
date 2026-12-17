-- Dati sintetici per gli ambienti di sviluppo, CI e TEST. Mai in PROD.
-- Nessuna persona, opera o importo reale. Si puo' rieseguire: le righe esistenti restano.
-- Gli utenti dell'applicazione non sono qui: li crea seed.mjs con le password dell'ambiente.

INSERT INTO tipologie (nome) VALUES
  ('Musica'), ('Letteratura'), ('Audiovisivo'), ('Arti visive')
ON CONFLICT (nome) DO NOTHING;

INSERT INTO associati (codice_associato, nome, email, data_iscrizione) VALUES
  ('ASS-000101', 'Associato Uno', 'associato.uno@example.org', '2019-03-01'),
  ('ASS-000102', 'Associato Due', 'associato.due@example.org', '2020-06-15'),
  ('ASS-000103', 'Associato Tre', 'associato.tre@example.org', '2022-11-30')
ON CONFLICT (codice_associato) DO NOTHING;

INSERT INTO opere (codice_opera, titolo, descrizione, tipologia_id, associato_id, anno, diritti_maturati)
SELECT v.codice, v.titolo, v.descrizione, t.id, a.id, v.anno, v.diritti
FROM (VALUES
  ('OPR-000201', 'Notturno per archi', 'Brano sintetico per le prove', 'Musica', 'ASS-000101', 2019, 1250.40),
  ('OPR-000202', 'Il ponte di vetro', 'Romanzo sintetico per le prove', 'Letteratura', 'ASS-000102', 2021, 830.00),
  ('OPR-000203', 'Ritorno a sud', 'Cortometraggio sintetico per le prove', 'Audiovisivo', 'ASS-000103', 2023, 2410.75),
  ('OPR-000204', 'Variazioni in re', 'Brano sintetico per le prove', 'Musica', 'ASS-000101', 2024, 415.20)
) AS v (codice, titolo, descrizione, tipologia, associato, anno, diritti)
JOIN tipologie t ON t.nome = v.tipologia
JOIN associati a ON a.codice_associato = v.associato
ON CONFLICT (codice_opera) DO NOTHING;
