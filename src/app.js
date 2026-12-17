'use strict';
// App demo del Portale opere e associati (demo DAST anticipata, capitolo 16).
// Express e sessioni; nessun database: dati sintetici in src/data.js.
// Le pagine sono generate con template letterali e un escaping esplicito di ogni valore.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const { opere, associati } = require('./data');

// Identita' della release: scritta dalla build in release.json; in sviluppo vale package.json.
function releaseInfo() {
  const file = path.join(__dirname, '..', 'release.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  return { version: require('../package.json').version, commit: 'sviluppo' };
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(title, body, user) {
  const nav = user
    ? `<a href="/opere">Opere</a> <form method="post" action="/logout" class="inline">
         <input type="hidden" name="_csrf" value="${esc(user.csrf)}"><button type="submit">Esci (${esc(user.name)})</button></form>`
    : '<a href="/login">Accedi</a>';
  return `<!doctype html><html lang="it"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} &middot; Portale opere e associati</title><link rel="stylesheet" href="/static/app.css"></head>
<body><header><a href="/" class="brand">Portale opere e associati</a><nav>${nav}</nav></header>
<main>${body}</main><footer>Dati sintetici &middot; release ${esc(releaseInfo().version)}</footer></body></html>`;
}

// Verifica di una password contro "scrypt$<sale hex>$<hash hex>".
function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

function createApp(config) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  // Header di sicurezza su ogni risposta.
  app.use((req, res, next) => {
    res.set({
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'no-store',
    });
    next();
  });

  app.use('/static', express.static(path.join(__dirname, 'public'), { index: false }));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  app.use(session({
    name: 'portale.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'strict', secure: config.secureCookies, maxAge: 30 * 60 * 1000 },
  }));

  // Token CSRF per sessione, controllato su ogni POST.
  const csrfToken = (req) => {
    if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
    return req.session.csrf;
  };
  app.use((req, res, next) => {
    if (req.method !== 'POST') return next();
    const sent = Buffer.from(String(req.body && req.body._csrf || ''));
    const expected = Buffer.from(String(req.session.csrf || ''));
    if (expected.length === 0 || sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
      return res.status(403).send(page('Richiesta non valida', '<h1>Richiesta non valida</h1><p>Ricarica la pagina e riprova.</p>'));
    }
    next();
  });

  const currentUser = (req) => (req.session.user ? { name: req.session.user, csrf: csrfToken(req) } : null);
  const requireLogin = (req, res, next) => (req.session.user ? next() : res.redirect(303, '/login'));

  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.get('/version', (req, res) => res.json(releaseInfo()));

  app.get('/', (req, res) => {
    res.send(page('Home', `<h1>Portale opere e associati</h1>
<p>Consultazione delle opere tutelate e dei diritti maturati. Ambiente di prova con dati sintetici.</p>`, currentUser(req)));
  });

  app.get('/login', (req, res) => {
    const err = req.query.errore ? '<p class="error">Credenziali non valide.</p>' : '';
    res.send(page('Accedi', `<h1>Accedi</h1>${err}
<form method="post" action="/login">
<input type="hidden" name="_csrf" value="${esc(csrfToken(req))}">
<label>Utente <input name="username" autocomplete="username" required maxlength="32"></label>
<label>Password <input name="password" type="password" autocomplete="current-password" required maxlength="128"></label>
<button type="submit">Accedi</button></form>`, null));
  });

  app.post('/login', (req, res, next) => {
    const { username, password } = req.body;
    const ok = username === config.demoUser && verifyPassword(password, config.demoPasswordHash);
    if (!ok) return res.redirect(303, '/login?errore=1');
    // Nuovo identificativo di sessione dopo il login (contro la fixation).
    req.session.regenerate((e) => {
      if (e) return next(e);
      req.session.user = config.demoUser;
      csrfToken(req);
      res.redirect(303, '/opere');
    });
  });

  app.post('/logout', (req, res, next) => {
    req.session.destroy((e) => {
      if (e) return next(e);
      res.clearCookie('portale.sid');
      res.redirect(303, '/');
    });
  });

  app.get('/opere', requireLogin, (req, res) => {
    const q = String(req.query.q || '').slice(0, 60).toLowerCase();
    const rows = opere.filter((o) => !q || o.titolo.toLowerCase().includes(q))
      .map((o) => `<tr><td><a href="/opere/${esc(o.codice)}">${esc(o.codice)}</a></td><td>${esc(o.titolo)}</td>
<td>${esc(o.tipologia)}</td><td>${esc(o.anno)}</td><td class="num">${esc(o.diritti)}</td></tr>`).join('');
    res.send(page('Opere', `<h1>Opere</h1>
<form method="get" action="/opere"><label>Cerca titolo <input name="q" value="${esc(q)}" maxlength="60"></label>
<button type="submit">Cerca</button></form>
<table><thead><tr><th>Codice</th><th>Titolo</th><th>Tipologia</th><th>Anno</th><th>Diritti (EUR)</th></tr></thead>
<tbody>${rows}</tbody></table>`, currentUser(req)));
  });

  app.get('/opere/:codice', requireLogin, (req, res) => {
    const o = opere.find((x) => x.codice === req.params.codice);
    if (!o) return res.status(404).send(page('Non trovata', '<h1>Opera non trovata</h1>', currentUser(req)));
    const a = associati.find((x) => x.codice === o.associato);
    res.send(page(o.titolo, `<h1>${esc(o.titolo)}</h1><dl>
<dt>Codice</dt><dd>${esc(o.codice)}</dd><dt>Tipologia</dt><dd>${esc(o.tipologia)}</dd>
<dt>Anno</dt><dd>${esc(o.anno)}</dd><dt>Titolare</dt><dd>${esc(a ? a.nome : '')}</dd>
<dt>Diritti maturati</dt><dd>${esc(o.diritti)} EUR</dd></dl><p><a href="/opere">Torna all'elenco</a></p>`, currentUser(req)));
  });

  app.get('/api/opere', requireLogin, (req, res) => res.json(opere));

  app.use((req, res) => res.status(404).send(page('Non trovata', '<h1>Pagina non trovata</h1>', currentUser(req))));
  // Errori: nessun dettaglio tecnico verso il client.
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    console.error(err);
    res.status(500).send(page('Errore', '<h1>Errore interno</h1>', null));
  });
  return app;
}

module.exports = { createApp, verifyPassword };
