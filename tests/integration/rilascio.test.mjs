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
  const s = { check: { 'functional-tests': 'success', 'evidence-integrity': 'success', 'release-policy-gate': 'success' }, slug: 'github-actions', confronto: 'ahead', release: null, issues: [], commenti: [], scritti: [], etichette: [],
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
    if (seg[0] === 'issues' && seg[2] === 'labels') {
      if (m === 'POST') { s.etichette.push(...body.labels); return {}; }
      if (!s.etichette.includes(seg[3])) no();
      s.etichette = s.etichette.filter((x) => x !== seg[3]);
      return {};
    }
    if (seg[0] === 'issues' && seg[2] === 'comments' && m === 'GET') {
      const n = Number(u.searchParams.get('page'));
      return s.scritti.slice((n - 1) * 100, n * 100);
    }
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
function aspetta(g, versione = '1.1.0-demo', inizio = 0) {
  let t = inizio;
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

// ---- accettazione del rischio (ADR-024) ----
const FAIL79 = 'FAIL 79 H1 M0 L1 c=c3dc5d3 a=40018:codice,40014:nome';
const OGGI = Date.parse('2026-12-30T10:00:00Z');
const COMANDO = { versione: '1.1.0-demo', commit: 'c3dc5d3', difetti: '40018:codice, 40014:nome', scadenza: '2027-01-31',
  giustificazione: 'demo su dati sintetici, correzione nella 1.1.1' };
const comando = (cambi = {}, altro = {}) => ({ id: 1, user: { login: policy.approvatore }, created_at: '2026-12-30T09:00:00Z', updated_at: '2026-12-30T09:00:00Z',
  body: ['/accetto-rischio', ...Object.entries({ ...COMANDO, ...cambi }).map(([k, v]) => `${k}: ${v}`)].join('\n'), ...altro });
async function conCommenti(scritti, { esito = FAIL79, state = 'failure', oggi = OGGI } = {}) {
  const g = finto({ stati: [risposta(FAIL79, 'failure')] });
  await aspetta(g, '1.1.0-demo', oggi);
  g.s.scritti = scritti;
  g.s.stati = [risposta(esito, state)];
  return { g, r: await aspetta(g, '1.1.0-demo', oggi) };
}

test('accettazione: FAIL, comando dell\'approvatore, PASS con eccezione, correzione', async () => {
  const { g, r } = await conCommenti([comando()]);
  assert.equal(r.esito, 'PASS_CON_ECCEZIONE');
  assert.equal(r.score, 79, 'il punteggio tecnico non cambia');
  assert.equal(r.accettazione.scadenza, '2027-01-31');
  assert.equal(g.s.statiCommit.at(-1).state, 'success');
  assert.equal(g.s.statiCommit.at(-1).description, 'PASS_CON_ECCEZIONE 79');
  assert.equal(g.s.issues.length, 1);
  assert.equal(g.s.issues[0].state, 'open', 'il difetto c\'e\' ancora');
  assert.match(g.s.issues[0].body, /Rischio accettato/);
  assert.deepEqual(g.s.etichette, ['rischio-accettato']);
  // Commento cancellato: accettazione revocata.
  g.s.scritti = [];
  assert.equal((await aspetta(g, '1.1.0-demo', OGGI)).esito, 'FAIL');
  assert.deepEqual(g.s.etichette, []);
  g.s.stati = [risposta('PASS 99 H0 M0 L1 c=c3dc5d3 a=40014:nome', 'success')];
  assert.equal((await aspetta(g, '1.1.1-demo', OGGI)).esito, 'PASS');
  assert.equal(g.s.issues[0].state, 'closed');
});

test('accettazione: comandi rifiutati, il rilascio resta bloccato', async () => {
  const casi = [
    ['autore', comando({}, { user: { login: 'pentester2378' } }), /solo pentester2378-approver/],
    ['commento modificato', comando({}, { updated_at: '2026-12-30T09:05:00Z' }), /modificato/],
    ['altra versione', comando({ versione: '1.1.1-demo' }), /versione diversa/],
    ['altro commit', comando({ commit: 'fc053ac' }), /commit diverso/],
    ['difetto non elencato', comando({ difetti: '40018:codice' }), /non accettati: 40014:nome/],
    ['parametro diverso', comando({ difetti: '40018:q, 40014:nome' }), /non accettati: 40018:codice/],
    ['oltre 90 giorni', comando({ scadenza: '2027-03-31' }), /oltre 90 giorni/],
    ['scaduta', comando({ scadenza: '2026-12-30' }, { created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z' }), /scaduta/],
    ['data assente', comando({ scadenza: 'AAAA-MM-GG' }), /manca la riga "scadenza/],
    ['motivo breve', comando({ giustificazione: 'ok' }), /troppo breve/],
    ['campo ripetuto', comando({}, { body: `${comando().body}\ncommit: c3dc5d3` }), /commit diverso/],
    ['scadenza ripetuta', comando({}, { body: `${comando().body}\nscadenza: 2027-02-28` }), /una volta sola/],
  ];
  for (const [nome, c, motivo] of casi) {
    const { g, r } = await conCommenti([c]);
    assert.equal(r.esito, 'FAIL', nome);
    assert.equal(r.accettazione, null, nome);
    assert.match(r.rifiuti.join(), motivo, nome);
    assert.equal(g.s.statiCommit.at(-1).state, 'failure', nome);
    assert.deepEqual(g.s.etichette, [], nome);
  }
  const { r } = await conCommenti([comando({}, { body: `Da valutare: ${comando().body}` })]);
  assert.equal(r.esito, 'FAIL');
  assert.deepEqual(r.rifiuti, [], 'un commento normale non e\' un comando');
});

test('accettazione: difetto nuovo, elenco troncato ed errori non si accettano', async () => {
  const nuovo = await conCommenti([comando()], { esito: 'FAIL 59 H2 M0 L1 c=c3dc5d3 a=40012:q,40018:codice,40014:nome' });
  assert.equal(nuovo.r.esito, 'FAIL');
  const troncato = await conCommenti([comando()], { esito: 'FAIL 74 H1 M1 L1 c=c3dc5d3 a=40018:codice,40014:nome' });
  assert.equal(troncato.r.esito, 'FAIL');
  assert.match(troncato.r.rifiuti.join(), /incompleto/);
  assert.doesNotMatch(troncato.g.s.issues[0].body, /accetto-rischio/);
  const errore = await conCommenti([comando()], { esito: 'ERROR versione-diversa', state: 'error' });
  assert.equal(errore.r.esito, 'ERROR');
  assert.equal(errore.g.s.statiCommit.at(-1).state, 'error');
});

test('accettazione: la issue propone il comando, vale l\'ultimo valido, si leggono tutte le pagine', async () => {
  const g = finto({ stati: [risposta(FAIL79, 'failure')] });
  await aspetta(g);
  const proposto = /```\n([\s\S]*?)\n```/.exec(g.s.issues[0].body)[1];
  const daSolo = await conCommenti([comando({}, { body: proposto })]);
  assert.equal(daSolo.r.esito, 'FAIL', 'copiato senza scadenza e motivo non vale');
  const completo = proposto.replace('AAAA-MM-GG', '2027-01-31').replace('giustificazione: ', `giustificazione: ${COMANDO.giustificazione}`);
  assert.equal((await conCommenti([comando({}, { body: completo })])).r.esito, 'PASS_CON_ECCEZIONE');
  const due = await conCommenti([comando(), comando({ scadenza: '2027-02-15' }), comando({ commit: 'fc053ac' })]);
  assert.equal(due.r.accettazione.scadenza, '2027-02-15');
  const altri = Array.from({ length: 100 }, () => ({ user: { login: 'estraneo' }, body: 'nota', created_at: 'x', updated_at: 'x' }));
  assert.equal((await conCommenti([...altri, comando()])).r.esito, 'PASS_CON_ECCEZIONE');
});
