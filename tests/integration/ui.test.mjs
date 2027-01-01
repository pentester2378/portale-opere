// CP1-UI: pagine EJS di opere e audit.
// Ruoli (lettura admin e user, form solo admin), CSRF sui form, validazione mostrata nel form,
// escaping del contenuto inserito dagli utenti, audit delle operazioni dai form.
// Richiede database migrato e dati sintetici; le opere create dai test vengono eliminate alla fine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { createApp, SESSION_COOKIE } from '../../src/app.js';
import { PgSessionStore } from '../../src/session-store.js';

const base = { host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE };
const pool = new pg.Pool({ ...base, user: process.env.PGUSER_APP, password: process.env.PGPASSWORD_APP, max: 5 });
const owner = new pg.Client({ ...base, user: process.env.PGUSER_MIGRATE, password: process.env.PGPASSWORD_MIGRATE });
const store = new PgSessionStore(pool);
const codice = `OPR-${crypto.randomInt(800000, 899999)}`;
const XSS = '<script>alert("xss")</script>';
let server;
let url;

// Client da browser: cookie di sessione, form urlencoded, nessun redirect automatico.
function client() {
  let cookie = '';
  const c = {
    async req(path, { method = 'GET', form } = {}) {
      const headers = { 'x-forwarded-proto': 'https' };
      if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;
      let body;
      if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
      const res = await fetch(url + path, { method, headers, body, redirect: 'manual' });
      const set = res.headers.get('set-cookie');
      if (set && set.startsWith(`${SESSION_COOKIE}=`)) cookie = set.slice(SESSION_COOKIE.length + 1).split(';')[0];
      return { status: res.status, location: res.headers.get('location'), text: await res.text() };
    },
    async csrf(path) {
      const m = (await c.req(path)).text.match(/name="_csrf" value="([0-9a-f]{48})"/);
      assert.ok(m, `token CSRF in ${path}`);
      return m[1];
    },
    async login(username, password) {
      const _csrf = await c.csrf('/login');
      assert.equal((await c.req('/login', { method: 'POST', form: { _csrf, username, password } })).status, 303);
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
  tipologiaId = (await pool.query("SELECT id::int AS id FROM tipologie WHERE nome = 'Musica'")).rows[0].id;
  associatoId = (await pool.query("SELECT id::int AS id FROM associati ORDER BY id LIMIT 1")).rows[0].id;
});
after(async () => {
  await owner.query('DELETE FROM opere WHERE codice_opera = $1', [codice]);
  await new Promise((r) => server.close(r));
  store.close();
  await pool.end();
  await owner.end();
});

const opera = (extra = {}) => ({ codice_opera: codice, titolo: 'Opera della UI', tipologia_id: String(tipologiaId),
  associato_id: String(associatoId), anno: '2024', diritti_maturati: '12.30', descrizione: '', ...extra });

test('senza login le pagine delle opere rimandano al login', async () => {
  const r = await client().req('/opere');
  assert.equal(r.status, 303);
  assert.equal(r.location, '/login');
});

test('user: elenco, ricerca e dettaglio; niente form di modifica', async () => {
  const r = await user.req('/opere?q=notturno');
  assert.equal(r.status, 200);
  assert.match(r.text, /OPR-000201/);
  assert.doesNotMatch(r.text, /OPR-000202/, 'la ricerca filtra');
  assert.doesNotMatch(r.text, /Nuova opera/);
  const id = (await pool.query("SELECT id::int AS id FROM opere WHERE codice_opera = 'OPR-000201'")).rows[0].id;
  const d = await user.req(`/opere/${id}`);
  assert.equal(d.status, 200);
  assert.match(d.text, /1250\.40/);
  assert.doesNotMatch(d.text, /Modifica/);
  for (const p of ['/opere/nuova', `/opere/${id}/modifica`, `/opere/${id}/elimina`, '/admin/audit']) {
    assert.equal((await user.req(p)).status, 403, p);
  }
  const _csrf = await user.csrf('/opere');
  assert.equal((await user.req(`/opere/${id}/elimina`, { method: 'POST', form: { _csrf } })).status, 403, 'POST di eliminazione');
});

test('elenco ordinato per titolo o per anno', async () => {
  const codici = (html) => [...html.matchAll(/>(OPR-\d{6})<\/a>/g)].map((m) => m[1]);
  const perTitolo = await user.req('/opere?ordina=titolo');
  assert.equal(perTitolo.status, 200);
  const perAnno = await user.req('/opere?ordina=anno');
  assert.equal(perAnno.status, 200);
  assert.ok(codici(perTitolo.text).length > 0);
  assert.notDeepEqual(codici(perTitolo.text), codici(perAnno.text), 'ordini diversi');
  // Valori fuori elenco: ordinamento predefinito, nessun errore e nessun SQL eseguito.
  const predefinito = codici((await user.req('/opere')).text);
  for (const v of ['titolo desc', 'titolo,(select 1/0)', '(case when 1=1 then titolo else anno::text end)', '__proto__', 'constructor']) {
    const r = await user.req(`/opere?ordina=${encodeURIComponent(v)}`);
    assert.equal(r.status, 200, v);
    assert.deepEqual(codici(r.text), predefinito, v);
  }
});

test('elenco in ordine crescente o decrescente', async () => {
  const codici = (html) => [...html.matchAll(/>(OPR-\d{6})<\/a>/g)].map((m) => m[1]);
  const crescente = await user.req('/opere?ordina=codice&verso=asc');
  const decrescente = await user.req('/opere?ordina=codice&verso=desc');
  assert.equal(crescente.status, 200);
  assert.equal(decrescente.status, 200);
  assert.ok(codici(crescente.text).length > 0);
  assert.notDeepEqual(codici(crescente.text), codici(decrescente.text), 'ordini diversi');
  // Valori fuori elenco: ordine crescente, nessun errore e nessun SQL eseguito.
  for (const v of ['DESC', 'desc, (select 1/0)', 'asc; select 1', '__proto__', 'constructor']) {
    const r = await user.req(`/opere?ordina=codice&verso=${encodeURIComponent(v)}`);
    assert.equal(r.status, 200, v);
    assert.deepEqual(codici(r.text), codici(crescente.text), v);
  }
});

test('admin: crea, modifica ed elimina dai form, con audit', async () => {
  const prima = (await owner.query('SELECT coalesce(max(id), 0)::int AS m FROM audit_log')).rows[0].m;
  let _csrf = await admin.csrf('/opere/nuova');
  const c = await admin.req('/opere', { method: 'POST', form: { _csrf, ...opera() } });
  assert.equal(c.status, 303);
  const id = Number(c.location.split('/').pop());
  assert.match((await admin.req(`/opere/${id}`)).text, /Opera della UI/);

  _csrf = await admin.csrf(`/opere/${id}/modifica`);
  const m = await admin.req(`/opere/${id}`, { method: 'POST', form: { _csrf, ...opera({ titolo: 'Opera della UI bis' }) } });
  assert.equal(m.status, 303);
  assert.match((await admin.req(`/opere/${id}`)).text, /Opera della UI bis/);

  _csrf = await admin.csrf(`/opere/${id}/elimina`);
  const e = await admin.req(`/opere/${id}/elimina`, { method: 'POST', form: { _csrf } });
  assert.equal(e.status, 303);
  assert.equal(e.location, '/opere');
  assert.equal((await admin.req(`/opere/${id}`)).status, 404);

  const { rows } = await owner.query(
    "SELECT action FROM audit_log WHERE id > $1 AND entity_type = 'opera' AND entity_id = $2 ORDER BY id", [prima, id]);
  assert.deepEqual(rows.map((r) => r.action), ['create', 'update', 'delete']);
});

test('form senza token CSRF: 403 e nessuna modifica', async () => {
  const r = await admin.req('/opere', { method: 'POST', form: opera() });
  assert.equal(r.status, 403);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM opere WHERE codice_opera = $1', [codice])).rows[0].n, 0);
});

test('validazione: il form torna con il messaggio sul campo e i valori inseriti', async () => {
  const _csrf = await admin.csrf('/opere/nuova');
  const r = await admin.req('/opere', { method: 'POST', form: { _csrf, ...opera({ anno: '1700', diritti_maturati: '-5', titolo: 'Titolo conservato' }) } });
  assert.equal(r.status, 400);
  assert.match(r.text, /intero da 1800 a 2100/);
  assert.match(r.text, /importo da 0/);
  assert.match(r.text, /value="Titolo conservato"/);
  const dup = await admin.req('/opere', { method: 'POST', form: { _csrf, ...opera({ codice_opera: 'OPR-000201' }) } });
  assert.equal(dup.status, 400);
  assert.match(dup.text, /esiste gia&#39; un&#39;opera con questo codice/);
});

test('contenuto inserito dagli utenti mostrato come testo (escaping)', async () => {
  const _csrf = await admin.csrf('/opere/nuova');
  const c = await admin.req('/opere', { method: 'POST', form: { _csrf, ...opera({ titolo: XSS, descrizione: `${XSS}\n<b>grassetto</b>` }) } });
  assert.equal(c.status, 303);
  const id = Number(c.location.split('/').pop());
  for (const p of [`/opere/${id}`, `/opere?q=${encodeURIComponent('<script>')}`, `/opere/${id}/modifica`]) {
    const t = (await admin.req(p)).text;
    assert.ok(!t.includes(XSS), `nessuno script attivo in ${p}`);
    assert.match(t, /&lt;script&gt;/, `script mostrato come testo in ${p}`);
  }
  assert.ok(!(await admin.req(`/opere/${id}`)).text.includes('<b>grassetto</b>'), 'niente HTML nella descrizione');
  await owner.query('DELETE FROM opere WHERE id = $1', [id]);
});

test('pagina audit: solo admin, eventi recenti con utente e azione', async () => {
  const r = await admin.req('/admin/audit');
  assert.equal(r.status, 200);
  assert.match(r.text, /admin\.demo/);
  assert.match(r.text, /<td>login<\/td>/);
});
