// Migration del database (capitolo 15.2). Applica in ordine i file database/migrations/NNN_nome.sql
// non ancora applicati, ciascuno in una transazione, e registra versione e SHA-256 in migrazioni.schema_migrations.
// Una migration gia' applicata non si modifica: se il file cambia, lo script si ferma (impronta diversa).
// Connessione: PGHOST, PGPORT, PGDATABASE e l'utente delle migration (PGUSER_MIGRATE, PGPASSWORD_MIGRATE).
// Uso: node database/migrate.mjs            applica le migration mancanti
//      node database/migrate.mjs --status   mostra lo stato senza modificare nulla
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const STATUS_ONLY = process.argv.includes('--status');
const LOCK_ID = 1530172026; // lock consultivo: una sola esecuzione alla volta

const env = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`variabile d'ambiente mancante: ${name}`);
  return v;
};

const files = fs.readdirSync(DIR)
  .filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f))
  .sort()
  .map((f) => {
    const sql = fs.readFileSync(path.join(DIR, f), 'utf8');
    return { version: f.slice(0, 3), file: f, sql, sha256: crypto.createHash('sha256').update(sql).digest('hex') };
  });

const client = new pg.Client({
  host: env('PGHOST'),
  port: Number(env('PGPORT')),
  database: env('PGDATABASE'),
  user: env('PGUSER_MIGRATE'),
  password: env('PGPASSWORD_MIGRATE'),
});

let exitCode = 0;
try {
  await client.connect();
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
  // Registro in uno schema separato: l'utente dell'applicazione non lo vede (nessun USAGE).
  await client.query('CREATE SCHEMA IF NOT EXISTS migrazioni');
  await client.query(`CREATE TABLE IF NOT EXISTS migrazioni.schema_migrations (
    version    text PRIMARY KEY,
    file       text NOT NULL,
    sha256     text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const { rows } = await client.query('SELECT version, file, sha256 FROM migrazioni.schema_migrations ORDER BY version');
  const applied = new Map(rows.map((r) => [r.version, r]));

  // Le migration gia' applicate devono esistere ancora e avere la stessa impronta.
  for (const r of rows) {
    const f = files.find((x) => x.version === r.version);
    if (!f) throw new Error(`migration ${r.version} applicata ma assente dalla cartella (${r.file})`);
    if (f.sha256 !== r.sha256) throw new Error(`migration ${f.file} modificata dopo l'applicazione: impronta diversa`);
  }

  const pending = files.filter((f) => !applied.has(f.version));
  for (const f of files) {
    console.log(`${applied.has(f.version) ? 'applicata ' : 'da applicare'}  ${f.file}  ${f.sha256.slice(0, 12)}`);
  }
  if (!STATUS_ONLY) {
    for (const f of pending) {
      await client.query('BEGIN');
      try {
        await client.query(f.sql);
        await client.query('INSERT INTO migrazioni.schema_migrations (version, file, sha256) VALUES ($1, $2, $3)',
          [f.version, f.file, f.sha256]);
        await client.query('COMMIT');
        console.log(`applicata ora  ${f.file}`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`${f.file}: ${e.message}`);
      }
    }
    console.log(`migration applicate in questa esecuzione: ${pending.length}`);
  }
} catch (e) {
  console.error(`ERRORE: ${e.message}`);
  exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
process.exitCode = exitCode;
