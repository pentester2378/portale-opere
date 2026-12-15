'use strict';
// Scheletro del Portale opere e associati: solo /health e /version.
const http = require('node:http');
const { version } = require('../package.json');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3000;

const server = http.createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'GET' && req.url === '/health') return send(200, { status: 'ok' });
  if (req.method === 'GET' && req.url === '/version') return send(200, { version });
  return send(404, { error: 'not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`portale-opere ${version} in ascolto su http://${HOST}:${PORT}`);
});
