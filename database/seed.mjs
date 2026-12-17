// Dati sintetici (capitolo 15.2): esegue database/seeds/sviluppo.sql in una transazione.
// Si rifiuta su qualunque database il cui nome non finisca con _dev, _ci o _test: mai in PROD.
// Connessione: PGHOST, PGPORT, PGDATABASE e l'utente delle migration (PGUSER_MIGRATE, PGPASSWORD_MIGRATE).
// Utenti sintetici (CP1-AUTH): admin.demo (admin) e operatore.demo (user), password da
// SEED_PASSWORD_ADMIN e SEED_PASSWORD_USER, salvate solo come hash scrypt. A ogni esecuzione
// gli hash si riallineano alle password dell'ambiente.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { hashPassword } from '../src/password.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'seeds', 'sviluppo.sql');

const env = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`variabile d'ambiente mancante: ${name}`);
  return v;
};

let exitCode = 0;
let client;
try {
  const database = env('PGDATABASE');
  if (!/_(dev|ci|test)$/.test(database)) {
    throw new Error(`database "${database}" non ammesso: i dati sintetici vanno solo su *_dev, *_ci, *_test`);
  }
  client = new pg.Client({
    host: env('PGHOST'),
    port: Number(env('PGPORT')),
    database,
    user: env('PGUSER_MIGRATE'),
    password: env('PGPASSWORD_MIGRATE'),
  });
  await client.connect();
  await client.query('BEGIN');
  await client.query(fs.readFileSync(FILE, 'utf8'));
  const utenti = [
    ['admin.demo', 'admin', await hashPassword(env('SEED_PASSWORD_ADMIN'))],
    ['operatore.demo', 'user', await hashPassword(env('SEED_PASSWORD_USER'))],
  ];
  for (const [username, role, hash] of utenti) {
    await client.query(
      `INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role, active = true`,
      [username, hash, role]);
  }
  await client.query('COMMIT');
  const { rows } = await client.query(`SELECT
    (SELECT count(*) FROM tipologie) AS tipologie,
    (SELECT count(*) FROM associati) AS associati,
    (SELECT count(*) FROM opere) AS opere,
    (SELECT count(*) FROM users) AS utenti`);
  console.log(`dati sintetici su ${database}: tipologie ${rows[0].tipologie}, associati ${rows[0].associati}, opere ${rows[0].opere}, utenti ${rows[0].utenti}`);
} catch (e) {
  if (client) await client.query('ROLLBACK').catch(() => {});
  console.error(`ERRORE: ${e.message}`);
  exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});
}
process.exitCode = exitCode;
