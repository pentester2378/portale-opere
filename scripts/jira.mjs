// Tracciamento dei gate su Jira (ADR-025), eseguito in GitHub Actions con il codice di main.
//
//   node scripts/jira.mjs verifica      -> prova il collegamento, non scrive nulla
//   node scripts/jira.mjs sincronizza   -> riporta su Jira gli esiti di SAST, DAST e approvazione
//
// Legge gli esiti da GitHub, li confronta con i ticket e corregge le differenze: ripeterlo non crea
// doppioni. Un ticket per versione e uno per ogni issue sast-ticket o dast-ticket. Jira e' una copia:
// qui non si legge nessuna decisione da Jira. Due esecuzioni insieme possono creare doppioni: il
// workflow deve metterle in coda.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { clientGithub } from './release-policy-gate.mjs';
import { leggiTicket, criticita } from './policy-gate.mjs';
import { leggiSegno, lineaVersione } from './rilascio.mjs';

const BOT = 'github-actions[bot]';
const senzaControlli = (x, max) => String(x ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, max);
const pulito = (x, max = 250) => senzaControlli(x, max).trim();
const quando = (x) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(x ?? '') ? `${x.slice(0, 10)} ${x.slice(11, 16)} UTC` : 'data non disponibile');

// ---- configurazione e accesso a Jira ----
export function leggiConfigurazione(env) {
  const errori = [];
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(env.JIRA_CLOUD_ID ?? '')) errori.push('JIRA_CLOUD_ID');
  if (!/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(env.JIRA_SITO ?? '')) errori.push('JIRA_SITO');
  if (!/^[A-Z][A-Z0-9_]{1,9}$/.test(env.JIRA_PROGETTO ?? '')) errori.push('JIRA_PROGETTO');
  if (!/^[\x21-\x7e]{20,}$/.test(env.JIRA_TOKEN ?? '')) errori.push('JIRA_TOKEN');
  // Solo i nomi: i valori non vanno mai nei log.
  if (errori.length) throw new Error(`configurazione di Jira assente o non valida: ${errori.join(', ')}`);
  return { cloudId: env.JIRA_CLOUD_ID, sito: env.JIRA_SITO, progetto: env.JIRA_PROGETTO, token: env.JIRA_TOKEN };
}

