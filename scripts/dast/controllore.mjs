// Controllore DAST di dast-zap-01 (ADR-022). Un ciclo per esecuzione, avviato da un timer.
//
//   node scripts/dast/controllore.mjs
//
// Configurazione e segreti arrivano dall'ambiente (infra/dast-zap-01/dast.env.esempio): li legge
// systemd da file di root, il controllore non apre file di credenziali.
//
// Legge da GitHub le richieste di DAST (deployment dell'ambiente test), solo in uscita (ADR-002).
// Per ognuna: profilo da main, server ammesso in locale, versione e salute dell'app, login,
// scansione ZAP, gate, nuova lettura della versione, risposta. Qualsiasi dubbio da' ERROR, mai PASS.
// Su GitHub va solo una riga di esito: report e registri restano su questa macchina.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { clientGithub } from '../release-policy-gate.mjs';
import { lineaVersione, validaProfilo, leggiEsito } from '../rilascio.mjs';

const RADICE = fileURLToPath(new URL('../../', import.meta.url));
const FINALI = ['success', 'failure', 'error', 'inactive'];
const LIMITE_RICHIESTE_MINIMO = 10000;

export class ErroreDast extends Error {
  constructor(motivo, dettaglio = '') { super(dettaglio || motivo); this.motivo = motivo; }
}

// Richieste valide e ancora senza risposta, dalla piu' vecchia. "interrotta": presa in carico da
// un ciclo precedente che non e' arrivato alla fine (il timer avvia un solo ciclo alla volta).
export async function richiesteInAttesa({ api, repo, policy, adesso = Date.now() }) {
  const tutti = await api('GET', `/repos/${repo}/deployments?environment=${encodeURIComponent(policy.ambiente_test)}&per_page=20`);
  const pronte = [];
  for (const d of tutti.sort((a, b) => a.id - b.id)) {
    if (d.creator?.login !== 'github-actions[bot]') continue;
    if (adesso - Date.parse(d.created_at) > policy.attesa_minuti * 60000) continue;
    const p = typeof d.payload === 'string' ? JSON.parse(d.payload || '{}') : (d.payload ?? {});
    if (p.schema !== 1 || !/^[0-9a-f]{40}$/.test(p.commit ?? '') || d.sha !== p.commit) continue;
    try { lineaVersione(p.versione, policy); } catch { continue; }
    const stati = await api('GET', `/repos/${repo}/deployments/${d.id}/statuses?per_page=100`);
    if (stati.some((s) => FINALI.includes(s.state))) continue;
    pronte.push({ id: d.id, versione: p.versione, commit: p.commit, interrotta: stati.some((s) => s.state === 'in_progress') });
  }
  return pronte;
}

async function leggiApp(base, percorso) {
  let res;
  try { res = await fetch(base + percorso, { redirect: 'manual', signal: AbortSignal.timeout(15000) }); } catch (e) {
    throw new ErroreDast('test-non-raggiungibile', `${percorso}: ${e.cause?.code ?? e.message}`);
  }
  return { status: res.status, headers: res.headers, testo: await res.text() };
}

// L'app installata deve dichiarare proprio la versione e il commit richiesti.
export async function verificaApp(base, { versione, commit }) {
  const salute = await leggiApp(base, '/health');
  if (salute.status !== 200) throw new ErroreDast('app-non-in-salute', `HTTP ${salute.status}`);
  const v = await leggiApp(base, '/version');
  let info = {};
  try { info = JSON.parse(v.testo); } catch { /* resta vuoto: versione diversa */ }
  if (info.version !== versione || info.commit !== commit) {
    throw new ErroreDast('versione-diversa', `su TEST ${String(info.version).slice(0, 30)} ${String(info.commit).slice(0, 7)}`);
  }
  // Con il limite di esercizio ZAP riceverebbe quasi solo 429 e la scansione non varrebbe nulla.
  const limite = Number(/(?:^|;\s*)q=(\d+)/.exec(v.headers.get('ratelimit-policy') ?? '')?.[1] ?? Infinity);
  if (limite < LIMITE_RICHIESTE_MINIMO) throw new ErroreDast('limite-richieste-basso', `RATE_LIMIT_MAX ${limite}`);
}

function esegui(comando, argomenti, { env, registro, minuti, uscita = false, ingresso = null }) {
  return new Promise((ok, ko) => {
    const log = registro ? fs.openSync(registro, 'a', 0o600) : 'ignore';
    const p = spawn(comando, argomenti, { env, stdio: [ingresso === null ? 'ignore' : 'pipe', uscita ? 'pipe' : log, log], timeout: minuti * 60000, killSignal: 'SIGKILL' });
    let testo = '';
    if (ingresso !== null) p.stdin.end(ingresso);
    p.stdout?.on('data', (b) => { testo += b; });
    const chiudi = () => { if (registro) fs.closeSync(log); };
    p.on('error', (e) => { chiudi(); ko(e); });
    p.on('close', (codice) => { chiudi(); ok({ codice, testo }); });
  });
}

