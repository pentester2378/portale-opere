// CP1-CRUD: API JSON di tipologie, associati e opere.
// Ruoli (lettura admin e user, scrittura solo admin), CSRF sulle scritture, validazione,
// vincoli del database, audit nella stessa transazione, ricerca senza SQL injection, contratto OpenAPI.
// Richiede database migrato e dati sintetici; le risorse create dai test vengono eliminate alla fine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';
import { createApp, SESSION_COOKIE } from '../../src/app.js';
import { PgSessionStore } from '../../src/session-store.js';

const base = { host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE };
const pool = new pg.Pool({ ...base, user: process.env.PGUSER_APP, password: process.env.PGPASSWORD_APP, max: 5 });
const owner = new pg.Client({ ...base, user: process.env.PGUSER_MIGRATE, password: process.env.PGPASSWORD_MIGRATE });
const store = new PgSessionStore(pool);
const suffisso = String(crypto.randomInt(100000, 999999));
let server;
let url;

// Client con cookie di sessione; si presenta come proxy HTTPS (cookie Secure, trust proxy 1).
function client() {
  let cookie = '';
  let csrf = '';
  const c = {
    async req(path, { method = 'GET', json, raw, conCsrf = true } = {}) {
      const headers = { 'x-forwarded-proto': 'https' };
      if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;
      if (conCsrf && csrf && method !== 'GET') headers['x-csrf-token'] = csrf;
      let body;
      if (json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(json); }
      if (raw !== undefined) { headers['content-type'] = 'application/json'; body = raw; }
      const res = await fetch(url + path, { method, headers, body, redirect: 'manual' });
      const set = res.headers.get('set-cookie');
      if (set && set.startsWith(`${SESSION_COOKIE}=`)) cookie = set.slice(SESSION_COOKIE.length + 1).split(';')[0];
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      return { status: res.status, headers: res.headers, data };
    },
    async login(username, password) {
      const pagina = await c.req('/login');
      const token = String(pagina.data).match(/name="_csrf" value="([0-9a-f]{48})"/)[1];
      const res = await fetch(`${url}/login`, {
        method: 'POST', redirect: 'manual',
        headers: { 'x-forwarded-proto': 'https', cookie: `${SESSION_COOKIE}=${cookie}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ _csrf: token, username, password }).toString(),
      });
      assert.equal(res.status, 303, `login di ${username}`);
      cookie = res.headers.get('set-cookie').slice(SESSION_COOKIE.length + 1).split(';')[0];
      csrf = (await c.req('/api/sessione')).data.csrf;
      return c;
    },
  };
  return c;
}

let admin;
let user;
let tipologiaId;
let associatoId;
before(async () => {
  await owner.connect();
  const app = createApp({ pool, sessionStore: store, sessionSecret: crypto.randomBytes(32).toString('hex'),
    trustProxy: 1, rateLimitMax: 5000, loginLimitMax: 1000 });
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  url = `http://127.0.0.1:${server.address().port}`;
  admin = await client().login('admin.demo', process.env.SEED_PASSWORD_ADMIN);
  user = await client().login('operatore.demo', process.env.SEED_PASSWORD_USER);
});
after(async () => {
  // Pulizia delle risorse di prova (l'audit resta: e' solo in aggiunta).
  await owner.query('DELETE FROM opere WHERE codice_opera LIKE $1', [`OPR-9${suffisso.slice(1)}%`]);
  await owner.query('DELETE FROM opere WHERE codice_opera = $1', [`OPR-${suffisso}`]);
  await owner.query('DELETE FROM associati WHERE codice_associato = $1', [`ASS-${suffisso}`]);
  await owner.query('DELETE FROM tipologie WHERE nome LIKE $1', [`Prova ${suffisso}%`]);
  await new Promise((r) => server.close(r));
  store.close();
  await pool.end();
  await owner.end();
});

test('senza login le API rispondono 401 in JSON, non con un redirect', async () => {
  const r = await client().req('/api/opere');
  assert.equal(r.status, 401);
  assert.deepEqual(r.data, { errore: 'autenticazione richiesta' });
});

test('lettura per user: elenchi, dettaglio, ricerca', async () => {
  const t = await user.req('/api/tipologie');
  assert.equal(t.status, 200);
  assert.ok(t.data.some((x) => x.nome === 'Musica'));
  const o = await user.req('/api/opere?q=notturno');
  assert.equal(o.status, 200);
  assert.equal(o.data.length, 1);
  assert.equal(o.data[0].codice_opera, 'OPR-000201');
  assert.equal(o.data[0].diritti_maturati, '1250.40', 'importo esatto, come testo');
  const d = await user.req(`/api/opere/${o.data[0].id}`);
  assert.equal(d.status, 200);
  assert.equal(d.data.tipologia, 'Musica');
});

test('scrittura: user riceve 403, admin senza token CSRF riceve 403', async () => {
  assert.equal((await user.req('/api/tipologie', { method: 'POST', json: { nome: `Prova ${suffisso} u` } })).status, 403);
  const r = await admin.req('/api/tipologie', { method: 'POST', json: { nome: `Prova ${suffisso} c` }, conCsrf: false });
  assert.equal(r.status, 403);
  assert.equal(r.data.errore, 'token CSRF mancante o non valido');
});

test('ciclo completo da admin con audit nella stessa transazione', async () => {
  const prima = (await owner.query('SELECT coalesce(max(id), 0)::int AS m FROM audit_log')).rows[0].m;
  const t = await admin.req('/api/tipologie', { method: 'POST', json: { nome: `Prova ${suffisso}` } });
  assert.equal(t.status, 201);
  assert.equal(t.headers.get('location'), `/api/tipologie/${t.data.id}`);
  tipologiaId = t.data.id;

  const a = await admin.req('/api/associati', { method: 'POST', json: {
    codice_associato: `ASS-${suffisso}`, nome: 'Associato di prova', email: 'prova@example.org' } });
  assert.equal(a.status, 201);
  assert.equal(a.data.attivo, true);
  associatoId = a.data.id;

  const opera = { codice_opera: `OPR-${suffisso}`, titolo: 'Opera di prova', tipologia_id: tipologiaId,
    associato_id: associatoId, anno: 2025, diritti_maturati: '10.50' };
  const o = await admin.req('/api/opere', { method: 'POST', json: opera });
  assert.equal(o.status, 201);
  assert.equal(o.data.diritti_maturati, '10.50');

  const u = await admin.req(`/api/opere/${o.data.id}`, { method: 'PUT', json: { ...opera, titolo: 'Opera di prova bis' } });
  assert.equal(u.status, 200);
  assert.equal(u.data.titolo, 'Opera di prova bis');

  assert.equal((await admin.req(`/api/tipologie/${tipologiaId}`, { method: 'DELETE' })).status, 409, 'tipologia in uso');
  assert.equal((await admin.req(`/api/opere/${o.data.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await admin.req(`/api/opere/${o.data.id}`)).status, 404);

  const { rows } = await owner.query(
    `SELECT a.action, a.entity_type, u.username FROM audit_log a JOIN users u ON u.id = a.actor_id
     WHERE a.id > $1 AND a.entity_type IN ('tipologia', 'associato', 'opera') ORDER BY a.id`, [prima]);
  assert.deepEqual(rows.map((r) => `${r.action} ${r.entity_type} ${r.username}`), [
    'create tipologia admin.demo', 'create associato admin.demo', 'create opera admin.demo',
    'update opera admin.demo', 'delete opera admin.demo']);
});

test('validazione: 400 con il campo sbagliato, campi sconosciuti rifiutati', async () => {
  const r = await admin.req('/api/opere', { method: 'POST', json: {
    codice_opera: 'OPR-12', titolo: '', tipologia_id: 1, associato_id: 1, anno: 1700, diritti_maturati: '-1', proprietario: 'x' } });
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(r.data.campi).sort(),
    ['anno', 'campi_non_ammessi', 'codice_opera', 'diritti_maturati', 'titolo']);
  assert.equal(r.data.campi.campi_non_ammessi, 'proprietario');
  // Chiavi speciali: rifiutate come campi non ammessi, senza effetti sul prototipo.
  const p = await admin.req('/api/tipologie', { method: 'POST', raw: '{"nome":"Prova proto","__proto__":{"x":1},"constructor":"y"}' });
  assert.equal(p.status, 400);
  assert.equal(p.data.campi.campi_non_ammessi, '__proto__, constructor');
  assert.equal({}.x, undefined, 'prototipo di Object intatto');
  const j = await admin.req('/api/tipologie', { method: 'POST', raw: '{"nome":' });
  assert.equal(j.status, 400);
  assert.equal(j.data.errore, 'JSON non valido');
});

test('conflitti e risorse inesistenti', async () => {
  const dup = await admin.req('/api/tipologie', { method: 'POST', json: { nome: 'Musica' } });
  assert.equal(dup.status, 409);
  const fk = await admin.req('/api/opere', { method: 'POST', json: {
    codice_opera: `OPR-9${suffisso.slice(1)}`, titolo: 'X', tipologia_id: 2147483647, associato_id: 1, anno: 2020 } });
  assert.equal(fk.status, 409, 'tipologia inesistente');
  assert.equal((await user.req('/api/opere/999999999')).status, 404);
  assert.equal((await user.req('/api/opere/abc')).status, 404);
  assert.equal((await user.req('/api/opere?tipologia_id=1%20OR%201=1')).status, 400);
});

test('ricerca per codice dell\'opera', async () => {
  const r = await user.req('/api/opere?codice=OPR-000201');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.map((o) => o.codice_opera), ['OPR-000201']);
  assert.deepEqual((await user.req('/api/opere?codice=OPR-999999')).data, []);
  assert.deepEqual((await user.req('/api/opere?codice=opr-000201')).data.map((o) => o.codice_opera), ['OPR-000201'], 'minuscole');
  // Il codice e' un valore, non SQL: le condizioni iniettate non cambiano il risultato.
  for (const v of ["OPR-000201' AND '1'='1", "x' OR '1'='1", "'"]) {
    const r = await user.req(`/api/opere?codice=${encodeURIComponent(v)}`);
    assert.equal(r.status, 200, v);
    assert.deepEqual(r.data, [], v);
  }
});

test('ricerca: i caratteri speciali sono testo, non SQL', async () => {
  const tutte = (await user.req('/api/opere?limit=200')).data.length;
  for (const q of ["' OR '1'='1", "%' OR 1=1 --", '%', '_', "x'; DROP TABLE opere; --"]) {
    const r = await user.req(`/api/opere?q=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200, q);
    assert.equal(r.data.length, 0, `nessun risultato per ${q}`);
  }
  assert.equal((await user.req('/api/opere?limit=200')).data.length, tutte, 'tabella intatta');
});

test('contratto OpenAPI: servito solo agli autenticati e ogni GET documentato esiste', async () => {
  assert.equal((await client().req('/api/openapi.json')).status, 401);
  const r = await user.req('/api/openapi.json');
  assert.equal(r.status, 200);
  const file = JSON.parse(fs.readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8'));
  assert.deepEqual(r.data, file);
  for (const [percorso, voce] of Object.entries(file.paths)) {
    if (!voce.get) continue;
    const concreto = percorso.replace('{id}', '1');
    const s = (await user.req(concreto)).status;
    assert.ok([200, 404].includes(s) && !(s === 404 && !percorso.includes('{id}')), `${percorso} risponde ${s}`);
  }
});