class ErroreJira extends Error {
  constructor(messaggio, status) { super(messaggio); this.status = status; }
}
const aspetta = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
export function clientJira({ cloudId, token }, { fetch: f = fetch, pausa = aspetta } = {}) {
  return async function jira(method, percorso, body) {
    for (let tentativo = 1; ; tentativo += 1) {
      const res = await f(`https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3${percorso}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { authorization: `Bearer ${token}`, accept: 'application/json',
          // Senza lingua Jira ne sceglie una sua per i messaggi. Inglese: in un'altra i nomi dei tipi potrebbero essere tradotti.
          'accept-language': 'en-US', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const testo = await res.text();
      if (res.ok) return testo ? JSON.parse(testo) : null;
      // 429: la richiesta non e' stata eseguita. 5xx: si ripete solo la lettura, una scrittura potrebbe essere riuscita.
      if (tentativo < 3 && (res.status === 429 || (res.status >= 500 && method === 'GET'))) {
        await pausa(Math.min(Number(res.headers.get('retry-after')) || tentativo * 2, 30) * 1000);
        continue;
      }
      let motivo = '';
      try { const e = JSON.parse(testo); motivo = [...(e.errorMessages ?? []), ...Object.entries(e.errors ?? {}).map(([k, v]) => `${k}: ${v}`)].join('; '); } catch { /* risposta non JSON */ }
      throw new ErroreJira(`Jira ${method} ${percorso.split('?')[0]}: HTTP ${res.status}${motivo ? ` (${pulito(motivo, 300)})` : ''}`, res.status);
    }
  };
}

// ---- testo dei ticket (Atlassian Document Format) ----
const txt = (t, href) => ({ type: 'text', text: senzaControlli(t, 1500) || '-', ...(href ? { marks: [{ type: 'link', attrs: { href } }] } : {}) });
const par = (...x) => ({ type: 'paragraph', content: x.map((v) => (typeof v === 'string' ? txt(v) : v)) });
const titolo = (t) => ({ type: 'heading', attrs: { level: 3 }, content: [txt(t)] });
const tabella = (intestazioni, righe) => ({ type: 'table', content: [
  { type: 'tableRow', content: intestazioni.map((t) => ({ type: 'tableHeader', content: [par(t)] })) },
  ...righe.map((r) => ({ type: 'tableRow', content: r.map((t) => ({ type: 'tableCell', content: [par(t)] })) }))] });
const doc = (...content) => ({ type: 'doc', version: 1, content });
export const soloTesto = (n) => (!n ? '' : n.type === 'text' ? n.text : (n.content ?? []).map(soloTesto).join('\n'));

// ---- lettura degli esiti da GitHub ----
async function pagine(api, percorso, estrai = (x) => x) {
  const tutti = [];
  for (let p = 1; p <= 10; p += 1) {
    const r = estrai(await api('GET', `${percorso}${percorso.includes('?') ? '&' : '?'}per_page=100&page=${p}`)) ?? [];
    tutti.push(...r);
    if (r.length < 100) break;
  }
  return tutti;
}

async function approvazione({ api, repo, jp, rp, run }) {
  const voti = (await api('GET', `/repos/${repo}/actions/runs/${run.id}/approvals`))
    .filter((v) => (v.environments ?? []).some((e) => e.name === rp.ambiente_autorizzazione));
  const jobs = await pagine(api, `/repos/${repo}/actions/runs/${run.id}/jobs`, (x) => x.jobs);
  const job = jobs.find((j) => j.name === jp.job_autorizzazione);
  const voto = voti.at(-1);
  if (voto?.state === 'rejected') return { stato: 'rifiutata', da: voto.user?.login, il: job?.completed_at };
  if (voto?.state === 'approved' && job?.conclusion === 'success') return { stato: 'approvata', da: voto.user?.login, il: job.completed_at };
  return { stato: run.status === 'completed' ? 'non data' : 'in attesa' };
}

async function leggiVersione({ api, repo, jp, rp, release }) {
  const versione = release.tag_name.slice(1);
  const { linea } = lineaVersione(versione, rp);
  const { sha } = await api('GET', `/repos/${repo}/commits/${release.tag_name}`);
  const check = (await api('GET', `/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(jp.check_sast)}&filter=latest&per_page=100`)).check_runs
    .filter((c) => c.app?.slug === 'github-actions').sort((a, b) => b.id - a.id)[0];
  const sast = /^(PASS|FAIL|PASS_CON_ECCEZIONE|ERROR)( \([\w ,]{1,80}\))?$/.test(check?.output?.title ?? '') ? check.output.title : 'non disponibile';
  const stati = (await pagine(api, `/repos/${repo}/commits/${sha}/statuses`))
    .filter((s) => s.context === rp.stato_commit && s.creator?.login === BOT).sort((a, b) => a.id - b.id);
  const tentativi = [];
  for (const s of stati) {
    const base = `https://github.com/${repo}/actions/runs/`;
    const id = (s.target_url ?? '').startsWith(base) ? s.target_url.slice(base.length) : '';
    if (!/^\d{1,20}$/.test(id) || !/^((PASS|FAIL|PASS_CON_ECCEZIONE) \d{1,3}|ERROR: [a-z0-9-]{3,60})$/.test(s.description ?? '')) continue;
    const run = await api('GET', `/repos/${repo}/actions/runs/${id}`);
    // Due versioni possono avere lo stesso commit: conta il titolo dell'esecuzione.
    if (run.path !== jp.workflow_rilascio || run.display_title !== `Rilascio ${versione}`) continue;
    const passato = s.description.startsWith('PASS');
    tentativi.push({ run: id, url: s.target_url, dast: s.description, il: s.created_at,
      approvazione: passato ? await approvazione({ api, repo, jp, rp, run }) : { stato: 'non richiesta' } });
  }
  return { versione, linea, commit: sha, url: `https://github.com/${repo}/releases/tag/${release.tag_name}`, pubblicata: release.published_at, sast, tentativi };
}

// La issue DAST e' scritta da rilascio.mjs: si leggono solo le righe con quel formato.
export function leggiIssueDast(issue) {
  const t = /^DAST (FAIL|PASS_CON_ECCEZIONE) (\d{1,3}) · (\d[\w.-]{0,30}) · (High \d+, Medium \d+, Low \d+)$/.exec(issue.title ?? '');
  if (!t || !leggiSegno(issue.body)) return null;
  const righe = issue.body.split(/\r?\n/);
  const difetti = righe.map((r) => /^\| (.+?) \| (\d{1,6}) \| (?:`([^`]*)`|non indicato) \| (.+) \|$/.exec(r)).filter(Boolean)
    .map((m) => [m[1], m[2], m[3] || 'non indicato', m[4]]);
  const valore = (k) => righe.find((r) => r.startsWith(`| ${k} | `) && r.endsWith(' |'))?.slice(k.length + 5, -2);
  const scadenza = valore('Scadenza');
  const rischio = righe.includes('### Rischio accettato') && /^\d{4}-\d{2}-\d{2}$/.test(scadenza ?? '')
    ? { da: valore('Approvatore'), scadenza, motivo: valore('Motivo') } : null;
  return { gate: 'DAST', versione: t[3], oggetto: `versione ${t[3]}`, esito: `${t[1]} ${t[2]}`, conteggi: t[4], intestazioni: ['Problema', 'Regola ZAP', 'Parametro', 'Come correggere'], difetti, rischio };
}

const GRAVITA = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const peso = (r) => { const i = GRAVITA.indexOf(r.gravita); return i < 0 ? GRAVITA.length : i; };
export function leggiIssueSast(issue) {
  const t = leggiTicket(issue.body);
  if (!t || !Array.isArray(t.riscontri)) return null;
  const e = t.eccezione;
  return { gate: 'SAST', versione: null, oggetto: `PR #${Number(t.pull_request)}`, esito: `${t.esito_gate}${t.punteggio === undefined ? '' : ` ${t.punteggio}`}`, conteggi: criticita(t.riscontri),
    intestazioni: ['Gravità', 'Strumento', 'Regola', 'File e riga'],
    // I piu' gravi in cima: restano visibili anche quando l'elenco viene accorciato.
    difetti: [...t.riscontri].sort((a, b) => peso(a) - peso(b)).map((r) => [r.gravita, r.strumento, r.regola, `${r.file}:${r.riga ?? '-'}`]),
    rischio: e && /^\d{4}-\d{2}-\d{2}$/.test(e.scadenza ?? '') ? { da: e.approvatore, scadenza: e.scadenza, motivo: e.giustificazione } : null };
}

