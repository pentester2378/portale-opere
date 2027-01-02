// ADR-025: tracciamento dei gate su Jira. GitHub e Jira finti in memoria, dati sintetici: non
// servono database, rete ne' token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { clientJira, esitoErrore, leggiConfigurazione, leggiIssueDast, scegliTipo, sincronizza, soloTesto, tipiTicket } from '../../scripts/jira.mjs';
import { corpoIssue } from '../../scripts/rilascio.mjs';
import { corpoTicket } from '../../scripts/policy-gate.mjs';

const leggi = (f) => JSON.parse(fs.readFileSync(new URL(`../../.security/${f}`, import.meta.url), 'utf8'));
const jp = leggi('jira-policy.json');
const rp = leggi('rilascio-policy.json');
const sp = leggi('release-policy.json');
const mitigazioni = leggi('dast-mitigazioni.json');
const REPO = 'pentester2378/portale-opere';
const SITO = 'https://esempio.atlassian.net';
const BOT = { login: 'github-actions[bot]' };
const DOPO = '2027-01-05T10:00:00Z';
const PRIMA = '2026-12-24T10:00:00Z';
const ACC = { autore: 'pentester2378-approver', scadenza: '2027-02-28', giustificazione: 'Solo dati sintetici, correzione pianificata' };
const FAIL = { score: 79, counts: { High: 1, Medium: 0, Low: 1 }, alert: [{ regola: '40018', parametro: 'codice' }, { regola: '40014', parametro: 'nome' }] };

const issueDast = (numero, versione, { accettazione = null, state = 'open', ...altro } = {}) => ({ number: numero, state, user: BOT, created_at: DOPO,
  title: `DAST ${accettazione ? 'PASS_CON_ECCEZIONE' : 'FAIL'} 79 · ${versione} · High 1, Medium 0, Low 1`,
  body: corpoIssue({ r: { ...FAIL, accettazione }, versione, commit: 'a'.repeat(40), linea: 'demo', policy: rp, mitigazioni, urlRun: `https://github.com/${REPO}/actions/runs/1` }), etichetta: rp.etichetta_ticket, ...altro });
const issueSast = (numero, { eccezione = null, state = 'open' } = {}) => ({ number: numero, state, user: BOT, created_at: DOPO, title: 'SAST FAIL', etichetta: sp.etichetta_ticket,
  body: corpoTicket({ schema_version: 1, tipo: 'SAST', pull_request: 40, head_sha: 'b'.repeat(40), run_id: '5', esito_tecnico: 'FAIL', punteggio: 74, soglia: 90, conteggi: { HIGH: 1 }, esito_gate: eccezione ? 'PASS_CON_ECCEZIONE' : 'FAIL', motivo: 'x',
    riscontri: [{ gravita: 'HIGH', strumento: 'semgrep', regola: 'sql-concatenato', file: 'src/x.js', riga: 7, impronta: 'aa' }], eccezione }) });

