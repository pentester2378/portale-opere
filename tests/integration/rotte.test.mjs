// CP1-TEST: inventario delle rotte (dast/inventario-rotte.json) come contratto.
// 1. ogni rotta registrata nell'app e' nell'inventario e viceversa;
// 2. le rotte /api dell'inventario coincidono con openapi.json;
// 3. APP03: ogni rotta risponde come previsto ad anonimo, user e admin (evidenze positive e negative);
// 4. APP07: ogni richiesta che modifica, senza token CSRF, riceve 403.
// Le prove che modificano usano un id inesistente o un corpo vuoto: i dati non cambiano.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';
import { createApp } from '../../src/app.js';
import { PgSessionStore } from '../../src/session-store.js';
import { nuovoClient } from '../support/client.mjs';

const leggiJson = (rel) => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
const inventario = leggiJson('../../dast/inventario-rotte.json');
const openapi = leggiJson('../../openapi.json');
const MODIFICA = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ID_INESISTENTE = 2147483647;

const base = { host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE };
const pool = new pg.Pool({ ...base, user: process.env.PGUSER_APP, password: process.env.PGPASSWORD_APP, max: 5 });
const store = new PgSessionStore(pool);
let app;
let server;
let url;
const idEsistenti = {};

before(async () => {
  app = createApp({ pool, sessionStore: store, sessionSecret: crypto.randomBytes(32).toString('hex'),
    trustProxy: 1, rateLimitMax: 5000, loginLimitMax: 1000 });
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  url = `http://127.0.0.1:${server.address().port}`;
  const uno = async (sql) => (await pool.query(sql)).rows[0].id;
  idEsistenti.opere = await uno("SELECT id::int FROM opere WHERE codice_opera = 'OPR-000201'");
  idEsistenti.tipologie = await uno("SELECT id::int FROM tipologie WHERE nome = 'Musica'");
  idEsistenti.associati = await uno('SELECT min(id)::int AS id FROM associati');
});
after(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await pool.end();
});

const chiave = (metodo, percorso) => `${metodo} ${percorso}`;

// Rotte registrate in Express (app e router montati), nel formato dell'inventario: ":id" diventa "{id}".
function rotteRegistrate(router, prefisso = '') {
  const out = [];
  for (const layer of router.stack) {
    if (layer.route) {
      for (const [m, attivo] of Object.entries(layer.route.methods)) {
        if (attivo && m !== '_all') out.push(chiave(m.toUpperCase(), (prefisso + layer.route.path).replace(/:(\w+)/g, '{$1}')));
      }
    } else if (layer.handle && Array.isArray(layer.handle.stack)) {
      out.push(...rotteRegistrate(layer.handle, prefisso + (layer.rawPath === '/' ? '' : layer.rawPath)));
    }
  }
  return out;
}

function differenza(a, b) {
  const sb = new Set(b);
  return [...new Set(a)].filter((x) => !sb.has(x)).sort();
}

test('inventario: ogni rotta registrata nell\'app e\' dichiarata, e ogni rotta dichiarata esiste', () => {
  const registrate = rotteRegistrate(app.router);
  const dichiarate = inventario.rotte.filter((r) => r.tipo !== 'statico').map((r) => chiave(r.metodo, r.percorso));
  assert.equal(new Set(dichiarate).size, dichiarate.length, 'nessuna rotta ripetuta nell\'inventario');
  assert.deepEqual(differenza(registrate, dichiarate), [], 'rotte presenti nell\'app ma non nell\'inventario');
  assert.deepEqual(differenza(dichiarate, registrate), [], 'rotte nell\'inventario ma non nell\'app');
});

test('inventario e openapi.json descrivono le stesse API', () => {
  const daOpenapi = Object.entries(openapi.paths).flatMap(([p, voce]) =>
    Object.keys(voce).filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).map((m) => chiave(m.toUpperCase(), p)));
  const api = inventario.rotte.filter((r) => r.percorso.startsWith('/api/')).map((r) => chiave(r.metodo, r.percorso));
  assert.deepEqual(differenza(api, daOpenapi), [], 'API nell\'inventario ma non in openapi.json');
  assert.deepEqual(differenza(daOpenapi, api), [], 'API in openapi.json ma non nell\'inventario');
});