export async function leggiGithub({ api, repo, jp, rp, sp }) {
  const nuovo = (d) => Date.parse(d) >= Date.parse(jp.attivo_dal);
  const versioni = [];
  const releases = (await pagine(api, `/repos/${repo}/releases`)).filter((r) => !r.draft && r.author?.login === BOT && nuovo(r.published_at));
  for (const release of releases) versioni.push(await leggiVersione({ api, repo, jp, rp, release }));
  const difetti = [];
  for (const [etichetta, leggi] of [[sp.etichetta_ticket, leggiIssueSast], [rp.etichetta_ticket, leggiIssueDast]]) {
    const issues = await pagine(api, `/repos/${repo}/issues?labels=${encodeURIComponent(etichetta)}&state=all`);
    for (const i of issues.filter((x) => !x.pull_request && x.user?.login === BOT && nuovo(x.created_at))) {
      const d = leggi(i);
      if (d) difetti.push({ ...d, numero: i.number, aperta: i.state === 'open', url: `https://github.com/${repo}/issues/${i.number}` });
    }
  }
  return { versioni: versioni.sort((a, b) => Date.parse(a.pubblicata) - Date.parse(b.pubblicata)), difetti: difetti.sort((a, b) => a.numero - b.numero) };
}

// ---- contenuto atteso dei ticket ----
const autorizzata = (v) => v.tentativi.at(-1)?.approvazione.stato === 'approvata';
const testoApprovazione = (a) => (a.da ? `${a.stato} da ${a.da}, ${quando(a.il)}` : a.stato);

