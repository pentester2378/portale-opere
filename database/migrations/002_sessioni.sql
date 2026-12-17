-- 002: sessioni dell'applicazione su PostgreSQL (CP1-AUTH, capitolo 15.3).
-- Lo store di express-session (src/session-store.js) scrive qui: le sessioni sopravvivono
-- ai riavvii e non crescono senza limite in memoria. portale_app riceve SELECT, INSERT,
-- UPDATE, DELETE dai privilegi di default, come per le altre tabelle.

CREATE TABLE sessioni (
  sid   text PRIMARY KEY CHECK (char_length(sid) BETWEEN 1 AND 128),
  sess  jsonb NOT NULL,
  scade timestamptz NOT NULL
);
CREATE INDEX sessioni_scade_idx ON sessioni (scade);