function github() {
  const s = { releases: [], issues: [], commenti: {}, sha: {}, stati: {}, run: {}, sast: 'PASS (1 MEDIUM, 1 LOW)', scritture: [] };
  s.versione = (v, il = DOPO, autore = BOT) => { s.sha[`v${v}`] = Buffer.from(v.padEnd(20)).toString('hex'); s.releases.push({ tag_name: `v${v}`, author: autore, published_at: il, draft: false }); };
  s.tentativo = (id, v, dast, voto = null, cambi = {}) => {
    const sha = s.sha[`v${v}`];
    (s.stati[sha] ??= []).unshift({ id, context: rp.stato_commit, creator: BOT, description: dast, target_url: `https://github.com/${REPO}/actions/runs/${id}`, created_at: DOPO });
    s.run[id] = { voto, run: { id, path: jp.workflow_rilascio, display_title: `Rilascio ${v}`, status: voto || dast.startsWith('FAIL') ? 'completed' : 'waiting', ...cambi } };
  };
  const api = async (m, p, body) => {
    const u = new URL(`https://api.github.com${p}`);
    const seg = u.pathname.split('/').slice(4);
    const prima = u.searchParams.get('page') === '1' || !u.searchParams.has('page');
    if (seg[0] === 'releases') return prima ? s.releases : [];
    if (seg[0] === 'commits' && seg[2] === 'check-runs') return { check_runs: [{ id: 1, app: { slug: 'github-actions' }, output: { title: s.sast } }] };
    if (seg[0] === 'commits' && seg[2] === 'statuses') return prima ? (s.stati[seg[1]] ?? []) : [];
    if (seg[0] === 'commits') return { sha: s.sha[seg[1]] };
    if (seg[0] === 'actions') {
      const { run, voto } = s.run[seg[2]];
      if (seg[3] === 'approvals') return voto ? [{ state: voto, user: { login: 'pentester2378-approver' }, environments: [{ name: 'produzione' }] }] : [];
      if (seg[3] === 'jobs') return { jobs: [{ name: 'autorizza-prod', conclusion: voto === 'approved' ? 'success' : null, completed_at: DOPO }] };
      return run;
    }
    if (seg[0] === 'issues' && seg[2] === 'comments') {
      const c = (s.commenti[seg[1]] ??= []);
      if (m === 'GET') return prima ? c : [];
      s.scritture.push(p); c.push({ user: BOT, body: body.body }); return {};
    }
    if (seg[0] === 'issues' && m === 'GET') return prima ? s.issues.filter((i) => i.etichetta === u.searchParams.get('labels')) : [];
    throw new Error(`chiamata non prevista: ${m} ${p}`);
  };
  return { s, api };
}

const STATI = { new: { id: '11', nome: 'To Do' }, indeterminate: { id: '21', nome: 'In Progress' }, done: { id: '31', nome: 'Done' } };
function jiraFinto({ ritardo = 0 } = {}) {
  const s = { ticket: [], scritture: [], guasto: null, ricerche: 0 };
  const stato = (key) => ({ name: STATI[key].nome, statusCategory: { key } });
  const jira = async (m, p, body) => {
    const [percorso] = p.split('?');
    const seg = percorso.split('/').slice(1);
    if (s.guasto) s.guasto(m, percorso, body);
    if (m !== 'GET' && percorso !== '/search/jql') s.scritture.push(`${m} ${percorso}`);
    if (percorso === '/issue/createmeta/POR/issuetypes') return { total: 3, issueTypes: [{ id: '1', name: 'Task' }, { id: '2', name: 'Bug' }, { id: '3', name: 'Subtask', subtask: true }] };
    if (percorso === '/search/jql') { s.ricerche += 1; return { issues: s.ticket.filter((t) => t.fields.labels.includes(jp.etichetta_comune) && s.ricerche > t.visibileDa) }; }
    if (percorso === '/issue') {
      const key = `POR-${s.ticket.length + 1}`;
      s.ticket.push({ id: key, key, visibileDa: s.ricerche + ritardo, commenti: [], fields: { duedate: null, issuelinks: [], ...structuredClone(body.fields), status: stato('new'), creator: { accountId: 'github' } } });
      return { id: key, key };
    }
    if (percorso === '/issueLink') {
      const [a, b] = [body.inwardIssue.key, body.outwardIssue.key];
      s.ticket.find((t) => t.key === a).fields.issuelinks.push({ outwardIssue: { key: b } });
      s.ticket.find((t) => t.key === b).fields.issuelinks.push({ inwardIssue: { key: a } });
      return null;
    }
    const t = s.ticket.find((x) => x.key === seg[1]);
    if (seg[2] === 'comment') {
      if (m === 'GET') return { total: t.commenti.length, comments: t.commenti };
      t.commenti.push({ author: { accountId: 'github' }, body: body.body }); return {};
    }
    if (seg[2] === 'transitions') {
      if (m === 'GET') return { transitions: Object.entries(STATI).map(([k, v]) => ({ id: v.id, to: stato(k) })) };
      t.fields.status = stato(Object.keys(STATI).find((k) => STATI[k].id === body.transition.id)); return null;
    }
    if (m === 'GET') return structuredClone({ fields: t.fields });
    Object.assign(t.fields, body.fields);
    for (const l of body.update?.labels ?? []) t.fields.labels = l.add ? [...t.fields.labels, l.add] : t.fields.labels.filter((x) => x !== l.remove);
    return null;
  };
  return { s, jira };
}