const testoTitolo = (stato) => (['approvata', 'rifiutata'].includes(stato) ? stato : `approvazione ${stato}`);
export function ticketVersione(v, versioni, jp) {
  const ultimo = v.tentativi.at(-1);
  const superata = versioni.slice(versioni.indexOf(v) + 1).find((x) => x.linea === v.linea && autorizzata(x));
  const approvazione = ultimo ? (ultimo.approvazione.stato === 'non richiesta' ? 'non richiesta: bloccata dal DAST' : testoApprovazione(ultimo.approvazione)) : 'in attesa del DAST';
  const eventi = v.tentativi.flatMap((t) => {
    const e = [{ marca: `[DAST ${t.run}]`, corpo: doc(par(`[DAST ${t.run}] ${t.dast}, ${quando(t.il)}. `, txt('Esecuzione', t.url))) }];
    if (['approvata', 'rifiutata'].includes(t.approvazione.stato)) e.push({ marca: `[Approvazione ${t.run}]`, corpo: doc(par(`[Approvazione ${t.run}] ${testoApprovazione(t.approvazione)}. `, txt('Esecuzione', t.url))) });
    return e;
  });
  return {
    chiave: `versione-${v.versione}`, tipi: jp.tipi_versione, chiuso: autorizzata(v) || Boolean(superata), etichette: [], togli: [], scadenza: undefined, eventi,
    titolo: `Versione ${v.versione}: SAST ${v.sast.split(' ')[0]}, DAST ${ultimo?.dast ?? 'in attesa'}, ${testoTitolo(ultimo?.approvazione.stato ?? 'in attesa')}`,
    corpo: doc(
      par('Versione ', txt(v.versione, v.url), `, commit ${v.commit.slice(0, 7)}.`),
      tabella(['Gate', 'Esito'], [['SAST', v.sast], ['DAST', ultimo ? `${ultimo.dast}, ${quando(ultimo.il)}` : 'in attesa'], ['Approvazione', approvazione]]),
      ...(superata ? [par(`Superata dalla versione ${superata.versione}, autorizzata.`)] : []),
      par('Scritto da GitHub. Le modifiche fatte qui non approvano e non sbloccano nulla.')),
  };
}

const MAX_RIGHE = 30;
// "Chiuso" e non "corretto": una issue si puo' chiudere anche a mano.
const situazione = (d) => (!d.aperta ? 'Chiuso su GitHub, gate' : d.rischio ? 'Rischio accettato, gate' : 'Bloccato dal gate');
export function ticketDifetto(d, jp) {
  const r = d.rischio;
  return {
    chiave: `issue-${d.numero}`, tipi: jp.tipi_difetto, chiuso: !d.aperta,
    // A issue chiusa etichetta e scadenza restano come sono: fanno parte della storia.
    etichette: [d.gate.toLowerCase(), ...(r ? [jp.etichetta_rischio_accettato] : [])], togli: !r && d.aperta ? [jp.etichetta_rischio_accettato] : [],
    scadenza: r ? r.scadenza : (d.aperta ? null : undefined),
    eventi: r ? [{ marca: `[Rischio ${d.oggetto} ${r.scadenza}]`, corpo: doc(par(`[Rischio ${d.oggetto} ${r.scadenza}] Rischio accettato da ${pulito(r.da, 60)} fino al ${r.scadenza}. Motivo: ${pulito(r.motivo, 1000)}`)) }] : [],
    titolo: pulito(`Difetto ${d.gate}, ${d.oggetto}: ${d.esito} (${d.conteggi})`),
    corpo: doc(
      par(`${situazione(d)} ${d.gate}: ${d.oggetto}, ${d.esito}. `, txt(`Issue GitHub #${d.numero}`, d.url), d.aperta ? ', aperta.' : ', chiusa.'),
      tabella(d.intestazioni, d.difetti.slice(0, MAX_RIGHE).map((x) => x.map((y) => pulito(y)))),
      ...(d.difetti.length > MAX_RIGHE ? [par(`Altri ${d.difetti.length - MAX_RIGHE} nella issue.`)] : []),
      ...(r ? [titolo('Rischio accettato'), tabella(['Campo', 'Valore'], [['Approvatore', pulito(r.da, 60)], ['Scadenza', r.scadenza], ['Motivo', pulito(r.motivo, 1000)]])] : []),
      par('Scritto da GitHub. Correzione e accettazione del rischio avvengono su GitHub, non qui.')),
  };
}

