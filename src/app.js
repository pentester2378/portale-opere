'use strict';
// Portale opere e associati: applicazione Express (capitolo 15).
// CP1-AUTH: login e logout, sessioni su PostgreSQL, ruoli admin e user.
// CP1-CRUD: API JSON per tipologie, associati e opere (src/api.js).
// CP1-UI: pagine di opere e audit (src/pagine.js).
// Pagine EJS con escaping automatico (<%= %>); nessun HTML costruito a mano nel codice.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const { rateLimit } = require('express-rate-limit');
const { authenticate, findActiveUser, audit } = require('./auth');
const { createApi } = require('./api');
const { createPagine } = require('./pagine');
const pkg = require('../package.json');

const SESSION_COOKIE = 'portale.sid';
const SESSION_TTL_MS = 30 * 60 * 1000;
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Errore verso il client: JSON per le API, pagina EJS per il resto.
function rispondiErrore(req, res, status, titolo, messaggio) {
  if (req.path.startsWith('/api/')) return res.status(status).json({ errore: messaggio });
  return res.status(status).render('errore', { titolo, messaggio });
}

// Identita' della release (APP09): file JSON scritto dalla build, indicato da config.releaseFile
// (predefinito release.json nella radice). Senza file vale package.json con commit "sviluppo".
// Un file presente ma non valido blocca l'avvio: meglio fermarsi che dichiarare un'identita' falsa.
const RELEASE_FILE = path.join(__dirname, '..', 'release.json');
function releaseInfo(file = RELEASE_FILE) {
  if (!fs.existsSync(file)) return { version: pkg.version, commit: 'sviluppo' };
  const info = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof info.version !== 'string' || typeof info.commit !== 'string') {
    throw new Error(`identita' della release non valida in ${file}: servono version e commit`);
  }
  return info;
}

