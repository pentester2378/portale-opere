// Rilascio con DAST su TEST (ADR-022), eseguito in GitHub Actions con il codice di main.
//
//   node scripts/rilascio.mjs prepara    -> controlla versione, ramo e SAST prima di creare la release
//   node scripts/rilascio.mjs richiedi   -> registra la richiesta di DAST (deployment dell'ambiente test)
//   node scripts/rilascio.mjs attendi    -> aspetta la risposta di dast-zap-01, scrive stato e issue
//
// GitHub non contatta mai il laboratorio (ADR-002): dast-zap-01 legge i deployment in polling e
// risponde con lo stato del deployment. La risposta e' un dato non fidato: contano solo gli autori
// ammessi, il formato e' rigido e il punteggio viene ricalcolato qui.
// Limite della PoC: con un token personale l'autore e' l'utente che lo ha creato, non una GitHub
// App dedicata.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { clientGithub } from './release-policy-gate.mjs';

const SHA = /^[0-9a-f]{40}$/;
const FINALI = ['success', 'failure', 'error', 'inactive'];

// "1.2.3" oppure "1.2.3-demo": il suffisso stabilisce da quale ramo puo' nascere la release.
export function lineaVersione(versione, policy) {
  const m = /^(\d{1,4}\.\d{1,4}\.\d{1,4})(-[a-z]{1,10})?$/.exec(versione ?? '');
  if (!m) throw new Error('versione non valida: atteso X.Y.Z oppure X.Y.Z-demo');
  const voce = Object.entries(policy.rami).find(([, r]) => r.suffisso === (m[2] ?? ''));
  if (!voce) throw new Error(`suffisso ${m[2]} non ammesso`);
  return { linea: voce[0], ramo: voce[1].ramo, tag: `v${versione}`, prerelease: voce[1].suffisso !== '' };
}

export function validaProfilo(p) {
  const errori = [];
  let url = null;
  try { url = new URL(p?.target); } catch { errori.push('target non e\' un indirizzo'); }
  if (url) {
    if (url.protocol !== 'https:') errori.push('target senza HTTPS');
    if (/^[\d.]+$/.test(url.hostname) || url.hostname.startsWith('[')) errori.push('target con indirizzo IP: usare il nome host');
    if (url.username || url.password) errori.push('target con credenziali');
    if (url.pathname !== '/' || url.search || url.hash) errori.push('target con percorso');
  }
  if (p?.version !== 2) errori.push('versione del profilo non gestita');
  if (p?.ambiente !== 'TEST') errori.push('ambiente diverso da TEST');
  const di = p?.dati_iniziali ?? {};
  if (!/^\/[\w/-]*$/.test(di.percorso ?? '') || !Number.isInteger(di.totale)) errori.push('dati_iniziali non validi');
  const a = p?.autenticazione ?? {};
  if (a.tipo !== 'sessione') errori.push('tipo di accesso non gestito nella PoC');
  for (const k of ['login', 'verifica']) if (!/^\/[\w/-]*$/.test(a[k] ?? '')) errori.push(`autenticazione.${k} non valida`);
  if (!/^[a-z0-9-]{1,40}$/.test(a.credenziale ?? '')) errori.push('credenziale: serve il nome, mai il valore');
  if (Object.keys(a).some((k) => /passw|secret|token/i.test(k))) errori.push('segreti nel profilo');
  return errori;
}

// Ultimo esito di ogni check richiesto, scritto da GitHub Actions: tutti in success.
export async function controllaCheck({ api, repo, commit, policy }) {
  const errori = [];
  for (const nome of policy.check_richiesti) {
    const r = await api('GET', `/repos/${repo}/commits/${commit}/check-runs?check_name=${encodeURIComponent(nome)}&filter=latest&per_page=100`);
    const c = (r.check_runs ?? []).filter((x) => x.app?.slug === 'github-actions').sort((a, b) => b.id - a.id)[0];
    if (c?.conclusion !== 'success') errori.push(`${nome}: ${c ? (c.conclusion ?? c.status) : 'assente'}`);
  }
  if (errori.length) throw new Error(`SAST e test non superati sul commit ${commit.slice(0, 7)}: ${errori.join(', ')}`);
}

async function esiste(api, percorso) {
  try { return await api('GET', percorso); } catch (e) { if (e.status === 404) return null; throw e; }
}

