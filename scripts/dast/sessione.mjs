// Sessione autenticata per ZAP (demo DAST): login come admin sintetico sull'app avviata nel
// runner. Stampa su stdout una riga "<cookie> <csrf>", che il workflow cattura, maschera e
// passa a ZAP: lo script non scrive file con dati ricevuti dalla rete (CodeQL js/http-to-file-access).
// ZAP li aggiunge a ogni richiesta con il job replacer del piano (dast/zap-plan.yaml).
// L'app emette il cookie solo dietro HTTPS: la richiesta si presenta come un proxy TLS
// (X-Forwarded-Proto), come fara' Nginx su TEST.
const BASE = process.env.ZAP_TARGET || 'http://127.0.0.1:3000';
const UTENTE = 'admin.demo';
const PASSWORD = process.env.SEED_PASSWORD_ADMIN;
const COOKIE = 'portale.sid';

let sid = '';
async function richiesta(percorso, opzioni = {}) {
  const headers = { 'x-forwarded-proto': 'https', ...(sid ? { cookie: `${COOKIE}=${sid}` } : {}), ...(opzioni.headers ?? {}) };
  const res = await fetch(BASE + percorso, { ...opzioni, headers, redirect: 'manual' });
  const set = res.headers.get('set-cookie');
  if (set?.startsWith(`${COOKIE}=`)) sid = set.slice(COOKIE.length + 1).split(';')[0];
  return { status: res.status, testo: await res.text() };
}

if (!PASSWORD) throw new Error('SEED_PASSWORD_ADMIN mancante');
const login = await richiesta('/login');
const csrfLogin = login.testo.match(/name="_csrf" value="([0-9a-f]{48})"/)?.[1];
if (!csrfLogin) throw new Error('token CSRF del login non trovato');
const r = await richiesta('/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ _csrf: csrfLogin, username: UTENTE, password: PASSWORD }).toString() });
if (r.status !== 303) throw new Error(`login non riuscito: HTTP ${r.status}`);
const s = await richiesta('/api/sessione');
if (s.status !== 200) throw new Error(`sessione non valida: HTTP ${s.status}`);
const { csrf, username, ruolo } = JSON.parse(s.testo);
// Formati attesi: identificativo firmato di express-session e token esadecimale di 48 caratteri.
if (!/^[A-Za-z0-9%._-]{20,200}$/.test(sid) || !/^[0-9a-f]{48}$/.test(csrf)) throw new Error('cookie o token CSRF in formato inatteso');
if (username !== UTENTE || ruolo !== 'admin') throw new Error(`sessione inattesa: ${username} (${ruolo})`);
process.stdout.write(`${sid} ${csrf}\n`);
console.error(`Sessione per ZAP pronta: ${username} (${ruolo})`);