function scena(opzioni) {
  const g = github();
  const j = jiraFinto(opzioni);
  const vai = (altro = {}) => sincronizza({ api: g.api, jira: j.jira, repo: REPO, sito: SITO, progetto: 'POR', jp, rp, sp, pausa: async () => {}, ...altro });
  const di = (etichetta) => j.s.ticket.find((t) => t.fields.labels.includes(etichetta));
  const testo = (t) => soloTesto(t.fields.description);
  const note = (t) => t.commenti.map((c) => soloTesto(c.body));
  const cat = (t) => t.fields.status.statusCategory.key;
  return { g: g.s, j: j.s, vai, di, testo, note, cat };
}
const ok = (r) => { assert.deepEqual(r.errori, []); return r; };

test('versione: un ticket con i tre gate, aggiornato a ogni passo e completato con l\'approvazione', async () => {
  const x = scena();
  x.g.versione('1.2.0-demo');
  ok(await x.vai());
  const t = x.di('versione-1.2.0-demo');
  assert.match(t.fields.summary, /SAST PASS, DAST in attesa, approvazione in attesa/);
  assert.match(x.testo(t), /PASS \(1 MEDIUM, 1 LOW\)/);
  x.g.tentativo(100, '1.2.0-demo', 'PASS 99');
  ok(await x.vai());
  assert.match(t.fields.summary, /DAST PASS 99, approvazione in attesa/);
  assert.equal(x.cat(t), 'new');
  Object.assign(x.g.run[100], { voto: 'approved' });
  ok(await x.vai());
  assert.match(x.testo(t), /approvata da pentester2378-approver, 2027-01-05 10:00 UTC/);
  assert.match(t.fields.summary, /DAST PASS 99, approvata$/);
  assert.equal(x.cat(t), 'done');
  assert.equal(x.j.ticket.length, 1);
  assert.equal(x.note(t).length, 2);
});

test('DAST fallito: gate sul ticket della versione, ticket del difetto collegato e annotato nella issue', async () => {
  const x = scena();
  x.g.versione('1.2.0-demo');
  x.g.tentativo(100, '1.2.0-demo', 'FAIL 79');
  x.g.issues.push(issueDast(50, '1.2.0-demo'));
  ok(await x.vai());
  const v = x.di('versione-1.2.0-demo');
  const d = x.di('issue-50');
  assert.match(x.testo(v), /non richiesta: bloccata dal DAST/);
  assert.equal(x.cat(v), 'new');
  assert.match(d.fields.summary, /^Difetto DAST, versione 1\.2\.0-demo: FAIL 79/);
  assert.match(x.testo(d), /SQL Injection[\s\S]*40018[\s\S]*codice/);
  assert.equal(d.fields.issuetype.id, '2');
  assert.deepEqual(d.fields.issuelinks, [{ outwardIssue: { key: v.key } }]);
  assert.ok(x.g.commenti[50][0].body.includes(`[${d.key}](${SITO}/browse/${d.key})`));
});

