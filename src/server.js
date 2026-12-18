'use strict';
// Avvio del Portale: configurazione dall'ambiente, validata prima di aprire la porta.
const { Pool } = require('pg');
const { createApp } = require('./app');
const { PgSessionStore } = require('./session-store');

function required(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`configurazione mancante: ${name}`);
    process.exit(1);
  }
  return v;
}

const sessionSecret = required('SESSION_SECRET');
if (sessionSecret.length < 32) {
  console.error('SESSION_SECRET troppo corto (minimo 32 caratteri)');
  process.exit(1);
}

// Connessione con l'utente applicativo (solo DML), mai con l'utente delle migration.
const pool = new Pool({
  host: required('PGHOST'),
  port: Number(required('PGPORT')),
  database: required('PGDATABASE'),
  user: required('PGUSER_APP'),
  password: required('PGPASSWORD_APP'),
  max: 10,
  connectionTimeoutMillis: 5000,
  application_name: 'portale-opere',
});
const sessionStore = new PgSessionStore(pool);

// TRUST_PROXY: numero di proxy fidati (es. 1) o elenco di indirizzi (es. loopback); vuoto = nessuno.
const trustProxyEnv = process.env.TRUST_PROXY || '';
const trustProxy = /^\d+$/.test(trustProxyEnv) ? Number(trustProxyEnv) : (trustProxyEnv || false);

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const app = createApp({
  pool,
  sessionStore,
  sessionSecret,
  cookieDomain: process.env.COOKIE_DOMAIN || '',
  trustProxy,
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 300),
  loginLimitMax: Number(process.env.LOGIN_LIMIT_MAX || 10),
  releaseFile: process.env.RELEASE_FILE || undefined,
});

const server = app.listen(port, host, () => {
  console.log(`portale-opere in ascolto su ${host}:${port}`);
});
const stop = () => {
  sessionStore.close();
  server.close(() => pool.end().then(() => process.exit(0)));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
