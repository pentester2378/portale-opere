// ADR-022: rilascio con DAST su TEST. Versioni, controlli sul commit, richiesta, risposta di
// dast-zap-01, issue. GitHub finto in memoria: non servono database ne' rete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lineaVersione, validaProfilo, prepara, richiedi, attendi, leggiEsito, controllaAmbiente } from '../../scripts/rilascio.mjs';

const leggi = (f) => JSON.parse(fs.readFileSync(new URL(`../../.security/${f}`, import.meta.url), 'utf8'));
const policy = leggi('rilascio-policy.json');
const profilo = leggi('dast-target.json');
const mitigazioni = leggi('dast-mitigazioni.json');
const REPO = 'pentester2378/portale-opere';
const C = 'c3dc5d3'.padEnd(40, '0');
const BOT = { login: 'github-actions[bot]' };

function finto(cambi = {}) {
  const s = { check: { 'functional-tests': 'success', 'evidence-integrity': 'success', 'release-policy-gate': 'success' }, slug: 'github-actions', confronto: 'ahead', release: null, issues: [], commenti: [],
    deployment: null, stati: [], statiCommit: [],
    env: { can_admins_bypass: false, protection_rules: [{ type: 'required_reviewers', prevent_self_review: true, reviewers: [{ reviewer: { login: policy.approvatore } }] }] }, ...cambi };
  const no = () => { throw Object.assign(new Error('assente'), { status: 404 }); };
  const api = async (m, p, body) => {
    const u = new URL(`https://api.github.com${p}`);
    const seg = u.pathname.split('/').slice(4);
    if (seg[0] === 'commits' && seg[2] === 'check-runs') {
      const n = u.searchParams.get('check_name');
      return { check_runs: s.check[n] ? [{ id: 1, conclusion: s.check[n], app: { slug: s.slug } }] : [] };
    }
    if (seg[0] === 'commits') return { sha: C };
    if (seg[0] === 'compare') return { status: s.confronto };
    if (seg[0] === 'releases') return s.release ?? no();
    if (seg[0] === 'environments') return s.env ?? no();
    if (seg[0] === 'deployments' && seg[2] === 'statuses') {
      if (m === 'GET') return s.stati;
      s.stati.push({ id: s.stati.length + 1, creator: BOT, ...body });
      return {};
    }
    if (seg[0] === 'deployments') { s.deployment = body; return { id: 7 }; }
    if (seg[0] === 'statuses') { s.statiCommit.push({ sha: seg[1], ...body }); return {}; }
    if (seg[0] === 'labels') return {};
    if (seg[0] === 'issues' && seg[2] === 'comments') { s.commenti.push(body.body); return {}; }
    if (seg[0] === 'issues' && m === 'GET') return s.issues.filter((i) => i.state === 'open');
    if (seg[0] === 'issues' && m === 'POST') { const i = { number: s.issues.length + 1, state: 'open', user: BOT, ...body }; s.issues.push(i); return i; }
    if (seg[0] === 'issues' && m === 'PATCH') { Object.assign(s.issues[Number(seg[1]) - 1], body); return {}; }
    throw new Error(`chiamata non prevista: ${m} ${p}`);
  };
  return { s, api };
}
const RELEASE = (v) => ({ draft: false, assets: [`portale-opere-${v}.tar.gz`, `portale-opere-${v}.tar.gz.sha256`, 'manifest.json'].map((name) => ({ name })) });
const risposta = (description, state, login = 'pentester2378', id = 10) => ({ id, state, description, creator: { login } });
function aspetta(g, versione = '1.1.0-demo') {
  let t = 0;
  return attendi({ api: g.api, repo: REPO, policy, mitigazioni, versione, commit: C, deployment: 7, urlRun: 'https://github.com/x', pausa: async (ms) => { t += ms; }, adesso: () => t });
}

test('versione: il suffisso stabilisce il ramo', () => {
  assert.deepEqual(lineaVersione('1.0.0', policy), { linea: 'stabile', ramo: 'main', tag: 'v1.0.0', prerelease: false });
  assert.equal(lineaVersione('1.1.0-demo', policy).ramo, 'demo/blind-sqli');
  for (const v of ['', '1.0', '1.0.0-beta', '1.0.0;id', '../1.0.0', undefined]) assert.throws(() => lineaVersione(v, policy));
});

test('profilo DAST: valido quello del repository, rifiutati IP, HTTP, percorsi e segreti', () => {
  assert.deepEqual(validaProfilo(profilo), []);
  for (const target of ['http://srvdebian-test', 'https://192.0.2.1', 'https://u:p@srvdebian-test', 'https://srvdebian-test/x', 'x']) {
    assert.notEqual(validaProfilo({ ...profilo, target }).length, 0, target);
  }
  assert.notEqual(validaProfilo({ ...profilo, ambiente: 'PROD' }).length, 0);
  assert.notEqual(validaProfilo({ ...profilo, autenticazione: { ...profilo.autenticazione, password: 'x' } }).length, 0);
});