export async function prepara({ api, repo, policy, versione, riferimento }) {
  const v = lineaVersione(versione, policy);
  if (riferimento !== v.ramo && !/^[0-9a-f]{7,40}$/.test(riferimento)) throw new Error(`commit non valido: atteso ${v.ramo} oppure uno SHA`);
  const { sha } = await api('GET', `/repos/${repo}/commits/${encodeURIComponent(riferimento)}`);
  if (!SHA.test(sha)) throw new Error('commit non trovato');
  // base = commit, head = ramo: "ahead" o "identical" vuol dire che il ramo contiene il commit.
  const cmp = await api('GET', `/repos/${repo}/compare/${sha}...${encodeURIComponent(v.ramo)}`);
  if (!['ahead', 'identical'].includes(cmp.status)) throw new Error(`il commit ${sha.slice(0, 7)} non e' su ${v.ramo}`);
  await controllaCheck({ api, repo, commit: sha, policy });
  if (await esiste(api, `/repos/${repo}/releases/tags/${v.tag}`)) throw new Error(`release ${v.tag} gia' esistente: una release non si modifica`);
  return { ...v, versione, commit: sha };
}

// Senza approvatore obbligatorio il job autorizza-prod passerebbe da solo: in dubbio ci si ferma.
export async function controllaAmbiente({ api, repo, policy }) {
  const nome = policy.ambiente_autorizzazione;
  const env = await esiste(api, `/repos/${repo}/environments/${nome}`);
  if (!env) throw new Error(`ambiente ${nome} assente: va creato con l'approvatore obbligatorio`);
  const r = (env.protection_rules ?? []).find((x) => x.type === 'required_reviewers');
  const revisori = (r?.reviewers ?? []).map((x) => x.reviewer?.login);
  const errori = [];
  if (revisori.length !== 1 || revisori[0] !== policy.approvatore) errori.push(`approvatore richiesto diverso da ${policy.approvatore}`);
  if (r?.prevent_self_review !== true) errori.push('autoapprovazione non vietata');
  if (env.can_admins_bypass !== false) errori.push('bypass degli amministratori non disattivato');
  if (errori.length) throw new Error(`ambiente ${nome}: ${errori.join('; ')}`);
}

export async function richiedi({ api, repo, policy, profilo, versione, runId }) {
  const v = lineaVersione(versione, policy);
  const errori = validaProfilo(profilo);
  if (errori.length) throw new Error(`profilo DAST non valido: ${errori.join('; ')}`);
  await controllaAmbiente({ api, repo, policy });
  const rel = await esiste(api, `/repos/${repo}/releases/tags/${v.tag}`);
  if (!rel || rel.draft) throw new Error(`release ${v.tag} assente`);
  const nome = `portale-opere-${versione}.tar.gz`;
  const presenti = new Set((rel.assets ?? []).map((a) => a.name));
  for (const f of [nome, `${nome}.sha256`, 'manifest.json']) if (!presenti.has(f)) throw new Error(`release ${v.tag} senza ${f}`);
  const { sha } = await api('GET', `/repos/${repo}/commits/${v.tag}`);
  await controllaCheck({ api, repo, commit: sha, policy });
  const d = await api('POST', `/repos/${repo}/deployments`, { ref: v.tag, environment: policy.ambiente_test, auto_merge: false,
    required_contexts: [], production_environment: false, description: `Richiesta DAST ${v.tag}`,
    payload: { schema: 1, versione, commit: sha, run_id: String(runId) } });
  await api('POST', `/repos/${repo}/deployments/${d.id}/statuses`, { state: 'queued', description: 'in attesa di dast-zap-01', auto_inactive: false });
  return { deployment: d.id, commit: sha, ...v };
}

