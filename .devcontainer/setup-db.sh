#!/usr/bin/env bash
# Database di sviluppo nel Codespace: caso d'uso opzionale (capitolo 15.2).
# Nessun controllo della pipeline dipende da questo database.
#
# Installa PostgreSQL 17 dai repository Debian 13, crea il database portale_dev e due utenti:
#   portale_migrate  proprietario del database, esegue le migration (DDL)
#   portale_app      usato dall'applicazione, solo SELECT/INSERT/UPDATE/DELETE (DML)
# Le password sono generate in locale e scritte in .env, che deve essere ignorato da Git.
# In .env anche le chiavi dell'applicazione (CP1-AUTH): segreto delle sessioni, password degli
# utenti sintetici del seed, TRUST_PROXY=1 per il port forwarding HTTPS del Codespace.
# Si puo' rieseguire: riusa le password gia' presenti in .env e non cancella dati.
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=.env
DB=portale_dev

# 1) .env non deve mai finire nel repository.
if ! git check-ignore -q "$ENV_FILE"; then
  echo "ERRORE: $ENV_FILE non e' ignorato da Git: nessuna modifica eseguita." >&2
  exit 1
fi

# 2) PostgreSQL dai repository Debian (stessa origine del profilo A su TEST e PROD).
if ! command -v pg_ctlcluster >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql-17 >/dev/null
fi
sudo service postgresql start >/dev/null

# 3) Password: riusate da .env se presenti, altrimenti generate (48 caratteri esadecimali).
get_var() { if [ -f "$ENV_FILE" ]; then sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1; fi; }
new_pw() { node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))"; }
MIGRATE_PW=$(get_var PGPASSWORD_MIGRATE); [ -n "$MIGRATE_PW" ] || MIGRATE_PW=$(new_pw)
APP_PW=$(get_var PGPASSWORD_APP);         [ -n "$APP_PW" ] || APP_PW=$(new_pw)

# 4) .env: solo le chiavi mancanti vengono aggiunte; permessi 600.
umask 077
[ -f "$ENV_FILE" ] || echo "# Solo sviluppo nel Codespace, dati sintetici. Ignorato da Git: non committare." > "$ENV_FILE"
add_var() { grep -q "^$1=" "$ENV_FILE" || echo "$1=$2" >> "$ENV_FILE"; }
add_var PGHOST 127.0.0.1
add_var PGPORT 5432
add_var PGDATABASE "$DB"
add_var PGUSER_MIGRATE portale_migrate
add_var PGPASSWORD_MIGRATE "$MIGRATE_PW"
add_var PGUSER_APP portale_app
add_var PGPASSWORD_APP "$APP_PW"
add_var SESSION_SECRET "$(new_pw)$(new_pw)"
add_var SEED_PASSWORD_ADMIN "$(new_pw)"
add_var SEED_PASSWORD_USER "$(new_pw)"
add_var TRUST_PROXY 1
chmod 600 "$ENV_FILE"

# 5) Utenti: creati se mancano; password allineate a .env (passate via stdin, non come argomenti).
sudo runuser -u postgres -- psql -q -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'portale_migrate') THEN
    CREATE ROLE portale_migrate LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'portale_app') THEN
    CREATE ROLE portale_app LOGIN;
  END IF;
END
\$\$;
ALTER ROLE portale_migrate PASSWORD '$MIGRATE_PW';
ALTER ROLE portale_app PASSWORD '$APP_PW';
SQL

# 6) Database con proprietario portale_migrate, se manca.
if ! sudo runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB'" | grep -q 1; then
  sudo runuser -u postgres -- createdb -O portale_migrate "$DB"
fi

# 7) Privilegi minimi: l'applicazione si connette e usa i dati, non crea oggetti.
sudo runuser -u postgres -- psql -q -v ON_ERROR_STOP=1 -d "$DB" <<'SQL'
REVOKE ALL ON DATABASE portale_dev FROM PUBLIC;
GRANT CONNECT ON DATABASE portale_dev TO portale_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO portale_app;
ALTER DEFAULT PRIVILEGES FOR ROLE portale_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO portale_app;
ALTER DEFAULT PRIVILEGES FOR ROLE portale_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO portale_app;
SQL

echo "Database di sviluppo pronto: $DB su 127.0.0.1:5432 (utenti portale_migrate, portale_app; password in $ENV_FILE)."
