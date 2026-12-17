-- 001: schema iniziale del Portale opere e associati (capitolo 15.1, modello approvato).
-- Eseguita dall'utente delle migration (portale_migrate), proprietario degli oggetti.
-- L'utente dell'applicazione (portale_app) riceve SELECT, INSERT, UPDATE, DELETE dai privilegi
-- di default del database; qui si tolgono UPDATE e DELETE sull'audit, che resta solo in aggiunta.

CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username      text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._-]{3,32}$'),
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin', 'user')),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tipologie (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nome       text NOT NULL UNIQUE CHECK (char_length(nome) BETWEEN 2 AND 60),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE associati (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codice_associato text NOT NULL UNIQUE CHECK (codice_associato ~ '^ASS-[0-9]{6}$'),
  nome             text NOT NULL CHECK (char_length(nome) BETWEEN 2 AND 120),
  email            text NOT NULL CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$'),
  data_iscrizione  date NOT NULL DEFAULT current_date,
  attivo           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE opere (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codice_opera     text NOT NULL UNIQUE CHECK (codice_opera ~ '^OPR-[0-9]{6}$'),
  titolo           text NOT NULL CHECK (char_length(titolo) BETWEEN 1 AND 200),
  descrizione      text NOT NULL DEFAULT '' CHECK (char_length(descrizione) <= 2000),
  tipologia_id     bigint NOT NULL REFERENCES tipologie (id) ON DELETE RESTRICT,
  associato_id     bigint NOT NULL REFERENCES associati (id) ON DELETE RESTRICT,
  anno             integer NOT NULL CHECK (anno BETWEEN 1800 AND 2100),
  diritti_maturati numeric(12, 2) NOT NULL DEFAULT 0 CHECK (diritti_maturati >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX opere_tipologia_idx ON opere (tipologia_id);
CREATE INDEX opere_associato_idx ON opere (associato_id);
CREATE INDEX opere_titolo_idx ON opere (lower(titolo));

CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id    bigint REFERENCES users (id) ON DELETE SET NULL,
  action      text NOT NULL CHECK (action IN ('create', 'update', 'delete', 'login', 'login_failed', 'logout')),
  entity_type text NOT NULL,
  entity_id   bigint,
  at          timestamptz NOT NULL DEFAULT now(),
  details     jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX audit_log_at_idx ON audit_log (at);

-- L'audit non si modifica e non si cancella dall'applicazione.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM portale_app;