// ---- confronto e aggiornamento ----
const CAMPI = ['summary', 'description', 'labels', 'status', 'duedate', 'creator', 'issuelinks'];

async function cerca({ jira, progetto, jp }) {
  const tutti = [];
  let nextPageToken;
  do {
    const r = await jira('POST', '/search/jql', { jql: `project = "${progetto}" AND labels = "${jp.etichetta_comune}" ORDER BY created ASC`, fields: CAMPI, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) });
    tutti.push(...(r.issues ?? []));
    nextPageToken = r.nextPageToken;
  } while (nextPageToken && tutti.length < 2000);
  return tutti;
}

// Tipi che l'account puo' creare in questo progetto. La lettura del progetto non li riporta sempre.
export async function tipiTicket({ jira, progetto }) {
  const tutti = [];
  for (let inizio = 0; inizio < 200;) {
    const r = await jira('GET', `/issue/createmeta/${progetto}/issuetypes?startAt=${inizio}&maxResults=50`);
    const pagina = r?.issueTypes ?? r?.createMetaIssueType ?? [];
    tutti.push(...pagina);
    inizio += pagina.length;
    if (!pagina.length || inizio >= (r.total ?? 0)) break;
  }
  if (!tutti.length) throw new Error(`l'account non puo' creare ticket nel progetto ${progetto}: controllare ruolo e permessi`);
  return tutti.filter((t) => !t.subtask);
}

// Il nome puo' essere tradotto nella lingua del sito: vale anche quello originale.
export const scegliTipo = (tipi, nomi) => nomi.map((n) => tipi.find((t) => t.name === n || t.untranslatedName === n)).find(Boolean);
const elenco = (tipi) => tipi.map((t) => pulito(t.name, 40)).join(', ') || 'nessuno';

async function sposta(jira, chiave, categoria) {
  const { transitions } = await jira('GET', `/issue/${chiave}/transitions`);
  const t = transitions.find((x) => x.to?.statusCategory?.key === categoria);
  if (!t) throw new Error(`${chiave}: nessun passaggio verso uno stato "${categoria}"`);
  await jira('POST', `/issue/${chiave}/transitions`, { transition: { id: t.id } });
}

async function commenti(jira, chiave, autore) {
  const tutti = [];
  for (let inizio = 0; inizio < 1000;) {
    const r = await jira('GET', `/issue/${chiave}/comment?startAt=${inizio}&maxResults=100`);
    tutti.push(...r.comments);
    inizio += r.comments.length;
    if (!r.comments.length || inizio >= r.total) break;
  }
  // Contano solo quelli scritti dall'account che ha creato il ticket.
  return tutti.filter((c) => c.author?.accountId === autore).map((c) => soloTesto(c.body));
}

