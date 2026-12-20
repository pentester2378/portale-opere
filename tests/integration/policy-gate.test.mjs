// CP1-ENFORCE: release-policy-gate simulato. Decisione, comando dell'approvatore, ticket ed
// eccezioni, con un GitHub finto in memoria e pacchetti di evidenze costruiti dal gate reale.
// Non serve il database ne' la rete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { creaPacchetto } from '../../scripts/evidenze.mjs';
import { leggiComando, decidi, impronta, leggiTicket, estrai } from '../../scripts/policy-gate.mjs';
import { trova, valuta } from '../../scripts/release-policy-gate.mjs';

const RADICE = new URL('../../', import.meta.url).pathname;
const SAST_POLICY = path.join(RADICE, '.security/sast-policy.json');
const sastPolicyBuf = fs.readFileSync(SAST_POLICY);
const policy = JSON.parse(fs.readFileSync(path.join(RADICE, '.security/release-policy.json'), 'utf8'));
const REPO = 'pentester2378/portale-opere';
const ADESSO = new Date('2026-12-20T10:00:00Z');
const BOT = { login: 'github-actions[bot]', type: 'Bot' };
const APPROVATORE = { login: 'pentester2378-approver', type: 'User' };

const HIGH = { tool: 'semgrep', rule: 'tainted-sql-string', level: 'error', file: 'src/archivio.js', line: 40 };
const SEGRETO = { tool: 'gitleaks', rule: 'generic-api-key', level: 'error', file: 'src/config.js', line: 2 };

