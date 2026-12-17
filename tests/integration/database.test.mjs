// APP01 e APP05 (handoff 23.7): migration ripetibili e protette, permessi minimi, vincoli sui dati.
// Richiede un database gia' migrato e con i dati sintetici (npm run db:migrate && npm run db:seed).
// Ogni prova che scrive lo fa in una transazione annullata: il database resta com'era.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import pg from 'pg';

const base = { host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE };
const migrate = new pg.Client({ ...base, user: process.env.PGUSER_MIGRATE, password: process.env.PGPASSWORD_MIGRATE });
const app = new pg.Client({ ...base, user: process.env.PGUSER_APP, password: process.env.PGPASSWORD_APP });
await migrate.connect();
await app.connect();
after(async () => { await migrate.end(); await app.end(); });

const runMigrate = () => execFileSync(process.execPath, ['database/migrate.mjs'], { encoding: 'utf8', stdio: 'pipe' });

// Esegue sql come utente dell'applicazione in una transazione annullata e restituisce il codice d'errore.
async function errorCode(sql, params = []) {
  await app.query('BEGIN');
  try {
    await app.query(sql, params);
    return null;
  } catch (e) {
    return e.code;
  } finally {
    await app.query('ROLLBACK');
  }
}

test('APP01 una seconda esecuzione delle migration non applica nulla', () => {
  assert.match(runMigrate(), /migration applicate in questa esecuzione: 0/);
});

test('APP01 le tabelle del modello esistono', async () => {
  const { rows } = await app.query(
    "SELECT string_agg(table_name, ' ' ORDER BY table_name) AS t FROM information_schema.tables WHERE table_schema = 'public'");
  assert.equal(rows[0].t, 'associati audit_log opere sessioni tipologie users');
});

test('APP01 una migration modificata dopo l\'applicazione blocca le migration', async () => {
  const { rows } = await migrate.query("SELECT sha256 FROM migrazioni.schema_migrations WHERE version = '001'");
  const original = rows[0].sha256;
  try {
    await migrate.query("UPDATE migrazioni.schema_migrations SET sha256 = repeat('0', 64) WHERE version = '001'");
    assert.throws(runMigrate, (e) => /impronta diversa/.test(e.stderr));
  } finally {
    await migrate.query("UPDATE migrazioni.schema_migrations SET sha256 = $1 WHERE version = '001'", [original]);
  }
  assert.match(runMigrate(), /applicate in questa esecuzione: 0/);
});

test('permessi: l\'applicazione non crea tabelle e non vede il registro delle migration', async () => {
  assert.equal(await errorCode('CREATE TABLE prova (i int)'), '42501');
  assert.equal(await errorCode('SELECT * FROM migrazioni.schema_migrations'), '42501');
});

test('permessi: l\'audit si aggiunge ma non si modifica e non si cancella', async () => {
  assert.equal(await errorCode("INSERT INTO audit_log (action, entity_type, entity_id) VALUES ('create', 'opera', 1)"), null);
  assert.equal(await errorCode("UPDATE audit_log SET action = 'delete'"), '42501');
  assert.equal(await errorCode('DELETE FROM audit_log'), '42501');
});

test('APP05 i vincoli rifiutano i dati non validi', async () => {
  const ins = `INSERT INTO opere (codice_opera, titolo, tipologia_id, associato_id, anno, diritti_maturati)
    VALUES ($1, 'Prova', (SELECT min(id) FROM tipologie), (SELECT min(id) FROM associati), $2, $3)`;
  assert.equal(await errorCode(ins, ['OPR-999001', 2020, '10.00']), null, 'riga valida accettata');
  assert.equal(await errorCode(ins, ['OPR-999002', 2020, '-0.01']), '23514', 'diritti negativi');
  assert.equal(await errorCode(ins, ['OPR-99', 2020, '1.00']), '23514', 'codice malformato');
  assert.equal(await errorCode(ins, ['OPR-999003', 1700, '1.00']), '23514', 'anno fuori intervallo');
  assert.equal(await errorCode(ins, ['OPR-000201', 2020, '1.00']), '23505', 'codice duplicato');
  assert.equal(await errorCode(
    "INSERT INTO opere (codice_opera, titolo, tipologia_id, associato_id, anno) VALUES ('OPR-999004', 'X', -1, -1, 2020)"),
  '23503', 'riferimenti inesistenti');
});

test('dati sintetici presenti e importi esatti', async () => {
  const { rows } = await app.query("SELECT diritti_maturati::text AS d FROM opere WHERE codice_opera = 'OPR-000203'");
  assert.equal(rows[0].d, '2410.75');
  const { rows: n } = await app.query('SELECT count(*)::int AS n FROM opere');
  assert.ok(n[0].n >= 4);
});