test('prepara: ramo, check e release immutabile', async () => {
  const a = { repo: REPO, policy, versione: '1.0.0', riferimento: 'main' };
  assert.equal((await prepara({ ...a, api: finto().api })).commit, C);
  await assert.rejects(prepara({ ...a, api: finto({ confronto: 'diverged' }).api }), /non e' su main/);
  await assert.rejects(prepara({ ...a, riferimento: 'demo/blind-sqli', api: finto().api }), /commit non valido/);
  await assert.rejects(prepara({ ...a, api: finto({ release: RELEASE('1.0.0') }).api }), /gia' esistente/);
  await assert.rejects(prepara({ ...a, api: finto({ check: { 'functional-tests': 'success', 'evidence-integrity': 'success', 'release-policy-gate': 'failure' } }).api }), /release-policy-gate: failure/);
  await assert.rejects(prepara({ ...a, api: finto({ slug: 'altra-app' }).api }), /assente/);
});

test('ambiente: senza approvatore, con autoapprovazione o bypass non si procede', async () => {
  const ok = finto().s.env;
  const prova = (env) => controllaAmbiente({ api: finto({ env }).api, repo: REPO, policy });
  await prova(ok);
  await assert.rejects(prova(null), /assente/);
  await assert.rejects(prova({ ...ok, protection_rules: [] }), /approvatore/);
  await assert.rejects(prova({ ...ok, protection_rules: [{ ...ok.protection_rules[0], prevent_self_review: false }] }), /autoapprovazione/);
  await assert.rejects(prova({ ...ok, can_admins_bypass: true }), /bypass/);
});

test('richiedi: deployment con versione, commit e run', async () => {
  const g = finto({ release: RELEASE('1.1.0-demo') });
  const r = await richiedi({ api: g.api, repo: REPO, policy, profilo, versione: '1.1.0-demo', runId: 42 });
  assert.equal(r.deployment, 7);
  assert.equal(g.s.deployment.environment, 'test');
  assert.deepEqual(g.s.deployment.payload, { schema: 1, versione: '1.1.0-demo', commit: C, run_id: '42' });
  const senza = finto({ release: { ...RELEASE('1.1.0-demo'), assets: [] } });
  await assert.rejects(richiedi({ api: senza.api, repo: REPO, policy, profilo, versione: '1.1.0-demo', runId: 42 }), /senza portale-opere/);
  assert.equal(senza.s.deployment, null);
});

test('FAIL: issue con correzione, stato rosso, poi PASS che la chiude', async () => {
  const g = finto({ stati: [risposta('FAIL 79 H1 M0 L1 c=c3dc5d3 a=40018:codice,40014:titolo', 'failure')] });
  const r = await aspetta(g);
  assert.equal(r.esito, 'FAIL');
  assert.equal(g.s.statiCommit[0].state, 'failure');
  assert.equal(g.s.issues.length, 1);
  assert.match(g.s.issues[0].body, /SQL Injection \| 40018 \| `codice`/);
  assert.match(g.s.issues[0].body, /USING/);
  g.s.stati = [risposta('PASS 99 H0 M0 L1 c=c3dc5d3 a=40014:titolo', 'success')];
  assert.equal((await aspetta(g, '1.0.0')).esito, 'PASS');
  assert.equal(g.s.issues[0].state, 'open', 'un\'altra linea di rilascio non chiude la issue');
  assert.equal((await aspetta(g, '1.1.1-demo')).esito, 'PASS');
  assert.equal(g.s.issues[0].state, 'closed');
});

test('risposta: punteggio ricalcolato, commit e formato verificati', () => {
  const e = (d, state) => leggiEsito({ description: d, state }, { commit: C, policy });
  assert.equal(e('PASS 99 H0 M0 L1 c=c3dc5d3', 'success').esito, 'PASS');
  assert.equal(e('PASS 99 H1 M0 L1 c=c3dc5d3', 'success').motivo, 'risposta-incoerente');
  assert.equal(e('PASS 79 H1 M0 L1 c=c3dc5d3', 'success').motivo, 'risposta-incoerente');
  assert.equal(e('FAIL 79 H1 M0 L1 c=c3dc5d3', 'success').motivo, 'risposta-incoerente');
  assert.equal(e('PASS 99 H0 M0 L1 c=fc053ac', 'success').motivo, 'commit-diverso');
  assert.equal(e('PASS 99 H0 M0 L1 c=c3dc5d3 a=1:<img>', 'success').motivo, 'risposta-non-leggibile');
  assert.equal(e('ERROR versione-diversa', 'error').motivo, 'versione-diversa');
  assert.equal(e(null, 'success').esito, 'ERROR');
});

test('attesa: autori non ammessi ignorati, primo esito definitivo, scadenza senza risposta', async () => {
  const g = finto({ stati: [risposta('PASS 100 H0 M0 L0 c=c3dc5d3', 'success', 'estraneo')] });
  const r = await aspetta(g);
  assert.equal(r.motivo, 'nessuna-risposta');
  assert.equal(g.s.stati.at(-1).state, 'inactive');
  assert.equal(g.s.statiCommit[0].state, 'error');
  assert.equal(g.s.issues.length, 0);
  const due = finto({ stati: [risposta('PASS 100 H0 M0 L0 c=c3dc5d3', 'success', 'pentester2378', 12), risposta('FAIL 80 H1 M0 L0 c=c3dc5d3 a=40018:codice', 'failure', 'pentester2378', 11)] });
  assert.equal((await aspetta(due)).esito, 'FAIL');
});
