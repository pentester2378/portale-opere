// ADR-022: controllore di dast-zap-01. App e GitHub finti, scansione sostituita: si provano le
// verifiche prima e dopo ZAP. Non servono database, rete esterna o ZAP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { richiesteInAttesa, verificaApp, verificaDati, generaPiano, esegui1, leggiAmbiente } from '../../scripts/dast/controllore.mjs';
import { rigaEsito } from '../../scripts/dast/esito.mjs';
import { leggiEsito } from '../../scripts/rilascio.mjs';

const policy = JSON.parse(fs.readFileSync(new URL('../../.security/rilascio-policy.json', import.meta.url), 'utf8'));
const profilo = fs.readFileSync(new URL('../../.security/dast-target.json', import.meta.url), 'utf8');
const C = 'c3dc5d3'.padEnd(40, '0');
const RICHIESTA = { id: 7, versione: '1.1.0-demo', commit: C };

async function conApp(risposte, prova) {
  const s = http.createServer((q, r) => {
    const [stato, corpo, intestazioni = {}] = risposte[q.url] ?? [404, {}];
    r.writeHead(stato, intestazioni);
    r.end(JSON.stringify(corpo));
  });
  await new Promise((ok) => { s.listen(0, '127.0.0.1', ok); });
  try { await prova(`http://127.0.0.1:${s.address().port}`); } finally { s.closeAllConnections(); s.close(); }
}
const app = (cambi = {}) => ({ '/health': [200, { status: 'ok' }],
  '/version': [200, { version: RICHIESTA.versione, commit: C }, { 'ratelimit-policy': '"100000-in-1min"; q=100000; w=60' }], ...cambi });

test('richieste: solo da GitHub Actions, recenti, coerenti e senza risposta', async () => {
  const ora = Date.parse('2026-12-23T12:00:00Z');
  const d = (id, cambi = {}) => ({ id, sha: C, creator: { login: 'github-actions[bot]' }, created_at: '2026-12-23T11:59:00Z',
    payload: { schema: 1, versione: '1.1.0-demo', commit: C }, ...cambi });
  const elenco = [d(9), d(1), d(2, { creator: { login: 'estraneo' } }), d(3, { created_at: '2026-12-23T10:00:00Z' }), d(4, { sha: 'f'.repeat(40) }),
    d(5, { payload: { schema: 1, versione: '1.0.0;id', commit: C } }), d(6), d(8)];
  const stati = { 6: [{ state: 'success' }], 8: [{ state: 'in_progress' }], 1: [{ state: 'queued' }] };
  const api = async (m, p) => (p.includes('/statuses') ? stati[/deployments\/(\d+)/.exec(p)[1]] ?? [] : elenco);
  const r = await richiesteInAttesa({ api, repo: 'x/y', policy, adesso: ora });
  assert.deepEqual(r.map((x) => [x.id, x.interrotta]), [[1, false], [8, true], [9, false]]);
});

test('app: versione, commit, salute e limite delle richieste', async () => {
  const motivo = (m) => (e) => e.motivo === m;
  await conApp(app(), (b) => verificaApp(b, RICHIESTA));
  await conApp(app({ '/health': [503, {}] }), (b) => assert.rejects(verificaApp(b, RICHIESTA), motivo('app-non-in-salute')));
  await conApp(app({ '/version': [200, { version: '1.1.0-demo', commit: 'sviluppo' }] }), (b) => assert.rejects(verificaApp(b, RICHIESTA), motivo('versione-diversa')));
  await conApp(app({ '/version': [200, { version: RICHIESTA.versione, commit: C }, { 'ratelimit-policy': '"300-in-1min"; q=300; w=60' }] }),
    (b) => assert.rejects(verificaApp(b, RICHIESTA), motivo('limite-richieste-basso')));
  await assert.rejects(verificaApp('http://127.0.0.1:1', RICHIESTA), motivo('test-non-raggiungibile'));
});