// Pacchetto come in CI: SARIF di prova, gate reale, scripts/evidenze.mjs.
function pacchetto(run, riscontriSarif = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-'));
  for (const t of ['semgrep', 'codeql', 'gitleaks', 'trivy']) {
    fs.mkdirSync(path.join(tmp, 'sarif', `sarif-${t}`), { recursive: true });
    const results = riscontriSarif.filter((r) => r.tool === t).map((r) => ({ ruleId: r.rule, level: r.level,
      message: { text: 'riscontro di prova' },
      locations: [{ physicalLocation: { artifactLocation: { uri: r.file }, region: { startLine: r.line } } }] }));
    fs.writeFileSync(path.join(tmp, 'sarif', `sarif-${t}`, `${t}.sarif`),
      JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: t, rules: [] } }, results }] }));
  }
  const g = spawnSync(process.execPath, [path.join(RADICE, 'scripts/sast-gate.mjs'), '--sarif-dir', path.join(tmp, 'sarif'),
    '--policy', SAST_POLICY, '--out', path.join(tmp, 'sast-result.json')],
  { env: { PATH: process.env.PATH, GITHUB_SHA: run.merge_sha, GITHUB_RUN_ID: String(run.id), GITHUB_RUN_ATTEMPT: '1' }, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  const out = path.join(tmp, 'evidence');
  creaPacchetto({ sarifDir: path.join(tmp, 'sarif'), resultFile: path.join(tmp, 'sast-result.json'), policyFile: SAST_POLICY, outDir: out,
    contesto: { repository: REPO, workflow_ref: `${REPO}/.github/workflows/ci-security.yml@refs/pull/${run.pr}/merge`, event: 'pull_request',
      ref: `refs/pull/${run.pr}/merge`, evaluated_sha: run.merge_sha, head_sha: run.head_sha, pull_request: run.pr, run_id: String(run.id), run_attempt: 1 } });
  return out;
}

// GitHub finto: solo le chiamate usate dal controller.
function githubFinto() {
  const s = { runs: new Map(), issues: [], commenti: new Map(), checks: [], etichette: new Set(), pulls: new Map(), prComments: [] };
  let n = 100;
  const api = async (method, p, body) => {
    const u = new URL(`https://api.github.com${p}`);
    const seg = u.pathname.split('/').slice(4); // dopo /repos/owner/repo
    if (method === 'GET' && seg[0] === 'actions' && seg[1] === 'runs') return s.runs.get(seg[2]);
    if (method === 'GET' && seg[0] === 'actions' && seg[1] === 'workflows') {
      return { workflow_runs: [...s.runs.values()].filter((r) => r.head_sha === u.searchParams.get('head_sha')) };
    }
    if (method === 'GET' && seg[0] === 'pulls') return s.pulls.get(Number(seg[1]));
    if (method === 'POST' && seg[0] === 'labels') { if (s.etichette.has(body.name)) throw Object.assign(new Error('esiste'), { status: 422 }); s.etichette.add(body.name); return {}; }
    if (method === 'GET' && seg[0] === 'issues' && seg.length === 1) return s.issues.filter((i) => i.labels.some((l) => l.name === u.searchParams.get('labels')));
    if (method === 'POST' && seg[0] === 'issues' && seg.length === 1) {
      const i = { number: ++n, title: body.title, body: body.body, state: 'open', labels: body.labels.map((name) => ({ name })) };
      s.issues.push(i); s.commenti.set(i.number, []); return i;
    }
    if (method === 'PATCH' && seg[0] === 'issues') { const i = s.issues.find((x) => x.number === Number(seg[1])); Object.assign(i, body); return i; }
    if (method === 'POST' && seg[0] === 'issues' && seg[2] === 'labels') {
      const i = s.issues.find((x) => x.number === Number(seg[1])); i.labels.push(...body.labels.map((name) => ({ name }))); return i.labels;
    }
    if (seg[0] === 'issues' && seg[2] === 'comments') {
      const num = Number(seg[1]);
      if (!s.commenti.has(num)) { if (method === 'POST') { s.prComments.push(body.body); return {}; } return []; }
      if (method === 'GET') return s.commenti.get(num);
      const c = { id: ++n, body: body.body, user: BOT, created_at: ADESSO.toISOString() };
      s.commenti.get(num).push(c); return c;
    }
    if (method === 'POST' && seg[0] === 'check-runs') { s.checks.push(body); return { id: ++n }; }
    throw new Error(`chiamata non prevista: ${method} ${p}`);
  };
  return { s, api };
}

function nuovaRun(g, { id, pr = 7, head = 'b'.repeat(40) }) {
  const run = { id, pr, head_sha: head, merge_sha: 'a'.repeat(40) };
  g.s.runs.set(String(id), { id, run_attempt: 1, head_sha: head, event: 'pull_request', path: policy.workflow_evidenze,
    status: 'completed', conclusion: 'success', repository: { full_name: REPO } });
  g.s.pulls.set(pr, { state: 'open', head: { sha: head } });
  return run;
}

const ctxDi = (run) => ({ run_id: String(run.id), head_sha: run.head_sha, pr: run.pr });
const comando = (user, righe) => ({ id: 1, user, created_at: ADESSO.toISOString(), body: ['/accetto-rischio', ...righe].join('\n') });
const ultimoCheck = (g) => g.s.checks.at(-1);

test('comando dell\'approvatore: autore, scadenza e giustificazione', () => {
  const ok = leggiComando(comando(APPROVATORE, ['scadenza: 2027-01-31', 'giustificazione: query solo su dati sintetici, fix nella 1.2.1']), policy, ADESSO);
  assert.deepEqual(ok.errori, []);
  assert.equal(ok.approvatore, 'pentester2378-approver');
  const casi = [
    [comando({ login: 'pentester2378' }, ['scadenza: 2027-01-31', 'giustificazione: motivo abbastanza lungo per passare']), /solo pentester2378-approver/],
    [comando(APPROVATORE, ['giustificazione: motivo abbastanza lungo per passare']), /scadenza/],
    [comando(APPROVATORE, ['scadenza: 2026-12-19', 'giustificazione: motivo abbastanza lungo per passare']), /futura/],
    [comando(APPROVATORE, ['scadenza: 2027-06-30', 'giustificazione: motivo abbastanza lungo per passare']), /oltre 90 giorni/],
    [comando(APPROVATORE, ['scadenza: 2027-02-30', 'giustificazione: motivo abbastanza lungo per passare']), /non valida/],
    [comando(APPROVATORE, ['scadenza: 2027-01-31', 'giustificazione: breve']), /troppo breve/],
  ];
  for (const [c, atteso] of casi) assert.match(leggiComando(c, policy, ADESSO).errori.join(' '), atteso);
  assert.equal(leggiComando({ body: 'ok, lo guardo' }, policy, ADESSO), null);
});

test('decisione: ERROR mai derogabile, segreti mai derogabili, eccezione solo sui riscontri coperti', () => {
  const r = { verdict: 'FAIL', score: 80, findings: [{ tool: 'semgrep', rule: 'x', file: 'a.js', line: 1, severity: 'HIGH' }] };
  const ecc = { impronte: [impronta({ tool: 'semgrep', rule: 'x', file: 'a.js' })], approvatore: 'pentester2378-approver', scadenza: '2027-01-31' };
  assert.equal(decidi({ integrita: { esito: 'ERROR', errori: ['x'] }, result: r, eccezione: ecc }).esito, 'ERROR');
  assert.equal(decidi({ integrita: { esito: 'PASS' }, result: { verdict: 'ERROR', errors: ['x'] }, eccezione: ecc }).esito, 'ERROR');
  assert.equal(decidi({ integrita: { esito: 'PASS' }, result: r, eccezione: null }).esito, 'FAIL');
  assert.equal(decidi({ integrita: { esito: 'PASS' }, result: r, eccezione: ecc }).esito, 'PASS_CON_ECCEZIONE');
  const due = { ...r, findings: [...r.findings, { tool: 'codeql', rule: 'y', file: 'b.js', line: 2, severity: 'HIGH' }] };
  assert.equal(decidi({ integrita: { esito: 'PASS' }, result: due, eccezione: ecc }).esito, 'FAIL');
  const segreto = { ...r, findings: [{ ...r.findings[0], non_waivable: true }] };
  assert.equal(decidi({ integrita: { esito: 'PASS' }, result: segreto, eccezione: ecc }).esito, 'FAIL');
});

test('flusso completo: FAIL con ticket, eccezione dell\'approvatore, PASS con eccezione, correzione e chiusura', async () => {
  const g = githubFinto();
  // 1. PR con un HIGH: FAIL, ticket aperto, commento sulla PR, check rosso.
  const run1 = nuovaRun(g, { id: 501 });
  let esito = await valuta({ ctx: ctxDi(run1), dir: pacchetto(run1, [HIGH]), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'workflow_run', evento: {}, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'FAIL');
  assert.equal(g.s.issues.length, 1);
  const ticket = g.s.issues[0];
  assert.deepEqual(ticket.labels.map((l) => l.name), ['sast-ticket']);
  assert.equal(leggiTicket(ticket.body).riscontri[0].gravita, 'HIGH');
  assert.match(g.s.prComments[0], /Ticket SAST: #101/);
  assert.deepEqual([ultimoCheck(g).name, ultimoCheck(g).conclusion, ultimoCheck(g).head_sha], ['release-policy-gate', 'failure', run1.head_sha]);

  // 2. Un utente qualunque prova ad accettare il rischio: rifiutato, resta FAIL.
  const t = await trova({ nomeEvento: 'issue_comment', evento: { issue: ticket }, repo: REPO, api: g.api, policy });
  assert.deepEqual([t.procedi, t.run_id, t.pr], [true, '501', 7]);
  const intruso = comando({ login: 'pentester2378', type: 'User' }, ['scadenza: 2027-01-31', 'giustificazione: lo accetto io senza approvazione']);
  esito = await valuta({ ctx: t, dir: pacchetto(run1, [HIGH]), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'issue_comment', evento: { issue: ticket, comment: intruso }, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'FAIL');
  assert.match(g.s.commenti.get(101).at(-1).body, /Comando non accettato[\s\S]*solo pentester2378-approver/);

  // 3. L'approvatore accetta il rischio: eccezione registrata, PASS_CON_ECCEZIONE, check verde.
  const ok = comando(APPROVATORE, ['scadenza: 2027-01-31', 'giustificazione: query su dati sintetici, correzione pianificata nella 1.2.1']);
  esito = await valuta({ ctx: t, dir: pacchetto(run1, [HIGH]), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'issue_comment', evento: { issue: ticket, comment: ok }, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'PASS_CON_ECCEZIONE');
  assert.equal(ultimoCheck(g).conclusion, 'success');
  const registrata = estrai('eccezione-json', g.s.commenti.get(101).find((c) => c.body.includes('Eccezione registrata')).body);
  assert.equal(registrata.approvatore, 'pentester2378-approver');
  assert.equal(registrata.criticita, '1 HIGH');
  assert.deepEqual(esito.ticket.eccezione, { approvatore: 'pentester2378-approver', giustificazione: 'query su dati sintetici, correzione pianificata nella 1.2.1',
    scadenza: '2027-01-31', criticita: '1 HIGH', registrata_il: ADESSO.toISOString() });
  assert.match(ticket.body, /Rischio accettato[\s\S]*Approvatore \| pentester2378-approver[\s\S]*Giustificazione \| query su dati sintetici/);
  assert.ok(ticket.labels.some((l) => l.name === 'rischio-accettato'));

  // 4. Nuovo commit con un riscontro in piu': l'eccezione non lo copre, torna FAIL.
  const run2 = nuovaRun(g, { id: 502, head: 'c'.repeat(40) });
  const nuovo = { tool: 'codeql', rule: 'js/sql-injection', level: 'error', file: 'src/api.js', line: 9 };
  esito = await valuta({ ctx: ctxDi(run2), dir: pacchetto(run2, [HIGH, nuovo]), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'workflow_run', evento: {}, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'FAIL');
  assert.match(esito.decisione.motivo, /1 riscontri non coperti/);
  assert.equal(g.s.issues.length, 1, 'stesso ticket aggiornato');

  // 5. Correzione: gate tecnico PASS, ticket chiuso con commento, check verde.
  const run3 = nuovaRun(g, { id: 503, head: 'd'.repeat(40) });
  esito = await valuta({ ctx: ctxDi(run3), dir: pacchetto(run3, []), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'workflow_run', evento: {}, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'PASS');
  assert.equal(ticket.state, 'closed');
  assert.match(g.s.commenti.get(101).at(-1).body, /Risolto al commit/);
  assert.equal(ultimoCheck(g).conclusion, 'success');
});

test('segreti: il comando dell\'approvatore non basta', async () => {
  const g = githubFinto();
  const run = nuovaRun(g, { id: 601, pr: 8 });
  await valuta({ ctx: ctxDi(run), dir: pacchetto(run, [SEGRETO]), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'workflow_run', evento: {}, adesso: ADESSO });
  const ticket = g.s.issues[0];
  const ok = comando(APPROVATORE, ['scadenza: 2027-01-31', 'giustificazione: chiave di prova, verra\' ruotata domani']);
  const esito = await valuta({ ctx: ctxDi(run), dir: pacchetto(run, [SEGRETO]), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'issue_comment', evento: { issue: ticket, comment: ok }, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'FAIL');
  assert.match(g.s.commenti.get(ticket.number).at(-1).body, /segreti \(gitleaks\), non derogabili/);
  assert.equal(ultimoCheck(g).conclusion, 'failure');
});

test('evidenze alterate o di un\'altra run: ERROR e check rosso, anche con eccezione', async () => {
  const g = githubFinto();
  const run = nuovaRun(g, { id: 701, pr: 9 });
  const dir = pacchetto(run, []);
  fs.appendFileSync(path.join(dir, 'sast-result.json'), ' ');
  let esito = await valuta({ ctx: ctxDi(run), dir, repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'workflow_run', evento: {}, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'ERROR');
  assert.equal(ultimoCheck(g).conclusion, 'failure');
  // Pacchetto di un'altra run presentato per questa.
  const altra = nuovaRun(g, { id: 702, pr: 9 });
  esito = await valuta({ ctx: ctxDi(altra), dir: pacchetto(run, []), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'workflow_run', evento: {}, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'ERROR');
  // Pacchetto assente.
  esito = await valuta({ ctx: ctxDi(altra), dir: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-')), 'assente'), repo: REPO, api: g.api, policy, sastPolicyBuf, nomeEvento: 'workflow_run', evento: {}, adesso: ADESSO });
  assert.equal(esito.decisione.esito, 'ERROR');
});

test('trova: solo ci-security, run annullate ignorate, fork rifiutati', async () => {
  const g = githubFinto();
  const base = { id: 9, head_sha: 'e'.repeat(40), conclusion: 'success', path: policy.workflow_evidenze, head_repository: { full_name: REPO }, pull_requests: [{ number: 3 }] };
  assert.deepEqual(await trova({ nomeEvento: 'workflow_run', evento: { workflow_run: base }, repo: REPO, api: g.api, policy }),
    { procedi: true, run_id: '9', head_sha: 'e'.repeat(40), pr: 3 });
  assert.equal((await trova({ nomeEvento: 'workflow_run', evento: { workflow_run: { ...base, path: '.github/workflows/altro.yml' } }, repo: REPO, api: g.api, policy })).procedi, false);
  assert.equal((await trova({ nomeEvento: 'workflow_run', evento: { workflow_run: { ...base, conclusion: 'cancelled' } }, repo: REPO, api: g.api, policy })).procedi, false);
  assert.equal((await trova({ nomeEvento: 'workflow_run', evento: { workflow_run: { ...base, head_repository: { full_name: 'altro/fork' } } }, repo: REPO, api: g.api, policy })).fork, true);
  assert.equal((await trova({ nomeEvento: 'issue_comment', evento: { issue: { body: 'issue qualsiasi' } }, repo: REPO, api: g.api, policy })).procedi, false);
});