// config: pool (pg.Pool dell'utente applicativo), sessionStore, sessionSecret,
// cookieDomain (vuoto = solo l'host corrente), trustProxy (proxy HTTPS davanti all'app),
// rateLimitMax (richieste al minuto per IP), loginLimitMax (tentativi falliti in 15 minuti per IP),
// releaseFile (identita' della release, vedi releaseInfo).
function createApp(config) {
  const { pool } = config;
  const release = releaseInfo(config.releaseFile);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy || false);
  app.set('views', path.join(__dirname, 'views'));
  app.set('view engine', 'ejs');
  app.locals.release = release;
  app.locals.user = null;
  app.locals.csrf = '';

  // Header di sicurezza su ogni risposta.
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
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

  // Limite di richieste per IP su tutta l'applicazione.
  app.use(rateLimit({
    windowMs: 60 * 1000,
    limit: config.rateLimitMax || 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => rispondiErrore(req, res, 429, 'Troppe richieste', 'Riprova tra un minuto.'),
  }));

  app.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'database non raggiungibile' });
    }
  });
  app.get('/version', (req, res) => res.json(release));
  app.use('/static', express.static(path.join(__dirname, 'public'), { index: false }));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));

  // Sessione: cookie Secure, HttpOnly, SameSite=Strict, Path=/; scade dopo 30 minuti di inattivita' (maxAge).
  // Secure sempre: il cookie si emette solo su HTTPS, diretto o tramite il proxy indicato da trustProxy.
  app.use(session({
    name: SESSION_COOKIE,
    secret: config.sessionSecret,
    store: config.sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      secure: true, httpOnly: true, sameSite: 'strict', path: '/', domain: config.cookieDomain || undefined, maxAge: SESSION_TTL_MS,
    },
  }));

  // Token CSRF per sessione: creato per la pagina di login e per gli utenti autenticati, controllato su
  // ogni richiesta che modifica (POST, PUT, PATCH, DELETE). I form lo inviano nel campo _csrf, le API
  // nell'header X-CSRF-Token (lo restituisce GET /api/sessione).
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.session.csrf && (req.path === '/login' || req.session.userId)) {
      req.session.csrf = crypto.randomBytes(24).toString('hex');
    }
    res.locals.csrf = req.session.csrf || '';
    if (!UNSAFE.has(req.method)) return next();
    const sent = Buffer.from(String(req.get('x-csrf-token') || (req.body && req.body._csrf) || ''));
    const expected = Buffer.from(String(req.session.csrf || ''));
    if (expected.length === 0 || sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
      const messaggio = req.path.startsWith('/api/') ? 'token CSRF mancante o non valido' : 'Ricarica la pagina e riprova.';
      return rispondiErrore(req, res, 403, 'Richiesta non valida', messaggio);
    }
    next();
  });

  // Utente corrente: riletto dal database; se e' stato disattivato la sessione termina.
  app.use(async (req, res, next) => {
    res.locals.user = null;
    if (!req.session.userId) return next();
    const user = await findActiveUser(pool, req.session.userId);
    if (!user) {
      return req.session.destroy((e) => {
        if (e) return next(e);
        if (req.path.startsWith('/api/')) return res.status(401).json({ errore: 'autenticazione richiesta' });
        res.redirect(303, '/login');
      });
    }
    req.user = user;
    res.locals.user = user;
    next();
  });

  const requireRole = (...roles) => (req, res, next) => {
    if (!req.user) return res.redirect(303, '/login');
    if (!roles.includes(req.user.role)) {
      return res.status(403).render('errore', { titolo: 'Accesso negato', messaggio: 'Il tuo ruolo non consente questa pagina.' });
    }
    next();
  };

  app.get('/', (req, res) => res.render('home'));

  app.get('/login', (req, res) => {
    if (req.user) return res.redirect(303, '/');
    res.render('login', { errore: false, username: '' });
  });

  // Tentativi di login falliti: al massimo loginLimitMax ogni 15 minuti per IP.
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.loginLimitMax || 10,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).render('errore', { titolo: 'Troppi tentativi', messaggio: 'Accesso sospeso per 15 minuti.' }),
  });

  app.post('/login', loginLimiter, async (req, res, next) => {
    const user = await authenticate(pool, req.body.username, req.body.password);
    if (!user) {
      return res.status(401).render('login', { errore: true, username: String(req.body.username || '').slice(0, 32) });
    }
    // Nuovo identificativo di sessione e nuovo token CSRF dopo il login (contro la session fixation).
    req.session.regenerate((e) => {
      if (e) return next(e);
      req.session.userId = user.id;
      req.session.csrf = crypto.randomBytes(24).toString('hex');
      req.session.save((e2) => (e2 ? next(e2) : res.redirect(303, '/')));
    });
  });

  app.post('/logout', requireRole('admin', 'user'), async (req, res, next) => {
    await audit(pool, req.user.id, 'logout', req.user.id);
    req.session.destroy((e) => {
      if (e) return next(e);
      res.clearCookie(SESSION_COOKIE, { path: '/', domain: config.cookieDomain || undefined, secure: true, httpOnly: true, sameSite: 'strict' });
      res.redirect(303, '/');
    });
  });

  app.get('/admin/users', requireRole('admin'), async (req, res) => {
    const { rows } = await pool.query(
      'SELECT username, role, active, created_at FROM users ORDER BY username');
    res.render('admin-utenti', { utenti: rows });
  });

  app.use(createPagine(pool, requireRole));
  app.use('/api', createApi(pool));

  app.use((req, res) => res.status(404).render('errore', { titolo: 'Non trovata', messaggio: 'La pagina richiesta non esiste.' }));

  // Errori: nessun dettaglio tecnico verso il client. Se la risposta e' gia' partita (per esempio
  // il salvataggio della sessione fallisce dopo l'invio della pagina) si lascia chiudere a Express:
  // una seconda risposta farebbe terminare il processo.
  app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return next(err);
    res.status(500).render('errore', { titolo: 'Errore interno', messaggio: 'Riprova piu\' tardi.' });
  });
  return app;
}

module.exports = { createApp, SESSION_COOKIE };
