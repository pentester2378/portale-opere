// CP1-TEST: regressioni funzionali e di sicurezza (handoff 23.7).
// APP04 modifica ed eliminazione di tipologie e associati con persistenza verificata;
// APP07 cookie e scadenza della sessione; APP08 nessun dato sensibile in audit e sessioni;
// APP09 identita' della release; APP10 dati sintetici mai su un database di produzione.
// Le risorse create dai test vengono eliminate alla fine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { createApp } from '../../src/app.js';
import { PgSessionStore } from '../../src/session-store.js';
import { nuovoClient } from '../support/client.mjs';

const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const base = { host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE };
const pool = new pg.Pool({ ...base, user: process.env.PGUSER_APP, password: process.env.PGPASSWORD_APP, max: 5 });
const owner = new pg.Client({ ...base, user: process.env.PGUSER_MIGRATE, password: process.env.PGPASSWORD_MIGRATE });
const store = new PgSessionStore(pool);
const suffisso = String(crypto.randomInt(100000, 999999));
const opzioniApp = () => ({ pool, sessionStore: store, sessionSecret: crypto.randomBytes(32).toString('hex'),
  trustProxy: 1, rateLimitMax: 5000, loginLimitMax: 1000 });
const avvia = (app) => new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const indirizzo = (s) => `http://127.0.0.1:${s.address().port}`;
let server;
let url;
let admin;

before(async () => {
  await owner.connect();
  server = await avvia(createApp(opzioniApp()));
  url = indirizzo(server);
  admin = await nuovoClient(url).login('admin.demo', process.env.SEED_PASSWORD_ADMIN);
});
after(async () => {
  await owner.query('DELETE FROM associati WHERE codice_associato = $1', [`ASS-${suffisso}`]);
  await owner.query('DELETE FROM tipologie WHERE nome LIKE $1', [`Regressione ${suffisso}%`]);
  await new Promise((r) => server.close(r));
  store.close();
  await pool.end();
  await owner.end();
});