test('ripetere non scrive nulla: niente doppioni di ticket, commenti o collegamenti', async () => {
  const x = scena();
  x.g.versione('1.2.0-demo');
  x.g.tentativo(100, '1.2.0-demo', 'PASS_CON_ECCEZIONE 79', 'approved');
  x.g.issues.push(issueDast(50, '1.2.0-demo', { accettazione: ACC }), issueSast(51));
  ok(await x.vai());
  assert.equal(x.j.ticket.length, 3);
  x.j.scritture.length = 0;
  x.g.scritture.length = 0;
  const r = ok(await x.vai());
  assert.deepEqual(x.j.scritture, []);
  assert.deepEqual(x.g.scritture, []);
  assert.ok(r.esiti.every((e) => e.azioni.length === 0));
});

test('ogni tentativo aggiunge un commento e i precedenti restano', async () => {
  const x = scena();
  x.g.versione('1.2.0-demo');
  x.g.tentativo(100, '1.2.0-demo', 'FAIL 79');
  ok(await x.vai());
  x.g.tentativo(101, '1.2.0-demo', 'ERROR: versione-diversa', null, { status: 'completed' });
  x.g.tentativo(102, '1.2.0-demo', 'PASS_CON_ECCEZIONE 79', 'rejected');
  ok(await x.vai());
  const t = x.di('versione-1.2.0-demo');
  assert.deepEqual(x.note(t).map((n) => n.split(']')[0]), ['[DAST 100', '[DAST 101', '[DAST 102', '[Approvazione 102']);
  assert.match(t.fields.summary, /PASS_CON_ECCEZIONE 79, rifiutata$/);
  assert.equal(x.cat(t), 'new');
});

test('rischio accettato: etichetta, scadenza e motivo; una correzione fallita li toglie', async () => {
  const x = scena();
  x.g.issues.push(issueDast(50, '1.2.0-demo', { accettazione: ACC }));
  ok(await x.vai());
  const t = x.di('issue-50');
  assert.ok(t.fields.labels.includes('rischio-accettato'));
  assert.equal(t.fields.duedate, '2027-02-28');
  assert.match(x.testo(t), /^Rischio accettato, gate DAST: /);
  assert.match(x.testo(t), /Solo dati sintetici, correzione pianificata/);
  assert.equal(x.cat(t), 'new');
  x.g.issues[0] = issueDast(50, '1.2.1-demo');
  ok(await x.vai());
  assert.ok(!t.fields.labels.includes('rischio-accettato'));
  assert.equal(t.fields.duedate, null);
  assert.match(x.testo(t), /^Bloccato dal gate DAST: /);
  assert.equal(x.note(t).length, 1);
});

