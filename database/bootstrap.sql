-- Utenti, database e privilegi minimi del Portale (capitolo 15.2). Va eseguito da un superutente:
--   PGPASSWORD_MIGRATE=... PGPASSWORD_APP=... psql -v ON_ERROR_STOP=1 -v db=portale_ci -f database/bootstrap.sql
-- Le password si leggono dall'ambiente con \getenv: non compaiono sulla riga di comando.
-- portale_migrate: proprietario del database, esegue le migration (DDL).
-- portale_app: usato dall'applicazione, solo SELECT, INSERT, UPDATE, DELETE (DML).
-- Si puo' rieseguire: crea solo cio' che manca e riallinea le password.
\getenv migrate_pw PGPASSWORD_MIGRATE
\getenv app_pw PGPASSWORD_APP

SELECT 'CREATE ROLE portale_migrate LOGIN'
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'portale_migrate') \gexec
SELECT 'CREATE ROLE portale_app LOGIN'
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'portale_app') \gexec
ALTER ROLE portale_migrate PASSWORD :'migrate_pw';
ALTER ROLE portale_app PASSWORD :'app_pw';

SELECT format('CREATE DATABASE %I OWNER portale_migrate', :'db')
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'db') \gexec

\connect :db
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO portale_app', :'db') \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO portale_app;
ALTER DEFAULT PRIVILEGES FOR ROLE portale_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO portale_app;
ALTER DEFAULT PRIVILEGES FOR ROLE portale_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO portale_app;