export async function accedi(base, { password, registro }) {
  const env = { PATH: process.env.PATH, ZAP_TARGET: base, SEED_PASSWORD_ADMIN: password,
    ...(process.env.NODE_EXTRA_CA_CERTS ? { NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS } : {}) };
  const r = await esegui(process.execPath, [path.join(RADICE, 'scripts/dast/sessione.mjs')], { env, registro, minuti: 1, uscita: true });
  const m = /^([A-Za-z0-9%._-]{20,200}) ([0-9a-f]{48})\n$/.exec(r.testo);
  if (r.codice !== 0 || !m) throw new ErroreDast('accesso-non-riuscito');
  return { sid: m[1], csrf: m[2] };
}

async function sessioneValida(base, profilo, { sid }) {
  const res = await fetch(base + profilo.autenticazione.verifica, { redirect: 'manual', signal: AbortSignal.timeout(15000),
    headers: { cookie: `portale.sid=${sid}` } });
  return res.status === 200;
}

// Una scansione precedente lascia dati di prova: ZAP li scambia per differenze di comportamento e
// segnala SQL injection che non esistono. Il database di TEST va ripristinato prima di ogni DAST.
export async function verificaDati(base, profilo, { sid }) {
  const { percorso, totale } = profilo.dati_iniziali;
  const res = await fetch(base + percorso, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { cookie: `portale.sid=${sid}` } });
  let trovati = null;
  try { trovati = JSON.parse(await res.text()).length ?? null; } catch { /* resta null */ }
  if (res.status !== 200 || trovati !== totale) throw new ErroreDast('dati-da-ripristinare', `${percorso}: ${trovati} invece di ${totale}`);
}