// Formato della risposta (massimo 140 caratteri):
//   PASS 99 H0 M0 L1 c=fc053ac a=40014:titolo
//   FAIL 79 H1 M0 L1 c=c3dc5d3 a=40018:codice,40014:titolo
//   ERROR versione-diversa
export function leggiEsito(stato, { commit, policy }) {
  const d = stato.description ?? '';
  const e = /^ERROR ([a-z0-9-]{3,60})$/.exec(d);
  if (e) return { esito: 'ERROR', motivo: e[1] };
  const m = /^(PASS|FAIL) (\d{1,3}) H(\d{1,3}) M(\d{1,3}) L(\d{1,3}) c=([0-9a-f]{7})(?: a=((?:\d{1,6}:[\w.-]{0,30})(?:,\d{1,6}:[\w.-]{0,30})*))?$/.exec(d);
  if (!m) return { esito: 'ERROR', motivo: 'risposta-non-leggibile' };
  const [High, Medium, Low] = [Number(m[3]), Number(m[4]), Number(m[5])];
  const score = Math.max(0, 100 - High * policy.pesi.High - Medium * policy.pesi.Medium - Low * policy.pesi.Low);
  const esito = score > policy.soglia && High === 0 ? 'PASS' : 'FAIL';
  if (m[6] !== commit.slice(0, 7)) return { esito: 'ERROR', motivo: 'commit-diverso' };
  if (score !== Number(m[2]) || esito !== m[1] || (esito === 'PASS') !== (stato.state === 'success')) return { esito: 'ERROR', motivo: 'risposta-incoerente' };
  const alert = (m[7] ?? '').split(',').filter(Boolean).map((x) => { const i = x.indexOf(':'); return { regola: x.slice(0, i), parametro: x.slice(i + 1) }; });
  return { esito, score, counts: { High, Medium, Low }, alert };
}

const SEGNO = '<!-- dast-ticket:';
export const leggiSegno = (body) => { const m = /<!-- dast-ticket:(stabile|demo) -->/.exec(body ?? ''); return m ? m[1] : null; };

export function corpoIssue({ r, versione, commit, linea, mitigazioni, urlRun }) {
  const righe = [`${SEGNO}${linea} -->`, `Il DAST su TEST ha bloccato la versione **${versione}** (commit \`${commit.slice(0, 7)}\`).`, '',
    `Punteggio **${r.score}**: High ${r.counts.High}, Medium ${r.counts.Medium}, Low ${r.counts.Low}.`, '',
    '| Problema | Regola ZAP | Parametro | Come correggere |', '|---|---|---|---|'];
  for (const a of r.alert) {
    const m = mitigazioni.regole[a.regola] ?? mitigazioni.predefinita;
    righe.push(`| ${m.nome} | ${a.regola} | ${a.parametro ? `\`${a.parametro}\`` : 'non indicato'} | ${m.correzione.replaceAll('|', '/')} |`);
  }
  righe.push('', 'ZAP indica il parametro, non la riga di codice: il punto esatto va cercato seguendo il parametro, anche nelle funzioni del database.',
    '', '**Per chiudere:** correzione con pull request, SAST, nuova release, installazione su TEST e nuovo DAST. Il SAST verde da solo non prova la correzione.',
    '', `Esecuzione: ${urlRun}. Il report completo resta su dast-zap-01.`);
  return righe.join('\n');
}

async function aggiornaIssue({ api, repo, policy, r, versione, commit, linea, mitigazioni, urlRun }) {
  const tutte = await api('GET', `/repos/${repo}/issues?labels=${encodeURIComponent(policy.etichetta_ticket)}&state=open&per_page=100`);
  // Solo quelle scritte dal workflow, della stessa linea di rilascio.
  const aperte = tutte.filter((i) => !i.pull_request && i.user?.login === 'github-actions[bot]' && leggiSegno(i.body) === linea);
  if (r.esito === 'PASS') {
    for (const i of aperte) {
      await api('POST', `/repos/${repo}/issues/${i.number}/comments`, { body: `Risolto nella versione ${versione}, commit \`${commit.slice(0, 7)}\`: DAST PASS ${r.score}. ${urlRun}` });
      await api('PATCH', `/repos/${repo}/issues/${i.number}`, { state: 'closed', state_reason: 'completed' });
    }
    return null;
  }
  const title = `DAST FAIL ${r.score} · ${versione} · High ${r.counts.High}, Medium ${r.counts.Medium}, Low ${r.counts.Low}`;
  const body = corpoIssue({ r, versione, commit, linea, mitigazioni, urlRun });
  if (aperte[0]) { await api('PATCH', `/repos/${repo}/issues/${aperte[0].number}`, { title, body }); return aperte[0].number; }
  try { await api('POST', `/repos/${repo}/labels`, { name: policy.etichetta_ticket, color: 'd73a4a' }); } catch (e) { if (e.status !== 422) throw e; }
  return (await api('POST', `/repos/${repo}/issues`, { title, body, labels: [policy.etichetta_ticket] })).number;
}