async function allinea({ jira, progetto, jp, tipi, trovati, voluto }) {
  const etichette = [jp.etichetta_comune, voluto.chiave, ...voluto.etichette];
  let t = trovati.find((x) => x.fields.labels.includes(voluto.chiave));
  const azioni = [];
  if (!t) {
    const tipo = scegliTipo(tipi, voluto.tipi);
    if (!tipo) throw new Error(`tipo di ticket assente nel progetto: serve ${voluto.tipi.join(' o ')}, presenti ${elenco(tipi)}`);
    const { id, key } = await jira('POST', '/issue', { fields: { project: { key: progetto }, issuetype: { id: tipo.id }, summary: voluto.titolo, description: voluto.corpo, labels: etichette, ...(voluto.scadenza ? { duedate: voluto.scadenza } : {}) } });
    t = { id, key, ...(await jira('GET', `/issue/${key}?fields=${CAMPI.join(',')}`)) };
    trovati.push(t);
    azioni.push('creato');
  } else {
    const f = t.fields;
    const fields = {};
    if (f.summary !== voluto.titolo) fields.summary = voluto.titolo;
    if (soloTesto(f.description) !== soloTesto(voluto.corpo)) fields.description = voluto.corpo;
    if (voluto.scadenza !== undefined && (f.duedate ?? null) !== voluto.scadenza) fields.duedate = voluto.scadenza;
    // Le etichette messe a mano restano.
    const labels = [...etichette.filter((e) => !f.labels.includes(e)).map((add) => ({ add })), ...voluto.togli.filter((e) => f.labels.includes(e)).map((remove) => ({ remove }))];
    if (Object.keys(fields).length || labels.length) {
      await jira('PUT', `/issue/${t.key}`, { ...(Object.keys(fields).length ? { fields } : {}), ...(labels.length ? { update: { labels } } : {}) });
      azioni.push('aggiornato');
    }
  }
  if (voluto.eventi.length) {
    const scritti = azioni.includes('creato') ? [] : await commenti(jira, t.key, t.fields.creator?.accountId);
    for (const e of voluto.eventi.filter((x) => !scritti.some((s) => s.startsWith(x.marca)))) {
      await jira('POST', `/issue/${t.key}/comment`, { body: e.corpo });
      azioni.push('commento');
    }
  }
  const chiuso = t.fields.status?.statusCategory?.key === 'done';
  if (voluto.chiuso && !chiuso) { await sposta(jira, t.key, 'done'); azioni.push('completato'); }
  if (!voluto.chiuso && chiuso) {
    await sposta(jira, t.key, 'new');
    await jira('POST', `/issue/${t.key}/comment`, { body: doc(par('Riaperto: su GitHub il gate non è ancora superato.')) });
    azioni.push('riaperto');
  }
  return { key: t.key, ticket: t, azioni };
}

async function collega({ jira, jp, a, b }) {
  const gia = (a.fields.issuelinks ?? []).some((l) => [l.inwardIssue?.key, l.outwardIssue?.key].includes(b.key));
  if (gia) return false;
  await jira('POST', '/issueLink', { type: { name: jp.collegamento }, inwardIssue: { key: a.key }, outwardIssue: { key: b.key } });
  return true;
}

// Il numero del ticket nella issue serve a chi legge: la ricerca dei doppioni usa le etichette di Jira.
async function annotaIssue({ api, repo, sito, numero, key }) {
  const segno = `<!-- jira:${key} -->`;
  const c = await pagine(api, `/repos/${repo}/issues/${numero}/comments`);
  if (c.some((x) => x.user?.login === BOT && x.body?.includes(segno))) return;
  await api('POST', `/repos/${repo}/issues/${numero}/comments`, { body: `${segno}\nTicket Jira: [${key}](${sito}/browse/${key}). Jira mostra lo stato, le decisioni restano qui.` });
}