// Il registro di ZAP riporta le regole del replacer: cookie e token vanno tolti.
function oscura(file, valori) {
  let fd;
  try { fd = fs.openSync(file, 'r+'); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  try {
    let t = fs.readFileSync(fd, 'utf8');
    for (const v of valori) t = t.replaceAll(v, '[oscurato]');
    fs.ftruncateSync(fd, 0);
    fs.writeSync(fd, t, 0);
  } finally { fs.closeSync(fd); }
}

export function generaPiano(modello, valori) {
  let t = modello;
  for (const [k, v] of Object.entries(valori)) t = t.replaceAll(`\${${k}}`, v);
  if (/\$\{ZAP_/.test(t)) throw new ErroreDast('piano-incompleto');
  return t;
}

export async function scansionaConZap({ config, base, sessione, openapi, cartella }) {
  const lavoro = path.join(cartella, 'zap');
  fs.mkdirSync(lavoro, { mode: 0o700 });
  fs.writeFileSync(path.join(lavoro, 'openapi.json'), openapi, { mode: 0o600 });
  const piano = path.join(lavoro, 'piano.yaml');
  const modello = fs.readFileSync(path.join(RADICE, 'dast/zap-plan.yaml'), 'utf8');
  fs.writeFileSync(piano, generaPiano(modello, { ZAP_TARGET: base, ZAP_SID: sessione.sid, ZAP_CSRF: sessione.csrf, ZAP_LAVORO: lavoro }), { mode: 0o600 });
  const casa = path.join(lavoro, 'casa');
  try {
    const { codice } = await esegui(config.zap, ['-cmd', '-dir', casa, '-autorun', piano], {
      env: { PATH: process.env.PATH, HOME: lavoro, ...(process.env.JAVA_HOME ? { JAVA_HOME: process.env.JAVA_HOME } : {}) },
      registro: path.join(cartella, 'zap.log'), minuti: config.minuti_scansione });
    // Con failOnWarning ZAP esce con un codice diverso da 0 se il piano si e' fermato.
    if (codice !== 0) throw new ErroreDast('scansione-non-completata', `codice ${codice}`);
    return path.join(lavoro, 'zap-report.json');
  } finally {
    // Cookie e token stanno nel piano e nella sessione di ZAP: si cancellano sempre.
    fs.rmSync(piano, { force: true });
    fs.rmSync(casa, { recursive: true, force: true });
    for (const f of [path.join(cartella, 'zap.log'), path.join(lavoro, 'zap-report.json'), path.join(lavoro, 'zap-report.html')]) {
      oscura(f, [sessione.sid, sessione.csrf]);
    }
  }
}

async function riduciReport({ report, cartella, commit, base, policy }) {
  const r = await esegui(process.execPath, [path.join(RADICE, 'scripts/dast/esito.mjs'), report, path.join(cartella, 'esito.json'), commit, base],
    { env: { PATH: process.env.PATH }, registro: path.join(cartella, 'esito.log'), minuti: 1, uscita: true, ingresso: JSON.stringify(policy) });
  if (r.codice === 3) throw new ErroreDast('server-assente-nel-report');
  if (r.codice !== 0) throw new ErroreDast('report-non-leggibile');
  const riga = r.testo.trimEnd();
  const state = riga.startsWith('PASS ') ? 'success' : 'failure';
  // Stesse regole di GitHub: una riga che GitHub rifiuterebbe non parte.
  const letto = leggiEsito({ state, description: riga }, { commit, policy });
  if (letto.esito === 'ERROR') throw new ErroreDast(letto.motivo);
  return { riga, state, esito: letto.esito };
}

async function contenuto(api, repo, file, ref) {
  const r = await api('GET', `/repos/${repo}/contents/${file}?ref=${ref}`);
  return Buffer.from(r.content, 'base64').toString('utf8');
}

export async function esegui1({ api, config, policy, richiesta, scansiona = scansionaConZap, stampa = console.log }) {
  const repo = config.repository;
  const { id, versione, commit } = richiesta;
  const stato = (state, description) => api('POST', `/repos/${repo}/deployments/${id}/statuses`, { state, description, auto_inactive: false });
  stampa(`richiesta ${id}: versione ${versione}, commit ${commit.slice(0, 7)}`);
  try {
    if (richiesta.interrotta) throw new ErroreDast('scansione-interrotta');
    await stato('in_progress', 'scansione in corso su dast-zap-01');
    const profilo = JSON.parse(await contenuto(api, repo, '.security/dast-target.json', 'main'));
    const errori = validaProfilo(profilo);
    if (errori.length) throw new ErroreDast('profilo-non-valido', errori.join('; '));
    const url = new URL(profilo.target);
    if (!config.server_ammessi.includes(url.host)) throw new ErroreDast('server-non-ammesso', url.host);
    const base = url.origin;
    await verificaApp(base, richiesta);
    stampa(`server ${url.host}: versione e salute verificate`);
    const cartella = path.join(config.archivio, `${id}-${versione}`);
    fs.mkdirSync(cartella, { recursive: true, mode: 0o700 });
    const password = config.password[profilo.autenticazione.credenziale];
    if (!password) throw new ErroreDast('credenziale-assente');
    const sessione = await accedi(base, { password, registro: path.join(cartella, 'accesso.log') });
    stampa(`accesso riuscito come ${profilo.autenticazione.utente}`);
    await verificaDati(base, profilo, sessione);
    const openapi = await contenuto(api, repo, 'openapi.json', commit);
    const report = await scansiona({ config, base, sessione, openapi, cartella });
    // La scansione vale solo se versione e sessione sono rimaste le stesse fino alla fine.
    await verificaApp(base, richiesta);
    if (!await sessioneValida(base, profilo, sessione)) throw new ErroreDast('sessione-persa');
    const r = await riduciReport({ report, cartella, commit, base, policy });
    await stato(r.state, r.riga);
    stampa(`esito: ${r.riga}`);
    return r.esito;
  } catch (e) {
    const motivo = e instanceof ErroreDast ? e.motivo : 'errore-interno';
    stampa(`esito: ERROR ${motivo}${e.message === motivo ? '' : ` (${e.message})`}`);
    await stato('error', `ERROR ${motivo}`);
    return 'ERROR';
  }
}

export function leggiAmbiente(env) {
  const serve = (n) => { if (!env[n]) throw new Error(`configurazione mancante: ${n}`); return env[n]; };
  // Credenziale "zap-test" del profilo: variabile DAST_CREDENZIALE_ZAP_TEST.
  const password = Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('DAST_CREDENZIALE_'))
    .map(([k, v]) => [k.slice('DAST_CREDENZIALE_'.length).toLowerCase().replaceAll('_', '-'), v]));
  return { repository: serve('DAST_REPOSITORY'), server_ammessi: serve('DAST_SERVER_AMMESSI').split(',').map((s) => s.trim()),
    archivio: serve('DAST_ARCHIVIO'), zap: serve('DAST_ZAP'), minuti_scansione: Number(env.DAST_MINUTI_SCANSIONE || 45),
    token: serve('DAST_GITHUB_TOKEN'), api_github: env.DAST_API_GITHUB || undefined, password };
}

async function main() {
  const config = leggiAmbiente(process.env);
  const api = clientGithub(config.token, config.api_github);
  const policy = JSON.parse(await contenuto(api, config.repository, '.security/rilascio-policy.json', 'main'));
  const richieste = await richiesteInAttesa({ api, repo: config.repository, policy });
  if (!richieste.length) console.log('nessuna richiesta in attesa');
  for (const richiesta of richieste) await esegui1({ api, config, policy, richiesta });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((c) => { process.exitCode = c; }, (e) => { console.error(`ERROR: ${e.message}`); process.exitCode = 1; });
}
