// Pacchetto delle evidenze SAST e sua verifica (CP1-ENFORCE, handoff 6.2 e 7.1).
//
//   node scripts/evidenze.mjs crea --sarif-dir sarif --result sast-result.json \
//        --policy .security/sast-policy.json --out evidence
//   node scripts/evidenze.mjs verifica --dir evidence --policy .security/sast-policy.json
//
// "crea" copia i SARIF e sast-result.json in un pacchetto e scrive evidence-manifest.json con
// identita' della run (repository, workflow, commit, run, tentativo), versione della policy e
// sha256 di ogni file. "verifica" controlla il pacchetto: struttura del manifest, identita' della
// run corrente, file presenti e con l'hash dichiarato, nessun file in piu', un SARIF per ogni
// strumento obbligatorio, coerenza con sast-result.json. Esito PASS o ERROR, mai derogabile.
// L'esito del gate (PASS o FAIL) non conta qui: un FAIL con evidenze integre e' integro.
//
// Il modulo esporta le stesse funzioni per il controller su dast-zap-01, che ripete la verifica
// con il proprio codice: questo job gira sul codice della PR e da solo non basta (handoff 6.2).
// Nessuna dipendenza: solo moduli di Node.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const SCHEMA_VERSION = 1;
export const MANIFEST = 'evidence-manifest.json';
export const WORKFLOW_FILE = '.github/workflows/ci-security.yml';
const MAX_FILE = 20 * 1024 * 1024;
const MAX_FILES = 50;
const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;

// Campi obbligatori del manifest: devono coincidere con "required" in
// schemas/evidence-manifest.schema.json (lo verifica un test).
export const CAMPI_MANIFEST = [
  'schema_version', 'repository', 'workflow_ref', 'event', 'ref', 'evaluated_sha', 'head_sha',
  'pull_request', 'run_id', 'run_attempt', 'policy_version', 'policy_sha256', 'technical_verdict',
  'technical_score', 'created_at', 'files',
];

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Percorso relativo sicuro: niente assoluti, niente "..", solo caratteri semplici.
export function percorsoSicuro(p) {
  return typeof p === 'string' && p.length > 0 && p.length <= 200
    && /^[A-Za-z0-9._/-]+$/.test(p) && !p.startsWith('/')
    && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

function elencaFile(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) throw new Error(`collegamento simbolico non ammesso: ${path.relative(base, full)}`);
    if (e.isDirectory()) out.push(...elencaFile(full, base));
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
    else throw new Error(`tipo di file non ammesso: ${path.relative(base, full)}`);
  }
  return out.sort();
}

// Identita' della run dalle variabili di GitHub Actions.
export function contestoDaAmbiente(env = process.env) {
  const pr = env.PR_NUMBER ? Number(env.PR_NUMBER) : null;
  return {
    repository: env.GITHUB_REPOSITORY,
    workflow_ref: env.GITHUB_WORKFLOW_REF,
    event: env.GITHUB_EVENT_NAME,
    ref: env.GITHUB_REF,
    evaluated_sha: env.GITHUB_SHA,
    head_sha: env.HEAD_SHA || env.GITHUB_SHA,
    pull_request: Number.isInteger(pr) && pr > 0 ? pr : null,
    run_id: env.GITHUB_RUN_ID,
    run_attempt: Number(env.GITHUB_RUN_ATTEMPT),
  };
}