// Percorso concreto: id esistente per i GET, inesistente per le richieste che modificano.
function concreto(rotta) {
  if (!rotta.percorso.includes('{id}')) return rotta.percorso;
  const risorsa = rotta.percorso.replace(/^\/api/, '').split('/')[1];
  assert.ok(idEsistenti[risorsa], `id di prova per ${risorsa}`);
  return rotta.percorso.replace('{id}', String(MODIFICA.has(rotta.metodo) ? ID_INESISTENTE : idEsistenti[risorsa]));
}

// Richiesta di prova: corpo vuoto (form o JSON); login con credenziali errate.
function opzioni(rotta, conCsrf = true) {
  if (!MODIFICA.has(rotta.metodo)) return {};
  if (rotta.percorso === '/login') return { method: 'POST', form: { username: 'utente.inesistente', password: 'errata' }, conCsrf };
  if (rotta.percorso.startsWith('/api/')) return { method: rotta.metodo, json: rotta.metodo === 'DELETE' ? undefined : {}, conCsrf };
  return { method: rotta.metodo, form: {}, conCsrf };
}

const esito = (r) => (r.status >= 300 && r.status < 400 ? `${r.status} ${r.headers.get('location')}` : String(r.status));

async function profili() {
  return {
    anonimo: await nuovoClient(url).anonimo(),
    user: await nuovoClient(url).login('operatore.demo', process.env.SEED_PASSWORD_USER),
    admin: await nuovoClient(url).login('admin.demo', process.env.SEED_PASSWORD_ADMIN),
  };
}

test('APP03 matrice dei ruoli: ogni rotta per anonimo, user e admin', async () => {
  const opera = "SELECT updated_at FROM opere WHERE codice_opera = 'OPR-000201'";
  const prima = (await pool.query(opera)).rows[0].updated_at.toISOString();
  const condivisi = await profili();
  const errori = [];
  for (const rotta of inventario.rotte) {
    // La rotta che chiude la sessione usa sessioni dedicate, per non perdere quelle condivise.
    const clienti = rotta.chiude_sessione ? await profili() : condivisi;
    for (const [profilo, atteso] of Object.entries(rotta.atteso)) {
      const r = await clienti[profilo].req(concreto(rotta), opzioni(rotta));
      if (esito(r) !== atteso) errori.push(`${chiave(rotta.metodo, rotta.percorso)} come ${profilo}: ${esito(r)}, atteso ${atteso}`);
    }
  }
  assert.deepEqual(errori, []);
  assert.equal((await pool.query(opera)).rows[0].updated_at.toISOString(), prima, 'dati di prova invariati');
  assert.equal((await condivisi.admin.req('/api/sessione')).status, 200, 'sessioni condivise ancora valide');
});

test('APP07 senza token CSRF ogni richiesta che modifica riceve 403', async () => {
  const { anonimo, user, admin } = await profili();
  const errori = [];
  for (const rotta of inventario.rotte.filter((x) => MODIFICA.has(x.metodo))) {
    for (const [profilo, c] of Object.entries({ anonimo, user, admin })) {
      const r = await c.req(concreto(rotta), opzioni(rotta, false));
      if (r.status !== 403) errori.push(`${chiave(rotta.metodo, rotta.percorso)} come ${profilo}: ${r.status}`);
    }
  }
  assert.deepEqual(errori, []);
  assert.equal((await admin.req('/api/sessione')).status, 200, 'logout senza token: la sessione resta aperta');
});

test('inventario: ruolo dichiarato coerente con i codici attesi', () => {
  const ok = { pubblico: ['200', '200', '200'] };
  for (const r of inventario.rotte) {
    const { anonimo, user, admin } = r.atteso;
    if (r.ruolo === 'pubblico') assert.deepEqual([anonimo, user, admin], ok.pubblico, r.percorso);
    if (r.ruolo === 'admin') assert.ok(['401', '303 /login'].includes(anonimo) && user === '403', `${r.metodo} ${r.percorso}`);
    if (r.ruolo === 'autenticato') assert.ok(['401', '303 /login'].includes(anonimo) && user === admin, `${r.metodo} ${r.percorso}`);
  }
});