test('APP04 tipologie: modifica ed eliminazione, verificate nel database', async () => {
  const c = await admin.req('/api/tipologie', { method: 'POST', json: { nome: `Regressione ${suffisso}` } });
  assert.equal(c.status, 201);
  const id = c.data.id;
  const u = await admin.req(`/api/tipologie/${id}`, { method: 'PUT', json: { nome: `Regressione ${suffisso} bis` } });
  assert.equal(u.status, 200);
  const riga = await owner.query('SELECT nome FROM tipologie WHERE id = $1', [id]);
  assert.equal(riga.rows[0].nome, `Regressione ${suffisso} bis`);
  assert.equal((await admin.req(`/api/tipologie/${id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await owner.query('SELECT 1 FROM tipologie WHERE id = $1', [id])).rowCount, 0);
  assert.equal((await admin.req(`/api/tipologie/${id}`)).status, 404);
});

test('APP04 associati: sostituzione completa, vincoli e eliminazione', async () => {
  const dati = { codice_associato: `ASS-${suffisso}`, nome: 'Associato di regressione', email: 'regressione@example.org' };
  const c = await admin.req('/api/associati', { method: 'POST', json: dati });
  assert.equal(c.status, 201);
  const id = c.data.id;
  const u = await admin.req(`/api/associati/${id}`, { method: 'PUT', json: { ...dati, nome: 'Associato modificato', attivo: false } });
  assert.equal(u.status, 200);
  assert.equal(u.data.attivo, false);
  const riga = (await owner.query('SELECT nome, attivo FROM associati WHERE id = $1', [id])).rows[0];
  assert.deepEqual(riga, { nome: 'Associato modificato', attivo: false });
  // PUT e' una sostituzione completa: senza un campo obbligatorio la richiesta e' rifiutata e nulla cambia.
  const parziale = await admin.req(`/api/associati/${id}`, { method: 'PUT', json: { nome: 'Solo il nome' } });
  assert.equal(parziale.status, 400);
  assert.equal((await owner.query('SELECT nome FROM associati WHERE id = $1', [id])).rows[0].nome, 'Associato modificato');
  const email = await admin.req(`/api/associati/${id}`, { method: 'PUT', json: { ...dati, email: 'non-una-email' } });
  assert.equal(email.status, 400);
  assert.equal((await admin.req(`/api/associati/${id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await owner.query('SELECT 1 FROM associati WHERE id = $1', [id])).rowCount, 0);
});

test('APP07 cookie di sessione: scadenza a 30 minuti, registrata anche nel database', async () => {
  const c = nuovoClient(url);
  await c.anonimo();
  const r = await c.req('/login', { method: 'POST', form: { username: 'operatore.demo', password: process.env.SEED_PASSWORD_USER } });
  assert.equal(r.status, 303);
  const scadenza = Date.parse(r.setCookie.match(/Expires=([^;]+)/)[1]);
  const delta = scadenza - Date.now();
  assert.ok(delta > 29 * 60 * 1000 && delta <= 30 * 60 * 1000 + 2000, `scadenza del cookie tra ${delta} ms`);
  const sid = decodeURIComponent(c.cookie).slice(2).split('.')[0];
  const riga = (await owner.query('SELECT extract(epoch FROM scade - now()) AS s FROM sessioni WHERE sid = $1', [sid])).rows[0];
  assert.ok(riga && riga.s > 29 * 60 && riga.s <= 30 * 60 + 2, 'scadenza della sessione nel database');
});

test('APP07 sessione scaduta: l\'utente torna anonimo, anche con il cookie ancora presente', async () => {
  const c = await nuovoClient(url).login('operatore.demo', process.env.SEED_PASSWORD_USER);
  assert.equal((await c.req('/api/sessione')).status, 200);
  const sid = decodeURIComponent(c.cookie).slice(2).split('.')[0];
  const n = await owner.query("UPDATE sessioni SET scade = now() - interval '1 second' WHERE sid = $1", [sid]);
  assert.equal(n.rowCount, 1);
  assert.equal((await c.req('/api/sessione')).status, 401);
  const pagina = await c.req('/opere');
  assert.equal(pagina.status, 303);
  assert.equal(pagina.headers.get('location'), '/login');
});

test('APP08 le password non finiscono in audit_log, sessioni o users', async () => {
  const tentata = `Tentativo-${crypto.randomBytes(8).toString('hex')}`;
  const c = nuovoClient(url);
  await c.anonimo();
  assert.equal((await c.req('/login', { method: 'POST', form: { username: 'admin.demo', password: tentata } })).status, 401);
  // Nome utente unico: i test in parallelo registrano altri login falliti nello stesso momento.
  const nome = `prova.${suffisso}`;
  assert.equal((await c.req('/login', { method: 'POST', form: { username: nome, password: tentata } })).status, 401);
  await nuovoClient(url).login('admin.demo', process.env.SEED_PASSWORD_ADMIN);
  for (const segreto of [tentata, process.env.SEED_PASSWORD_ADMIN, process.env.SEED_PASSWORD_USER]) {
    for (const [tabella, sql] of [
      ['audit_log', 'SELECT count(*)::int AS n FROM audit_log WHERE details::text LIKE $1'],
      ['sessioni', 'SELECT count(*)::int AS n FROM sessioni WHERE sess::text LIKE $1'],
      ['users', 'SELECT count(*)::int AS n FROM users WHERE password_hash LIKE $1'],
    ]) {
      const { rows } = await owner.query(sql, [`%${segreto}%`]);
      assert.equal(rows[0].n, 0, `password in chiaro in ${tabella}`);
    }
  }
  const { rows } = await owner.query(
    "SELECT details FROM audit_log WHERE action = 'login_failed' AND details->>'username' = $1", [nome]);
  assert.deepEqual(rows.map((r) => r.details), [{ username: nome }], 'solo il nome utente tentato');
});

test('APP09 /version: identita\' dal file della release, altrimenti package.json', async () => {
  assert.deepEqual((await admin.req('/version')).data.version, pkg.version);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  try {
    const file = path.join(dir, 'release.json');
    const identita = { version: '1.0.0-test', commit: '0123456789abcdef0123456789abcdef01234567', deployment_id: `dep-${suffisso}` };
    fs.writeFileSync(file, JSON.stringify(identita));
    const s = await avvia(createApp({ ...opzioniApp(), releaseFile: file }));
    try {
      const r = await fetch(`${indirizzo(s)}/version`);
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), identita);
    } finally {
      await new Promise((res) => s.close(res));
    }
    fs.writeFileSync(file, JSON.stringify({ version: '1.0.0' }));
    assert.throws(() => createApp({ ...opzioniApp(), releaseFile: file }), /identita' della release non valida/);
    fs.writeFileSync(file, '{"version":');
    assert.throws(() => createApp({ ...opzioniApp(), releaseFile: file }), SyntaxError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('APP10 i dati sintetici non si caricano su un database di produzione', () => {
  for (const nome of ['portale_prod', 'portale', 'portale_test_old']) {
    const r = spawnSync(process.execPath, ['database/seed.mjs'], {
      encoding: 'utf8', timeout: 10000, env: { ...process.env, PGDATABASE: nome } });
    assert.equal(r.status, 1, nome);
    assert.match(r.stderr, /non ammesso/, nome);
  }
});