export async function attendi({ api, repo, policy, mitigazioni, versione, commit, deployment, urlRun, pausa, adesso = () => Date.now() }) {
  const { linea } = lineaVersione(versione, policy);
  const fine = adesso() + policy.attesa_minuti * 60000;
  let r = null;
  while (!r) {
    const stati = await api('GET', `/repos/${repo}/deployments/${deployment}/statuses?per_page=100`);
    // Il primo esito finale di un autore ammesso vale: gli stati successivi non lo cambiano.
    const s = stati.filter((x) => FINALI.includes(x.state) && policy.autori_esito.includes(x.creator?.login)).sort((a, b) => a.id - b.id)[0];
    if (s) r = leggiEsito(s, { commit, policy });
    else if (adesso() >= fine) {
      r = { esito: 'ERROR', motivo: 'nessuna-risposta' };
      // Chiude la richiesta, cosi' dast-zap-01 non la esegue in ritardo.
      await api('POST', `/repos/${repo}/deployments/${deployment}/statuses`, { state: 'inactive', description: 'richiesta scaduta' });
    } else await pausa(policy.intervallo_secondi * 1000);
  }
  const numero = r.esito === 'ERROR' ? null : await aggiornaIssue({ api, repo, policy, r, versione, commit, linea, mitigazioni, urlRun });
  await api('POST', `/repos/${repo}/statuses/${commit}`, { state: { PASS: 'success', FAIL: 'failure', ERROR: 'error' }[r.esito],
    context: policy.stato_commit, target_url: urlRun, description: r.esito === 'ERROR' ? `ERROR: ${r.motivo}` : `${r.esito} ${r.score}` });
  return { ...r, issue: numero };
}

// ---- riga di comando ----
const leggi = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
function uscita(o) {
  const righe = Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, righe);
}
function sommario(t) {
  console.log(t);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${t}\n`);
}

async function main() {
  const env = process.env;
  if (env.GITHUB_REF !== 'refs/heads/main') throw new Error('il workflow va avviato da main');
  const policy = leggi('.security/rilascio-policy.json');
  const c = { api: clientGithub(env.GITHUB_TOKEN), repo: env.GITHUB_REPOSITORY, policy, versione: env.VERSIONE };
  const cmd = process.argv[2];
  if (cmd === 'prepara') {
    const r = await prepara({ ...c, riferimento: env.RIFERIMENTO });
    uscita({ commit: r.commit, tag: r.tag, prerelease: r.prerelease });
    sommario(`Release ${r.tag} da ${r.ramo}, commit \`${r.commit}\`: SAST e test superati.`);
    return 0;
  }
  if (cmd === 'richiedi') {
    const r = await richiedi({ ...c, profilo: leggi('.security/dast-target.json'), runId: env.GITHUB_RUN_ID });
    uscita({ commit: r.commit, deployment: r.deployment });
    sommario(`Richiesta DAST registrata: ${r.tag}, commit \`${r.commit}\`. In attesa di dast-zap-01.`);
    return 0;
  }
  if (cmd === 'attendi') {
    const urlRun = `${env.GITHUB_SERVER_URL}/${c.repo}/actions/runs/${env.GITHUB_RUN_ID}`;
    const r = await attendi({ ...c, mitigazioni: leggi('.security/dast-mitigazioni.json'), commit: env.COMMIT, deployment: env.DEPLOYMENT, urlRun,
      pausa: (ms) => new Promise((ok) => { setTimeout(ok, ms); }) });
    sommario([`## DAST: ${r.esito}${r.score === undefined ? '' : ` ${r.score}`}`, '', r.motivo ? `Motivo: ${r.motivo}` : `High ${r.counts.High}, Medium ${r.counts.Medium}, Low ${r.counts.Low}`,
      r.issue ? `\nCosa correggere: issue #${r.issue}` : ''].join('\n'));
    return r.esito === 'PASS' ? 0 : 1;
  }
  console.error('uso: rilascio.mjs prepara|richiedi|attendi');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((c) => { process.exitCode = c; }, (e) => { console.error(`ERROR: ${e.message}`); process.exitCode = 1; });
}
