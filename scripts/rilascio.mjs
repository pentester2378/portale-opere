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
import { COMANDO, leggiComando } from './policy-gate.mjs';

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

// ---- accettazione del rischio (ADR-024) ----
const chiave = (a) => `${a.regola}:${a.parametro}`;
// La riga di esito e' limitata a 140 caratteri: se mancano difetti non si sa che cosa si accetta.
export const elencoCompleto = (r) => r.alert.length >= r.counts.High + r.counts.Medium + r.counts.Low;

// Un campo ripetuto e' ambiguo: vale come assente.
function campo(righe, nome) {
  const v = righe.filter((x) => x.startsWith(`${nome}:`)).map((x) => x.slice(nome.length + 1).trim());
  return v.length === 1 ? v[0] : null;
}

// null se il commento non e' un comando, altrimenti i dati con l'elenco degli errori.
export function leggiAccettazione(commento, { r, versione, commit, policy, adesso }) {
  // La durata massima si conta dalla data del commento, non da quella del rilascio.
  const cmd = leggiComando(commento, policy, new Date(commento.created_at));
  if (!cmd) return null;
  const errori = [...cmd.errori];
  // Chi amministra il repository puo' modificare i commenti altrui e l'autore non cambia.
  if (!commento.created_at || commento.created_at !== commento.updated_at) errori.push('commento modificato dopo la pubblicazione');
  const righe = String(commento.body).split(/\r?\n/).map((x) => x.trim());
  if (campo(righe, 'scadenza') === null || campo(righe, 'giustificazione') === null) errori.push('scadenza e giustificazione vanno indicate una volta sola');
  if (cmd.scadenza && cmd.scadenza <= new Date(adesso).toISOString().slice(0, 10)) errori.push(`accettazione scaduta il ${cmd.scadenza}`);
  if (campo(righe, 'versione') !== versione) errori.push(`versione diversa da ${versione}`);
  if (campo(righe, 'commit') !== commit.slice(0, 7)) errori.push(`commit diverso da ${commit.slice(0, 7)}`);
  const accettati = new Set((campo(righe, 'difetti') ?? '').split(',').map((x) => x.trim()));
  const scoperti = r.alert.map(chiave).filter((x) => !accettati.has(x));
  if (scoperti.length) errori.push(`difetti non accettati: ${scoperti.join(', ')}`);
  if (!elencoCompleto(r)) errori.push('elenco dei difetti incompleto nella risposta del DAST');
  return { errori, autore: commento.user?.login, scadenza: cmd.scadenza, giustificazione: testo(cmd.giustificazione) };
}
const testo = (x) => String(x ?? '').replace(/[|<>`\r\n]/g, ' ').slice(0, 1000);

async function tuttiICommenti(api, repo, numero) {
  const tutti = [];
  for (let pagina = 1; pagina <= 10; pagina += 1) {
    const c = await api('GET', `/repos/${repo}/issues/${numero}/comments?per_page=100&page=${pagina}`);
    tutti.push(...c);
    if (c.length < 100) break;
  }
  return tutti;
}

// Vale l'ultimo comando valido. Senza comandi validi si riportano i motivi del rifiuto.
async function cercaAccettazione({ api, repo, aperte, ...c }) {
  const letti = [];
  for (const i of aperte) letti.push(...(await tuttiICommenti(api, repo, i.number)).map((x) => leggiAccettazione(x, c)).filter(Boolean));
  const valida = letti.filter((a) => !a.errori.length).at(-1) ?? null;
  return { accettazione: valida, rifiuti: valida ? [] : letti.slice(-5).map((a) => `${testo(a.autore)}: ${a.errori.join('; ')}`) };
}

const SEGNO = '<!-- dast-ticket:';
export const leggiSegno = (body) => { const m = /<!-- dast-ticket:(stabile|demo) -->/.exec(body ?? ''); return m ? m[1] : null; };

export function corpoIssue({ r, versione, commit, linea, policy, mitigazioni, urlRun }) {
  const righe = [`${SEGNO}${linea} -->`, `Il DAST su TEST ha ${r.accettazione ? 'trovato difetti nella' : 'bloccato la'} versione **${versione}** (commit \`${commit.slice(0, 7)}\`).`, '',
    `Punteggio **${r.score}**: High ${r.counts.High}, Medium ${r.counts.Medium}, Low ${r.counts.Low}.`, '',
    '| Problema | Regola ZAP | Parametro | Come correggere |', '|---|---|---|---|'];
  for (const a of r.alert) {
    const m = mitigazioni.regole[a.regola] ?? mitigazioni.predefinita;
    righe.push(`| ${m.nome} | ${a.regola} | ${a.parametro ? `\`${a.parametro}\`` : 'non indicato'} | ${m.correzione.replaceAll('|', '/')} |`);
  }
  righe.push('', 'ZAP indica il parametro, non la riga di codice: il punto esatto va cercato seguendo il parametro, anche nelle funzioni del database.',
    '', '**Per chiudere:** correzione con pull request, SAST, nuova release, installazione su TEST e nuovo DAST. Il SAST verde da solo non prova la correzione.',
    '', `Esecuzione: ${urlRun}. Il report completo resta su dast-zap-01.`);
  if (r.accettazione) {
    righe.push('', '### Rischio accettato', '', '| Campo | Valore |', '|---|---|', `| Approvatore | ${r.accettazione.autore} |`,
      `| Scadenza | ${r.accettazione.scadenza} |`, `| Motivo | ${r.accettazione.giustificazione} |`, '',
      'La issue resta aperta: si chiude con una versione corretta.');
  } else if (elencoCompleto(r)) {
    righe.push('', '### Accettare il rischio (ADR-024)', '',
      'In alternativa alla correzione, solo l\'approvatore, dopo aver letto il report completo, scrive un commento con scadenza e motivo. Un commento modificato non vale: in caso di errore se ne scrive uno nuovo.',
      `Scadenza: massimo ${policy.giorni_massimi_eccezione} giorni. Motivo: almeno ${policy.lunghezza_minima_giustificazione} caratteri, con misure compensative e piano di correzione.`, '',
      '```', COMANDO, `versione: ${versione}`, `commit: ${commit.slice(0, 7)}`, `difetti: ${r.alert.map(chiave).join(', ')}`, 'scadenza: AAAA-MM-GG', 'giustificazione: ', '```', '',
      'Poi si ripristinano i dati di TEST e si avvia un nuovo `rilascio` della stessa versione: il DAST viene rifatto.');
  } else righe.push('', 'L\'elenco dei difetti e\' incompleto: il rischio non si puo\' accettare.');
  return righe.join('\n');
}

async function issueAperte({ api, repo, policy, linea }) {
  const tutte = await api('GET', `/repos/${repo}/issues?labels=${encodeURIComponent(policy.etichetta_ticket)}&state=open&per_page=100`);
  // Solo quelle scritte dal workflow, della stessa linea di rilascio.
  return tutte.filter((i) => !i.pull_request && i.user?.login === 'github-actions[bot]' && leggiSegno(i.body) === linea);
}

async function etichetta(api, repo, name, color) {
  try { await api('POST', `/repos/${repo}/labels`, { name, color }); } catch (e) { if (e.status !== 422) throw e; }
}

async function aggiornaIssue({ api, repo, policy, r, aperte, versione, commit, linea, mitigazioni, urlRun }) {
  if (r.esito === 'PASS') {
    for (const i of aperte) {
      await api('POST', `/repos/${repo}/issues/${i.number}/comments`, { body: `Risolto nella versione ${versione}, commit \`${commit.slice(0, 7)}\`: DAST PASS ${r.score}. ${urlRun}` });
      await api('PATCH', `/repos/${repo}/issues/${i.number}`, { state: 'closed', state_reason: 'completed' });
    }
    return null;
  }
  const title = `DAST ${r.esito} ${r.score} · ${versione} · High ${r.counts.High}, Medium ${r.counts.Medium}, Low ${r.counts.Low}`;
  const body = corpoIssue({ r, versione, commit, linea, policy, mitigazioni, urlRun });
  let numero = aperte[0]?.number;
  if (numero) await api('PATCH', `/repos/${repo}/issues/${numero}`, { title, body });
  else {
    await etichetta(api, repo, policy.etichetta_ticket, 'd73a4a');
    numero = (await api('POST', `/repos/${repo}/issues`, { title, body, labels: [policy.etichetta_ticket] })).number;
  }
  const rischio = policy.etichetta_rischio_accettato;
  if (r.accettazione) {
    await etichetta(api, repo, rischio, 'fbca04');
    await api('POST', `/repos/${repo}/issues/${numero}/labels`, { labels: [rischio] });
  } else {
    try { await api('DELETE', `/repos/${repo}/issues/${numero}/labels/${encodeURIComponent(rischio)}`); } catch (e) { if (e.status !== 404) throw e; }
  }
  return numero;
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
  let numero = null;
  if (r.esito !== 'ERROR') {
    const aperte = await issueAperte({ api, repo, policy, linea });
    if (r.esito === 'FAIL') {
      const a = await cercaAccettazione({ api, repo, aperte, r, versione, commit, policy, adesso: adesso() });
      r = { ...r, ...a, esito: a.accettazione ? 'PASS_CON_ECCEZIONE' : 'FAIL' };
    }
    numero = await aggiornaIssue({ api, repo, policy, r, aperte, versione, commit, linea, mitigazioni, urlRun });
  }
  await api('POST', `/repos/${repo}/statuses/${commit}`, { state: { PASS: 'success', PASS_CON_ECCEZIONE: 'success', FAIL: 'failure', ERROR: 'error' }[r.esito],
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
      r.accettazione ? `\n**Rischio accettato** da ${r.accettazione.autore} fino al ${r.accettazione.scadenza}.\n\nDifetti accettati: ${r.alert.map(chiave).join(', ')}\n\nMotivo: ${r.accettazione.giustificazione}` : '',
      r.rifiuti?.length ? `\nAccettazione del rischio non valida:\n${r.rifiuti.map((x) => `- ${x}`).join('\n')}` : '',
      r.issue ? `\nCosa correggere: issue #${r.issue}` : ''].join('\n'));
    return ['PASS', 'PASS_CON_ECCEZIONE'].includes(r.esito) ? 0 : 1;
  }
  console.error('uso: rilascio.mjs prepara|richiedi|attendi');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((c) => { process.exitCode = c; }, (e) => { console.error(`ERROR: ${e.message}`); process.exitCode = 1; });
}