export function creaPacchetto({ sarifDir, resultFile, policyFile, outDir, contesto, adesso = new Date() }) {
  const policyBuf = fs.readFileSync(policyFile);
  const policy = JSON.parse(policyBuf);
  const resultBuf = fs.readFileSync(resultFile);
  const result = JSON.parse(resultBuf);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'sast-result.json'), resultBuf);
  for (const tool of policy.required_tools ?? []) {
    const src = path.join(sarifDir, `sarif-${tool}`);
    let nomi = [];
    try { nomi = fs.readdirSync(src); } catch { continue; } // la verifica registrera' l'assenza come ERROR
    for (const f of nomi.filter((x) => x.endsWith('.sarif'))) {
      const dest = path.join(outDir, 'sarif', `sarif-${tool}`);
      fs.mkdirSync(dest, { recursive: true });
      fs.copyFileSync(path.join(src, f), path.join(dest, f));
    }
  }
  const files = elencaFile(outDir).filter((f) => f !== MANIFEST).map((p) => {
    const buf = fs.readFileSync(path.join(outDir, p));
    return { path: p, bytes: buf.length, sha256: sha256(buf) };
  });
  const manifest = {
    schema_version: SCHEMA_VERSION,
    ...contesto,
    policy_version: policy.version ?? null,
    policy_sha256: sha256(policyBuf),
    technical_verdict: result.verdict,
    technical_score: result.score,
    created_at: adesso.toISOString(),
    files,
  };
  fs.writeFileSync(path.join(outDir, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

// Controlla solo la forma del manifest (stessi vincoli dello schema JSON).
export function controllaManifest(m) {
  const err = [];
  if (m === null || typeof m !== 'object' || Array.isArray(m)) return ['manifest: atteso un oggetto'];
  for (const k of CAMPI_MANIFEST) if (!Object.hasOwn(m, k)) err.push(`manifest: campo mancante ${k}`);
  for (const k of Object.keys(m)) if (!CAMPI_MANIFEST.includes(k)) err.push(`manifest: campo non ammesso ${k.slice(0, 64)}`);
  if (err.length) return err;
  if (m.schema_version !== SCHEMA_VERSION) err.push(`manifest: schema_version ${m.schema_version}, attesa ${SCHEMA_VERSION}`);
  if (typeof m.repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(m.repository)) err.push('manifest: repository non valido');
  if (typeof m.workflow_ref !== 'string' || !m.workflow_ref.startsWith(`${m.repository}/${WORKFLOW_FILE}@`)) err.push('manifest: workflow_ref non e\' ci-security di questo repository');
  for (const k of ['evaluated_sha', 'head_sha']) if (!HEX40.test(m[k] ?? '')) err.push(`manifest: ${k} non e' uno sha completo`);
  if (!['pull_request', 'push', 'workflow_dispatch'].includes(m.event)) err.push('manifest: event non ammesso');
  if (typeof m.ref !== 'string' || !m.ref.startsWith('refs/')) err.push('manifest: ref non valido');
  if (m.pull_request !== null && !(Number.isInteger(m.pull_request) && m.pull_request > 0)) err.push('manifest: pull_request non valido');
  if (m.event === 'pull_request' && m.pull_request === null) err.push('manifest: pull_request mancante per una PR');
  if (typeof m.run_id !== 'string' || !/^[0-9]{1,20}$/.test(m.run_id)) err.push('manifest: run_id non valido');
  if (!Number.isInteger(m.run_attempt) || m.run_attempt < 1) err.push('manifest: run_attempt non valido');
  if (!Number.isInteger(m.policy_version)) err.push('manifest: policy_version non valida');
  if (!HEX64.test(m.policy_sha256 ?? '')) err.push('manifest: policy_sha256 non valido');
  if (!['PASS', 'FAIL', 'ERROR'].includes(m.technical_verdict)) err.push('manifest: technical_verdict non valido');
  if (!Number.isInteger(m.technical_score) || m.technical_score < 0 || m.technical_score > 100) err.push('manifest: technical_score non valido');
  if (typeof m.created_at !== 'string' || Number.isNaN(Date.parse(m.created_at))) err.push('manifest: created_at non valido');
  if (!Array.isArray(m.files) || m.files.length === 0 || m.files.length > MAX_FILES) err.push('manifest: files deve essere una lista da 1 a 50 elementi');
  else {
    for (const f of m.files) {
      if (!f || typeof f !== 'object' || !percorsoSicuro(f.path) || !HEX64.test(f.sha256 ?? '')
        || !Number.isInteger(f.bytes) || f.bytes < 0 || f.bytes > MAX_FILE || Object.keys(f).length !== 3) {
        err.push(`manifest: voce di files non valida ${JSON.stringify(f).slice(0, 120)}`);
      }
    }
  }
  return err;
}

// Verifica completa. atteso: campi che il manifest deve avere (identita' della run corrente
// in CI, oppure quella letta dall'API di GitHub nel controller). policyBuf: policy protetta.
export function verificaPacchetto(dir, { atteso = {}, policyBuf } = {}) {
  const errori = [];
  let testo;
  try { testo = fs.readFileSync(path.join(dir, MANIFEST), 'utf8'); }
  catch { return { esito: 'ERROR', errori: ['pacchetto delle evidenze assente o senza manifest'] }; }
  let m;
  try { m = JSON.parse(testo); } catch (e) { return { esito: 'ERROR', errori: [`manifest illeggibile (${e.message})`] }; }
  errori.push(...controllaManifest(m));
  if (errori.length) return { esito: 'ERROR', errori, manifest: m };

  for (const [k, v] of Object.entries(atteso)) {
    if (v !== undefined && v !== null && m[k] !== v) errori.push(`identita': ${k} = ${String(m[k]).slice(0, 80)}, atteso ${String(v).slice(0, 80)}`);
  }

  let presenti;
  try { presenti = elencaFile(dir).filter((f) => f !== MANIFEST); } catch (e) { errori.push(e.message); presenti = []; }
  const dichiarati = new Map(m.files.map((f) => [f.path, f]));
  for (const p of presenti) if (!dichiarati.has(p)) errori.push(`file non dichiarato nel manifest: ${p.slice(0, 120)}`);
  for (const [p, f] of dichiarati) {
    // Un solo descrittore per controllo e lettura: niente finestra tra le due operazioni
    // (CodeQL js/file-system-race); O_NOFOLLOW rifiuta i collegamenti simbolici.
    let fd;
    try { fd = fs.openSync(path.join(dir, p), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
    catch { errori.push(`file dichiarato ma assente o non leggibile: ${p}`); continue; }
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > MAX_FILE) { errori.push(`file non regolare o troppo grande: ${p}`); continue; }
      const buf = fs.readFileSync(fd);
      if (buf.length !== f.bytes || sha256(buf) !== f.sha256) errori.push(`hash o dimensione diversi dal manifest: ${p}`);
    } finally {
      fs.closeSync(fd);
    }
  }

  if (policyBuf) {
    const policy = JSON.parse(policyBuf);
    if (m.policy_sha256 !== sha256(policyBuf)) errori.push('policy: sha256 diverso dalla policy attesa');
    for (const tool of policy.required_tools ?? []) {
      if (![...dichiarati.keys()].some((p) => p.startsWith(`sarif/sarif-${tool}/`) && p.endsWith('.sarif'))) {
        errori.push(`SARIF mancante per ${tool}`);
      }
    }
  }

  if (!dichiarati.has('sast-result.json')) errori.push('sast-result.json mancante');
  else if (errori.length === 0) {
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(dir, 'sast-result.json'), 'utf8')); } catch { errori.push('sast-result.json illeggibile'); }
    if (r) {
      if (r.verdict !== m.technical_verdict || r.score !== m.technical_score) errori.push('sast-result.json: esito o punteggio diversi dal manifest');
      if (r.policy_sha256 !== m.policy_sha256) errori.push('sast-result.json: policy diversa dal manifest');
      if (r.commit !== m.evaluated_sha) errori.push('sast-result.json: commit diverso dal manifest');
      for (const e of r.evidence ?? []) {
        const f = dichiarati.get(`sarif/sarif-${e.tool}/${e.file}`);
        if (!f || f.sha256 !== e.sha256) errori.push(`sast-result.json: hash del SARIF ${e.tool}/${e.file} diverso dal pacchetto`);
      }
    }
  }
  return { esito: errori.length ? 'ERROR' : 'PASS', errori, manifest: m };
}