test('SAST: difetto prima che esista una versione, eccezione e chiusura', async () => {
  const x = scena();
  x.g.issues.push(issueSast(51));
  ok(await x.vai());
  const t = x.di('issue-51');
  assert.match(t.fields.summary, /^Difetto SAST, PR #40: FAIL 74 \(1 HIGH\)/);
  assert.match(x.testo(t), /src\/x\.js:7/);
  x.g.issues[0] = issueSast(51, { eccezione: { approvatore: ACC.autore, scadenza: ACC.scadenza, giustificazione: ACC.giustificazione } });
  ok(await x.vai());
  assert.equal(t.fields.duedate, '2027-02-28');
  x.g.issues[0] = issueSast(51, { state: 'closed' });
  ok(await x.vai());
  assert.equal(x.cat(t), 'done');
  assert.match(x.testo(t), /^Chiuso su GitHub, gate SAST: /);
  // La storia del rischio accettato resta.
  assert.ok(t.fields.labels.includes('rischio-accettato'));
});

test('SAST: i difetti piu\' gravi sono in cima e restano anche con un elenco lungo', async () => {
  const x = scena();
  const r = (gravita, n) => ({ gravita, strumento: 'semgrep', regola: `regola-${n}`, file: `src/${n}.js`, riga: 1, impronta: n });
  const riscontri = [...Array.from({ length: 31 }, (_, i) => r('LOW', `l${i}`)), r('MEDIUM', 'm'), r('ALTRO', 'z'), r('CRITICAL', 'c'), r('HIGH', 'h')];
  x.g.issues.push({ ...issueSast(51), body: corpoTicket({ schema_version: 1, tipo: 'SAST', pull_request: 40, head_sha: 'b'.repeat(40), run_id: '5', esito_tecnico: 'FAIL', punteggio: 0, soglia: 90, conteggi: {}, esito_gate: 'FAIL', motivo: 'x', riscontri, eccezione: null }) });
  ok(await x.vai());
  const testo = x.testo(x.di('issue-51'));
  assert.match(testo, /Gravità/);
  assert.deepEqual(testo.match(/^(CRITICAL|HIGH|MEDIUM|LOW|ALTRO)$/gm).slice(0, 4), ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);
  assert.match(testo, /Altri 5 nella issue/);
  assert.ok(!testo.includes('ALTRO'));
});

test('Jira non decide: un ticket chiuso a mano si riapre, "in corso" e le etichette a mano restano', async () => {
  const x = scena();
  x.g.issues.push(issueDast(50, '1.2.0-demo'));
  ok(await x.vai());
  const t = x.di('issue-50');
  t.fields.status = { statusCategory: { key: 'done' } };
  t.fields.labels.push('priorita-cliente');
  ok(await x.vai());
  assert.equal(x.cat(t), 'new');
  assert.match(x.note(t).at(-1), /Riaperto/);
  t.fields.status = { statusCategory: { key: 'indeterminate' } };
  ok(await x.vai());
  assert.equal(x.cat(t), 'indeterminate');
  assert.ok(t.fields.labels.includes('priorita-cliente'));
});

test('una versione successiva autorizzata completa la precedente, solo nella stessa linea', async () => {
  const x = scena();
  x.g.versione('1.2.0-demo', '2027-01-05T10:00:00Z');
  x.g.tentativo(100, '1.2.0-demo', 'FAIL 79');
  x.g.versione('1.2.0', '2027-01-06T10:00:00Z');
  x.g.tentativo(101, '1.2.0', 'PASS 99', 'approved');
  ok(await x.vai());
  assert.equal(x.cat(x.di('versione-1.2.0-demo')), 'new');
  x.g.versione('1.2.1-demo', '2027-01-07T10:00:00Z');
  x.g.tentativo(102, '1.2.1-demo', 'PASS 99', 'approved');
  ok(await x.vai());
  assert.equal(x.cat(x.di('versione-1.2.0-demo')), 'done');
  assert.match(x.testo(x.di('versione-1.2.0-demo')), /Superata dalla versione 1\.2\.1-demo/);
});

test('ignorati: storico, issue e release di altri, stati di altri, esecuzioni di altre versioni', async () => {
  const x = scena();
  x.g.versione('1.1.0-demo', PRIMA);
  x.g.versione('1.3.0', DOPO, { login: 'pentester2378' });
  x.g.issues.push(issueDast(28, '1.1.0-demo', { created_at: PRIMA }), issueDast(60, '1.2.0-demo', { user: { login: 'pentester2378' } }), issueDast(61, '1.2.0-demo', { title: 'titolo cambiato' }));
  x.g.versione('1.2.0-demo');
  x.g.tentativo(100, '1.2.0-demo', 'PASS 99', 'approved', { display_title: 'Rilascio 1.2.1-demo' });
  x.g.tentativo(101, '1.2.0-demo', 'PASS 99', 'approved', { path: '.github/workflows/altro.yml' });
  x.g.tentativo(102, '1.2.0-demo', 'PASS 99', 'approved');
  x.g.stati[x.g.sha['v1.2.0-demo']].find((s) => s.id === 102).creator = { login: 'pentester2378' };
  ok(await x.vai());
  assert.equal(x.j.ticket.length, 1);
  assert.match(x.di('versione-1.2.0-demo').fields.summary, /DAST in attesa/);
});

test('ricerca di Jira in ritardo: si aspetta il ticket nuovo, poi si segnala', async () => {
  const x = scena({ ritardo: 3 });
  x.g.issues.push(issueDast(50, '1.2.0-demo'));
  let pause = 0;
  ok(await x.vai({ pausa: async () => { pause += 1; } }));
  assert.equal(pause, 3);
  const y = scena({ ritardo: 1000 });
  y.g.issues.push(issueDast(50, '1.2.0-demo'));
  assert.match((await y.vai()).errori[0], /non ancora visibili nella ricerca: POR-1/);
});

test('un ticket rifiutato non ferma gli altri e l\'esecuzione successiva recupera', async () => {
  const x = scena();
  x.g.issues.push(issueDast(50, '1.2.0-demo'), issueSast(51));
  x.j.guasto = (m, p, b) => { if (p === '/issue' && b.fields.labels.includes('issue-50')) throw new Error('HTTP 503'); };
  assert.deepEqual((await x.vai()).errori, ['issue #50: HTTP 503']);
  assert.equal(x.j.ticket.length, 1);
  x.j.guasto = null;
  ok(await x.vai());
  assert.equal(x.j.ticket.length, 2);
});

test('issue DAST: si leggono solo righe scritte dal workflow', () => {
  const i = issueDast(50, '1.2.0-demo');
  assert.equal(leggiIssueDast(i).difetti.length, 2);
  assert.equal(leggiIssueDast({ ...i, body: i.body.split('\n').slice(1).join('\n') }), null);
  assert.equal(leggiIssueDast(i).rischio, null);
});

test('configurazione: valori assenti o non validi, senza stamparli', () => {
  const buona = { JIRA_CLOUD_ID: '00000000-0000-0000-0000-000000000000', JIRA_SITO: SITO, JIRA_PROGETTO: 'POR', JIRA_TOKEN: 'x'.repeat(40) };
  assert.equal(leggiConfigurazione(buona).progetto, 'POR');
  for (const [k, v] of [['JIRA_CLOUD_ID', 'x/../y'], ['JIRA_SITO', 'https://esempio.org'], ['JIRA_SITO', `${SITO}/`], ['JIRA_PROGETTO', 'POR" OR 1=1'], ['JIRA_TOKEN', ''], ['JIRA_TOKEN', 'incollato con spazi dentro il testo']]) {
    assert.throws(() => leggiConfigurazione({ ...buona, [k]: v }), (e) => e.message.includes(k) && (!v || !e.message.includes(v)), `${k}=${v}`);
  }
});

test('tipi di ticket: tutte le pagine, nome tradotto, elenco vuoto e tipo mancante segnalati', async () => {
  const pagine = [{ total: 3, issueTypes: [{ id: '1', name: 'Epic' }, { id: '2', name: 'Attivita', untranslatedName: 'Task' }] }, { total: 3, issueTypes: [{ id: '3', name: 'Bug' }] }];
  const tipi = await tipiTicket({ jira: async () => pagine.shift(), progetto: 'POR' });
  assert.equal(scegliTipo(tipi, ['Task']).id, '2');
  assert.equal(scegliTipo(tipi, ['Bug', 'Task']).id, '3');
  await assert.rejects(tipiTicket({ jira: async () => ({ total: 0, issueTypes: [] }), progetto: 'POR' }), /non puo' creare ticket nel progetto POR/);
  const x = scena();
  x.g.issues.push(issueDast(50, '1.2.0-demo'));
  const r = await x.vai({ jp: { ...jp, tipi_difetto: ['Incidente'] } });
  assert.deepEqual(r.errori, ['issue #50: tipo di ticket assente nel progetto: serve Incidente, presenti Task, Bug']);
});

test('client Jira: indirizzo, ripetizioni ed errori senza token', async () => {
  const chiamate = [];
  const risposte = [];
  const f = async (url, o) => { chiamate.push({ url, o }); const [status, corpo] = risposte.shift(); return new Response(corpo === null ? null : JSON.stringify(corpo), { status }); };
  const jira = clientJira({ cloudId: 'id-di-prova', token: 'valore-di-prova' }, { fetch: f, pausa: async () => {} });
  risposte.push([429, {}], [200, { issueTypes: [{ name: 'Task' }, { name: 'Subtask', subtask: true }] }]);
  assert.deepEqual((await tipiTicket({ jira, progetto: 'POR' })).map((t) => t.name), ['Task']);
  assert.equal(chiamate[0].url, 'https://api.atlassian.com/ex/jira/id-di-prova/rest/api/3/issue/createmeta/POR/issuetypes?startAt=0&maxResults=50');
  assert.equal(chiamate[0].o.headers.authorization, 'Bearer valore-di-prova');
  assert.equal(chiamate[0].o.headers['accept-language'], 'en-US');
  // Una scrittura con esito incerto non si ripete: creerebbe un doppione.
  chiamate.length = 0;
  risposte.push([502, {}]);
  await assert.rejects(jira('POST', '/issue', {}), /HTTP 502/);
  assert.equal(chiamate.length, 1);
  risposte.push([400, { errors: { duedate: 'campo assente\n::error::x' } }]);
  await assert.rejects(jira('POST', '/issue', {}), (e) => /duedate: campo assente ::error::x/.test(e.message) && !e.message.includes('valore-di-prova'));
  risposte.push([204, null]);
  assert.equal(await jira('PUT', '/issue/POR-1', {}), null);
});

test('guasto di Jira: avviso negli avvii automatici, errore in quello manuale', () => {
  assert.deepEqual(esitoErrore('HTTP 401\n::set-env::x', { JIRA_SOLO_AVVISO: 'true' }), { codice: 0, riga: '::warning title=Jira non aggiornato::HTTP 401 ::set-env::x. I gate non cambiano: avviare a mano ticket-jira.' });
  assert.equal(esitoErrore('HTTP 401', {}).codice, 1);
});

test('workflow: nessun gate dipende da Jira e il token sta solo nel lavoro dedicato', () => {
  const w = (f) => fs.readFileSync(new URL(`../../.github/workflows/${f}`, import.meta.url), 'utf8');
  const lavoro = (testo, nome) => testo.split(/\n(?= {2}[a-z][a-z-]*:\n)/).find((b) => b.startsWith(`  ${nome}:\n`));
  const rilascio = w('rilascio.yml');
  assert.match(lavoro(rilascio, 'autorizza-prod'), /\n {4}needs: attesa-dast\n/);
  assert.match(lavoro(rilascio, 'attesa-dast'), /\n {4}needs: installata-su-test\n/);
  const ticket = w('ticket-jira.yml');
  assert.match(ticket, /\n {4}environment: jira\n/);
  assert.match(ticket, /group: ticket-jira\n {6}cancel-in-progress: false\n/);
  // Controllo periodico: senza input deve sincronizzare e mostrare il guasto come errore.
  assert.match(ticket, /\n {2}schedule:\n(?: {4}#.*\n)* {4}- cron: "7,22,37,52 \* \* \* \*"\n/);
  assert.ok(ticket.includes("OPERAZIONE: ${{ inputs.operazione || 'sincronizza' }}"));
  assert.ok(ticket.includes("JIRA_SOLO_AVVISO: ${{ inputs.solo_avviso && 'true' || 'false' }}"));
  for (const f of ['rilascio.yml', 'release.yml', 'release-policy-gate.yml']) {
    const t = w(f);
    assert.ok(!t.includes('secrets: inherit'), f);
    const chiamate = t.split('uses: ./.github/workflows/ticket-jira.yml').length - 1;
    assert.equal(t.split('secrets.JIRA_TOKEN').length - 1, chiamate, f);
    assert.equal(chiamate, f === 'rilascio.yml' ? 2 : 1, f);
  }
});
