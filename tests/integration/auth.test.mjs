// CP1-AUTH: login e logout, sessioni su PostgreSQL, ruoli admin e user, CSRF, limiti ai tentativi.
// Richiede un database migrato e con i dati sintetici (npm run db:migrate && npm run db:seed)
// e le password degli utenti sintetici in SEED_PASSWORD_ADMIN e SEED_PASSWORD_USER.
// L'applicazione gira nel processo del test su una porta libera di 127.0.0.1; il client si presenta
// come un proxy HTTPS (X-Forwarded-Proto: https, trust proxy 1), perche' il cookie di sessione e' Secure.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { createApp, SESSION_COOKIE } from '../../src/app.js';
import { PgSessionStore } from '../../src/session-store.js';
import { hashPassword } from '../../src/password.js';

const base = { host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE };
const pool = new pg.Pool({ ...base, user: process.env.PGUSER_APP, password: process.env.PGPASSWORD_APP, max: 5 });
const owner = new pg.Client({ ...base, user: process.env.PGUSER_MIGRATE, password: process.env.PGPASSWORD_MIGRATE });
const ADMIN = { username: 'admin.demo', password: process.env.SEED_PASSWORD_ADMIN };
const USER = { username: 'operatore.demo', password: process.env.SEED_PASSWORD_USER };
const servers = [];
const stores = [];

// Avvia un'istanza dell'app e ne restituisce l'URL di base.
async function start(overrides = {}) {
  const store = new PgSessionStore(pool);
  const app = createApp({ pool, sessionStore: store, sessionSecret: crypto.randomBytes(32).toString('hex'),
    trustProxy: 1, rateLimitMax: 1000, loginLimitMax: 1000, ...overrides });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  servers.push(server);
  stores.push(store);
  return `http://127.0.0.1:${server.address().port}`;
}

// Client con un solo cookie (quello di sessione) e senza redirect automatici.
function client(url) {
  let cookie = '';
  const c = {
    get sid() { return cookie; },
    set sid(v) { cookie = v; },
    async req(path, { method = 'GET', form } = {}) {
      const headers = { 'x-forwarded-proto': 'https' };
      if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;
      let body;
      if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
      const res = await fetch(url + path, { method, headers, body, redirect: 'manual' });
      const set = res.headers.get('set-cookie');
      if (set && set.startsWith(`${SESSION_COOKIE}=`)) cookie = set.slice(SESSION_COOKIE.length + 1).split(';')[0];
      return { status: res.status, headers: res.headers, setCookie: set, text: await res.text() };
    },
    async csrf(path = '/login') {
      const r = await c.req(path);
      const m = r.text.match(/name="_csrf" value="([0-9a-f]{48})"/);
      assert.ok(m, `token CSRF nella pagina ${path}`);
      return m[1];
    },
    async login({ username, password }) {
      const _csrf = await c.csrf('/login');
      return c.req('/login', { method: 'POST', form: { _csrf, username, password } });
    },
  };
  return c;
}

// Identificativo di sessione dentro il cookie firmato ("s:<sid>.<firma>", codificato).
const sidOf = (cookie) => decodeURIComponent(cookie).slice(2).split('.')[0];

let url;
before(async () => {
  assert.ok(ADMIN.password && USER.password, 'SEED_PASSWORD_ADMIN e SEED_PASSWORD_USER impostate');
  await owner.connect();
  url = await start();
});
after(async () => {
  for (const s of servers) await new Promise((r) => s.close(r));
  for (const s of stores) s.close();
  await pool.end();
  await owner.end();
});

test('header di sicurezza e /health con il database raggiungibile', async () => {
  const r = await client(url).req('/health');
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.text), { status: 'ok' });
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
});

test('senza login le pagine riservate rimandano al login', async () => {
  const r = await client(url).req('/admin/users');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/login');
});

test('POST senza token CSRF rifiutato', async () => {
  const c = client(url);
  await c.csrf();
  const r = await c.req('/login', { method: 'POST', form: { username: USER.username, password: USER.password } });
  assert.equal(r.status, 403);
});

