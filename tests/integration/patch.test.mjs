// PATCH sulle API (dopo il CP1-TEST): oggetto JSON con i soli campi da cambiare.
// Cambiano solo i campi inviati; corpo vuoto, campi sconosciuti, valori non validi e null danno 400
// senza toccare la riga; 404, 409, ruoli e audit come per PUT.
// Le risorse create dai test vengono eliminate alla fine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { createApp } from '../../src/app.js';
import { PgSessionStore } from '../../src/session-store.js';
import { nuovoClient } from '../support/client.mjs';

const base = { host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE };
const pool = new pg.Pool({ ...base, user: process.env.PGUSER_APP, password: process.env.PGPASSWORD_APP, max: 5 });
const owner = new pg.Client({ ...base, user: process.env.PGUSER_MIGRATE, password: process.env.PGPASSWORD_MIGRATE });
const store = new PgSessionStore(pool);
const suffisso = String(crypto.randomInt(100000, 999999));
let server;
let url;
let admin;
let user;
let tipologiaId;
let associatoId;
let operaId;

const rigaOpera = async (id) => (await owner.query(
  `SELECT codice_opera, titolo, descrizione, tipologia_id::int, associato_id::int, anno,
          diritti_maturati::text, updated_at FROM opere WHERE id = $1`, [id])).rows[0];

before(async () => {
  await owner.connect();
  const app = createApp({ pool, sessionStore: store, sessionSecret: crypto.randomBytes(32).toString('hex'),
    trustProxy: 1, rateLimitMax: 5000, loginLimitMax: 1000 });
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  url = `http://127.0.0.1:${server.address().port}`;
  admin = await nuovoClient(url).login('admin.demo', process.env.SEED_PASSWORD_ADMIN);
  user = await nuovoClient(url).login('operatore.demo', process.env.SEED_PASSWORD_USER);
  tipologiaId = (await admin.req('/api/tipologie', { method: 'POST', json: { nome: `Patch ${suffisso}` } })).data.id;
  associatoId = (await admin.req('/api/associati', { method: 'POST', json: {
    codice_associato: `ASS-${suffisso}`, nome: 'Associato PATCH', email: 'patch@example.org' } })).data.id;
  const o = await admin.req('/api/opere', { method: 'POST', json: {
    codice_opera: `OPR-${suffisso}`, titolo: 'Opera PATCH', descrizione: 'Descrizione iniziale',
    tipologia_id: tipologiaId, associato_id: associatoId, anno: 2024, diritti_maturati: '10.00' } });
  assert.equal(o.status, 201);
  operaId = o.data.id;
});
after(async () => {
  await owner.query('DELETE FROM opere WHERE codice_opera = $1', [`OPR-${suffisso}`]);
  await owner.query('DELETE FROM associati WHERE codice_associato = $1', [`ASS-${suffisso}`]);
  await owner.query('DELETE FROM tipologie WHERE nome LIKE $1', [`Patch ${suffisso}%`]);
  await new Promise((r) => server.close(r));
  store.close();
  await pool.end();
  await owner.end();
});

test('PATCH cambia solo i campi inviati, verificato nel database', async () => {
  const prima = await rigaOpera(operaId);
  const r = await admin.req(`/api/opere/${operaId}`, { method: 'PATCH', json: { titolo: 'Opera PATCH bis', diritti_maturati: '99.90' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.titolo, 'Opera PATCH bis');
  const dopo = await rigaOpera(operaId);
  assert.deepEqual({ ...dopo, updated_at: undefined },
    { ...prima, titolo: 'Opera PATCH bis', diritti_maturati: '99.90', updated_at: undefined });
  assert.ok(dopo.updated_at > prima.updated_at, 'updated_at aggiornato');

  const a = await admin.req(`/api/associati/${associatoId}`, { method: 'PATCH', json: { attivo: false } });
  assert.equal(a.status, 200);
  assert.deepEqual(
    (await owner.query('SELECT codice_associato, nome, email, attivo FROM associati WHERE id = $1', [associatoId])).rows[0],
    { codice_associato: `ASS-${suffisso}`, nome: 'Associato PATCH', email: 'patch@example.org', attivo: false });

  const t = await admin.req(`/api/tipologie/${tipologiaId}`, { method: 'PATCH', json: { nome: `Patch ${suffisso} bis` } });
  assert.equal(t.status, 200);
  assert.equal(t.data.nome, `Patch ${suffisso} bis`);
});

test('PATCH: corpo vuoto, campi sconosciuti, valori non validi e null danno 400 senza modifiche', async () => {
  const prima = await rigaOpera(operaId);
  const casi = [
    [{}, 'corpo'],
    [[], 'corpo'],
    [{ proprietario: 'x' }, 'campi_non_ammessi'],
    [{ titolo: 'Valido', proprietario: 'x' }, 'campi_non_ammessi'],
    [{ anno: 1700 }, 'anno'],
    [{ titolo: null }, 'titolo'],
    [{ descrizione: null }, 'descrizione'],
    [{ codice_opera: 'OPR-12' }, 'codice_opera'],
  ];
  for (const [corpo, campo] of casi) {
    const r = await admin.req(`/api/opere/${operaId}`, { method: 'PATCH', json: corpo });
    assert.equal(r.status, 400, JSON.stringify(corpo));
    assert.ok(Object.hasOwn(r.data.campi, campo), `${JSON.stringify(corpo)}: campo ${campo}`);
  }
  assert.deepEqual(await rigaOpera(operaId), prima, 'riga invariata');
});

test('PATCH: risorse inesistenti, conflitti, ruoli e audit', async () => {
  assert.equal((await admin.req('/api/opere/2147483647', { method: 'PATCH', json: { titolo: 'X' } })).status, 404);
  assert.equal((await admin.req('/api/opere/abc', { method: 'PATCH', json: { titolo: 'X' } })).status, 404);
  assert.equal((await admin.req(`/api/opere/${operaId}`, { method: 'PATCH', json: { codice_opera: 'OPR-000201' } })).status, 409);
  assert.equal((await admin.req(`/api/opere/${operaId}`, { method: 'PATCH', json: { tipologia_id: 2147483647 } })).status, 409);
  assert.equal((await user.req(`/api/opere/${operaId}`, { method: 'PATCH', json: { titolo: 'X' } })).status, 403);
  const anonimo = await nuovoClient(url).anonimo();
  assert.equal((await anonimo.req(`/api/opere/${operaId}`, { method: 'PATCH', json: { titolo: 'X' } })).status, 401);
  assert.equal((await admin.req(`/api/opere/${operaId}`, { method: 'PATCH', json: { titolo: 'X' }, conCsrf: false })).status, 403);

  const r = await admin.req(`/api/opere/${operaId}`, { method: 'PATCH', json: { anno: 2025 } });
  assert.equal(r.status, 200);
  const { rows } = await owner.query(
    `SELECT a.details, u.username FROM audit_log a JOIN users u ON u.id = a.actor_id
     WHERE a.action = 'update' AND a.entity_type = 'opera' AND a.entity_id = $1 ORDER BY a.id DESC LIMIT 1`, [operaId]);
  assert.deepEqual(rows[0], { details: { campi: ['anno'], parziale: true }, username: 'admin.demo' });
});