// ---- riga di comando ----
function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
}

function main() {
  const cmd = process.argv[2];
  const policyFile = arg('policy', '.security/sast-policy.json');
  if (cmd === 'crea') {
    const m = creaPacchetto({ sarifDir: arg('sarif-dir', 'sarif'), resultFile: arg('result', 'sast-result.json'),
      policyFile, outDir: arg('out', 'evidence'), contesto: contestoDaAmbiente() });
    console.log(`Pacchetto delle evidenze: ${m.files.length} file, esito tecnico ${m.technical_verdict}`);
    for (const f of m.files) console.log(`- ${f.path} sha256:${f.sha256}`);
    return 0;
  }
  if (cmd === 'verifica') {
    const c = contestoDaAmbiente();
    const atteso = { repository: c.repository, workflow_ref: c.workflow_ref, evaluated_sha: c.evaluated_sha,
      head_sha: c.head_sha, run_id: c.run_id, run_attempt: c.run_attempt, event: c.event, pull_request: c.pull_request };
    const { esito, errori, manifest } = verificaPacchetto(arg('dir', 'evidence'), { atteso, policyBuf: fs.readFileSync(policyFile) });
    const righe = [`## Integrita' delle evidenze: ${esito}`, ''];
    if (manifest?.files) righe.push(`File verificati: ${manifest.files.length}; esito tecnico registrato: ${manifest.technical_verdict} (${manifest.technical_score})`, '');
    if (errori.length) righe.push('### Errori (non derogabili)', ...errori.map((e) => `- ${e}`), '');
    console.log(righe.join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, righe.join('\n') + '\n');
    return esito === 'PASS' ? 0 : 1;
  }
  console.error('uso: evidenze.mjs crea|verifica [opzioni]');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { process.exitCode = main(); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; }
}