export async function sincronizza({ api, jira, repo, sito, progetto, jp, rp, sp, pausa = aspetta }) {
  const { versioni, difetti } = await leggiGithub({ api, repo, jp, rp, sp });
  const tipi = await tipiTicket({ jira, progetto });
  const trovati = await cerca({ jira, progetto, jp });
  const esiti = [];
  const errori = [];
  const chiavi = new Map();
  // Un ticket che non si riesce a scrivere non ferma gli altri.
  const prova = async (nome, fn) => { try { await fn(); } catch (e) { errori.push(`${nome}: ${e.message}`); } };
  for (const v of versioni) {
    await prova(`versione ${v.versione}`, async () => {
      const r = await allinea({ jira, progetto, jp, tipi, trovati, voluto: ticketVersione(v, versioni, jp) });
      chiavi.set(v.versione, r.ticket);
      esiti.push({ oggetto: `versione ${v.versione}`, key: r.key, azioni: r.azioni });
    });
  }
  for (const d of difetti) {
    await prova(`issue #${d.numero}`, async () => {
      const r = await allinea({ jira, progetto, jp, tipi, trovati, voluto: ticketDifetto(d, jp) });
      esiti.push({ oggetto: `issue #${d.numero} (${d.gate})`, key: r.key, azioni: r.azioni });
      await annotaIssue({ api, repo, sito, numero: d.numero, key: r.key });
      const v = d.versione && chiavi.get(d.versione);
      if (v && await collega({ jira, jp, a: r.ticket, b: v })) r.azioni.push('collegato');
    });
  }
  // La ricerca di Jira si aggiorna in ritardo: si aspetta che trovi i ticket nuovi, altrimenti
  // l'esecuzione successiva li creerebbe di nuovo.
  const nuovi = esiti.filter((e) => e.azioni.includes('creato')).map((e) => e.key);
  for (let s = 0; nuovi.length; s += 3) {
    const visti = new Set((await cerca({ jira, progetto, jp })).map((t) => t.key));
    if (nuovi.every((k) => visti.has(k))) break;
    if (s >= jp.attesa_indice_secondi) { errori.push(`ticket creati ma non ancora visibili nella ricerca: ${nuovi.filter((k) => !visti.has(k)).join(', ')}`); break; }
    await pausa(3000);
  }
  return { esiti, errori };
}

// ---- riga di comando ----
const leggi = (f) => JSON.parse(fs.readFileSync(`.security/${f}`, 'utf8'));
function sommario(t) {
  console.log(t);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${t}\n`);
}

async function main() {
  const env = process.env;
  const cmd = process.argv[2];
  if (!['verifica', 'sincronizza'].includes(cmd)) { console.error('uso: jira.mjs verifica|sincronizza'); return 2; }
  if (env.GITHUB_REF !== 'refs/heads/main') throw new Error('il workflow va avviato da main');
  const conf = leggiConfigurazione(env);
  const jira = clientJira(conf);
  const jp = leggi('jira-policy.json');
  if (cmd === 'verifica') {
    const tipi = await tipiTicket({ jira, progetto: conf.progetto });
    const mancano = [jp.tipi_versione, jp.tipi_difetto].filter((x) => !scegliTipo(tipi, x));
    if (mancano.length) throw new Error(`tipi di ticket assenti nel progetto ${conf.progetto}: serve ${mancano.map((x) => x.join(' o ')).join('; ')}, presenti ${elenco(tipi)}`);
    const n = (await cerca({ jira, progetto: conf.progetto, jp })).length;
    sommario(`## Jira: collegamento riuscito\n\nProgetto ${conf.progetto}, tipi di ticket: ${elenco(tipi)}. Ticket gia' scritti da GitHub: ${n}.`);
    return 0;
  }
  const { esiti, errori } = await sincronizza({ api: clientGithub(env.GITHUB_TOKEN), jira, repo: env.GITHUB_REPOSITORY, sito: conf.sito, progetto: conf.progetto, jp, rp: leggi('rilascio-policy.json'), sp: leggi('release-policy.json') });
  sommario(['## Ticket Jira', '', ...(esiti.length ? ['| Oggetto | Ticket | Azioni |', '|---|---|---|', ...esiti.map((e) => `| ${e.oggetto} | [${e.key}](${conf.sito}/browse/${e.key}) | ${e.azioni.join(', ') || 'già allineato'} |`)] : [errori.length ? 'Nessun ticket aggiornato: vedi gli avvisi.' : 'Nessuna versione o issue da riportare.'])].join('\n'));
  if (errori.length) throw new Error(errori.join(' | '));
  return 0;
}

// Negli avvii automatici un guasto di Jira e' un avviso: l'esito dei gate non cambia (ADR-025).
export function esitoErrore(messaggio, env) {
  const m = pulito(messaggio, 1500).replaceAll('%', '%25');
  return env.JIRA_SOLO_AVVISO === 'true' ? { codice: 0, riga: `::warning title=Jira non aggiornato::${m}. I gate non cambiano: avviare a mano ticket-jira.` } : { codice: 1, riga: `::error title=Jira::${m}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((c) => { process.exitCode = c; }, (e) => { const r = esitoErrore(e.message, process.env); console.log(r.riga); process.exitCode = r.codice; });
}
