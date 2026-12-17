'use strict';
// Avvio controllato: la configurazione arriva dall'ambiente e viene validata prima di aprire la porta.
const { createApp } = require('./app');

function required(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`configurazione mancante: ${name}`);
    process.exit(1);
  }
  return v;
}

const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3000),
  sessionSecret: required('SESSION_SECRET'),
  demoUser: required('DEMO_USER'),
  demoPasswordHash: required('DEMO_PASSWORD_HASH'),
  secureCookies: process.env.SECURE_COOKIES === 'true',
};
if (config.sessionSecret.length < 32) {
  console.error('SESSION_SECRET troppo corto (minimo 32 caratteri)');
  process.exit(1);
}

const server = createApp(config).listen(config.port, config.host, () => {
  console.log(`portale-opere in ascolto su ${config.host}:${config.port}`);
});
const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