test('password errata: 401, nessuna sessione autenticata, evento login_failed', async () => {
  const marker = `${Date.now()}`;
  const before = (await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'login_failed'")).rows[0].n;
  const c = client(url);
  const r = await c.login({ username: USER.username, password: `sbagliata-${marker}` });
  assert.equal(r.status, 401);
  assert.match(r.text, /Credenziali non valide/);
  assert.equal((await c.req('/admin/users')).status, 303);
  const after = (await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'login_failed'")).rows[0].n;
  assert.equal(after, before + 1);
});

test('il nome utente rimandato nel form e\' sottoposto a escaping', async () => {
  const r = await client(url).login({ username: '"><script>alert(1)</script>', password: 'x' });
  assert.equal(r.status, 401);
  assert.ok(!r.text.includes('<script>alert(1)</script>'));
  assert.match(r.text, /&#34;&gt;&lt;script&gt;/);
});

test('login: nuovo identificativo di sessione, cookie Secure, HttpOnly e SameSite=Strict, sessione su PostgreSQL', async () => {
  const c = client(url);
  await c.csrf();
  const anonimo = c.sid;
  const r = await c.login(USER);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/');
  assert.notEqual(c.sid, anonimo, 'identificativo rigenerato');
  assert.match(r.setCookie, /; Secure/);
  assert.match(r.setCookie, /HttpOnly/);
  assert.match(r.setCookie, /SameSite=Strict/);
  assert.match(r.setCookie, /Path=\//);
  const sid = sidOf(c.sid);
  const { rows } = await pool.query('SELECT sess FROM sessioni WHERE sid = $1', [sid]);
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0].sess).sort(), ['cookie', 'csrf', 'userId'], 'in sessione solo cookie, token CSRF e id utente');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM sessioni WHERE sid = $1', [sidOf(anonimo)])).rows[0].n, 0,
    'la sessione anonima precedente non esiste piu\'');
});

test('ruoli: user non entra nelle pagine admin, admin si', async () => {
  const u = client(url);
  assert.equal((await u.login(USER)).status, 303);
  assert.match((await u.req('/')).text, /ruolo <strong>user<\/strong>/);
  assert.equal((await u.req('/admin/users')).status, 403);

  const a = client(url);
  assert.equal((await a.login(ADMIN)).status, 303);
  const r = await a.req('/admin/users');
  assert.equal(r.status, 200);
  assert.match(r.text, /operatore\.demo/);
  assert.ok(!r.text.includes('scrypt$'), 'nessun hash nella pagina');
});

test('logout: sessione cancellata, il vecchio cookie non vale piu\'', async () => {
  const c = client(url);
  await c.login(ADMIN);
  const vecchio = c.sid;
  const _csrf = await c.csrf('/');
  const r = await c.req('/logout', { method: 'POST', form: { _csrf } });
  assert.equal(r.status, 303);
  assert.match(r.setCookie, new RegExp(`${SESSION_COOKIE}=;`));
  c.sid = vecchio;
  assert.equal((await c.req('/admin/users')).status, 303);
});

test('utente disattivato: non entra e la sua sessione aperta termina', async () => {
  const username = `prova.${crypto.randomBytes(3).toString('hex')}`;
  const password = crypto.randomBytes(12).toString('hex');
  await owner.query("INSERT INTO users (username, password_hash, role) VALUES ($1, $2, 'admin')", [username, await hashPassword(password)]);
  try {
    const c = client(url);
    assert.equal((await c.login({ username, password })).status, 303);
    assert.equal((await c.req('/admin/users')).status, 200);
    await owner.query('UPDATE users SET active = false WHERE username = $1', [username]);
    assert.equal((await c.req('/admin/users')).status, 303, 'sessione chiusa alla richiesta successiva');
    assert.equal((await client(url).login({ username, password })).status, 401, 'login rifiutato');
  } finally {
    await owner.query('DELETE FROM users WHERE username = $1', [username]);
  }
});

test('senza HTTPS il cookie di sessione non viene emesso', async () => {
  const r = await fetch(`${url}/login`, { redirect: 'manual' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('set-cookie'), null);
});

test('database irraggiungibile: risposte di errore, il processo resta attivo', async () => {
  // Pool verso una porta chiusa: ogni query fallisce subito con ECONNREFUSED.
  const giu = new pg.Pool({ host: '127.0.0.1', port: 1, database: 'x', user: 'x', password: 'x', max: 1 });
  const store = new PgSessionStore(giu);
  stores.push(store);
  const app = createApp({ pool: giu, sessionStore: store, sessionSecret: crypto.randomBytes(32).toString('hex'),
    trustProxy: 1, rateLimitMax: 1000, loginLimitMax: 1000 });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  servers.push(server);
  const giuUrl = `http://127.0.0.1:${server.address().port}`;
  const log = console.error;
  console.error = () => {};
  try {
    await client(giuUrl).req('/login').catch(() => {});
    const c = client(giuUrl);
    c.sid = 's%3Ainesistente.firma';
    await c.req('/admin/users').catch(() => {});
    const h = await client(giuUrl).req('/health');
    assert.equal(h.status, 503, 'il server risponde ancora');
  } finally {
    console.error = log;
    await giu.end();
  }
});

test('limite ai tentativi di login falliti per IP', async () => {
  const limitato = await start({ loginLimitMax: 3 });
  const c = client(limitato);
  for (let i = 0; i < 3; i += 1) assert.equal((await c.login({ username: USER.username, password: 'sbagliata' })).status, 401);
  assert.equal((await c.login(USER)).status, 429);
});