test('dati: una scansione precedente non ripristinata da ERROR', async () => {
  const p = { dati_iniziali: { percorso: '/api/tipologie', totale: 4 } };
  await conApp({ '/api/tipologie': [200, [1, 2, 3, 4]] }, (b) => verificaDati(b, p, { sid: 'x' }));
  for (const r of [[200, [1, 2, 3, 4, 5]], [401, {}], [200, {}]]) {
    await conApp({ '/api/tipologie': r }, (b) => assert.rejects(verificaDati(b, p, { sid: 'x' }), (e) => e.motivo === 'dati-da-ripristinare'));
  }
});

test('riga di esito: leggibile da GitHub, entro 140 caratteri, parametri insoliti omessi', () => {
  const f = (pluginid, parametro) => ({ pluginid, istanze: [{ parametro }] });
  const r = { verdict: 'FAIL', score: 79, counts: { High: 1, Medium: 0, Low: 1 }, findings: [f('40018', 'codice'), f('40014', '<img src=x>')] };
  const riga = rigaEsito(r, C);
  assert.equal(riga, 'FAIL 79 H1 M0 L1 c=c3dc5d3 a=40018:codice,40014:');
  const letto = leggiEsito({ state: 'failure', description: riga }, { commit: C, policy });
  assert.deepEqual([letto.esito, letto.alert[0].parametro], ['FAIL', 'codice']);
  const lunga = rigaEsito({ ...r, findings: Array.from({ length: 40 }, () => f('40018', 'parametro_lungo')) }, C);
  assert.ok(lunga.length <= 140);
  assert.equal(leggiEsito({ state: 'failure', description: lunga }, { commit: C, policy }).esito, 'FAIL');
});

test('piano ZAP: tutti i segnaposto sostituiti, altrimenti errore', () => {
  const modello = fs.readFileSync(new URL('../../dast/zap-plan.yaml', import.meta.url), 'utf8');
  const v = { ZAP_TARGET: 'https://srvdebian-test', ZAP_SID: 'sid', ZAP_CSRF: 'csrf', ZAP_LAVORO: '/tmp/x' };
  assert.doesNotMatch(generaPiano(modello, v), /\$\{ZAP_/);
  const { ZAP_SID, ...senza } = v;
  assert.throws(() => generaPiano(modello, senza), /piano-incompleto/, ZAP_SID);
});

test('ciclo: server non ammesso, profilo non valido e scansione interrotta non arrivano a ZAP', async () => {
  const prova = async (testo, ammessi, richiesta = RICHIESTA) => {
    const stati = [];
    const api = async (m, p, body) => (m === 'POST' ? stati.push(body) : { content: Buffer.from(testo).toString('base64') });
    const r = await esegui1({ api, policy, richiesta, stampa: () => {}, scansiona: () => assert.fail('scansione avviata'),
      config: { repository: 'x/y', server_ammessi: ammessi } });
    assert.equal(r, 'ERROR');
    assert.equal(stati.at(-1).state, 'error');
    return stati.at(-1).description;
  };
  assert.equal(await prova(profilo, ['altro']), 'ERROR server-non-ammesso');
  assert.equal(await prova(profilo.replace('https:', 'http:'), ['srvdebian-test']), 'ERROR profilo-non-valido');
  assert.equal(await prova('non json', ['srvdebian-test']), 'ERROR errore-interno');
  assert.equal(await prova(profilo, ['srvdebian-test'], { ...RICHIESTA, interrotta: true }), 'ERROR scansione-interrotta');
});

test('ambiente: valori obbligatori, server ammessi e credenziali per nome', () => {
  const env = { DAST_REPOSITORY: 'x/y', DAST_SERVER_AMMESSI: 'a, b', DAST_ARCHIVIO: '/tmp', DAST_ZAP: '/zap.sh', DAST_GITHUB_TOKEN: 'prova', DAST_CREDENZIALE_ZAP_TEST: 'prova' };
  const c = leggiAmbiente(env);
  assert.deepEqual(c.server_ammessi, ['a', 'b']);
  assert.equal(c.password['zap-test'], 'prova');
  assert.throws(() => leggiAmbiente({ ...env, DAST_GITHUB_TOKEN: '' }), /DAST_GITHUB_TOKEN/);
});
