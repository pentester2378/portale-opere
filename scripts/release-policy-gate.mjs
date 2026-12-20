// Controller simulato del release-policy-gate (CP1-ENFORCE), eseguito in GitHub Actions dal
// workflow release-policy-gate.yml con il codice di main, mai con quello della PR.
//
//   node scripts/release-policy-gate.mjs trova            -> run da valutare (GITHUB_OUTPUT)
//   node scripts/release-policy-gate.mjs valuta --dir evidence
//
// "trova": dall'evento workflow_run (fine di ci-security) o issue_comment (comando
// /accetto-rischio nel ticket) ricava run, commit e PR. "valuta": riverifica le evidenze con il
// codice e la policy di main, apre o aggiorna il ticket (GitHub Issue con etichetta sast-ticket
// e ticket JSON), registra l'eccezione dell'approvatore, scrive il check release-policy-gate sul
// commit della PR.
// Limite della simulazione: il check e' scritto con GITHUB_TOKEN (app GitHub Actions); il
// controller vero su dast-zap-01 usera' una GitHub App dedicata (blocco E4).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verificaPacchetto } from './evidenze.mjs';
import {
  decidi, riscontri, ticketJson, corpoTicket, leggiTicket, leggiComando, eccezioniRegistrate,
  eccezioneValida, commentoEccezione, criticita, impronta,
} from './policy-gate.mjs';

export function clientGithub(token, base = 'https://api.github.com') {
  return async function api(method, percorso, body) {
    const res = await fetch(base + percorso, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const testo = await res.text();
    if (!res.ok) throw Object.assign(new Error(`${method} ${percorso}: HTTP ${res.status}`), { status: res.status });
    return testo ? JSON.parse(testo) : null;
  };
}

export async function trova({ nomeEvento, evento, repo, api, policy }) {
  if (nomeEvento === 'workflow_run') {
    const wr = evento.workflow_run;
    if (wr.path !== policy.workflow_evidenze) return { procedi: false, motivo: `workflow ${wr.path} ignorato` };
    if (wr.conclusion === 'cancelled') return { procedi: false, motivo: 'run annullata: arrivera\' quella successiva' };
    if (wr.head_repository?.full_name !== repo) {
      return { procedi: true, run_id: String(wr.id), head_sha: wr.head_sha, pr: null, fork: true };
    }
    return { procedi: true, run_id: String(wr.id), head_sha: wr.head_sha, pr: wr.pull_requests?.[0]?.number ?? null };
  }
  if (nomeEvento === 'issue_comment') {
    const t = leggiTicket(evento.issue?.body);
    if (!t || evento.issue?.pull_request) return { procedi: false, motivo: 'non e\' un ticket SAST' };
    const pull = await api('GET', `/repos/${repo}/pulls/${t.pull_request}`);
    if (pull.state !== 'open') return { procedi: false, motivo: `PR #${t.pull_request} non aperta` };
    const file = path.basename(policy.workflow_evidenze);
    const runs = await api('GET', `/repos/${repo}/actions/workflows/${file}/runs?head_sha=${pull.head.sha}&per_page=20`);
    const run = (runs.workflow_runs ?? []).filter((r) => r.status === 'completed' && r.conclusion !== 'cancelled')
      .sort((a, b) => b.id - a.id)[0];
    if (!run) return { procedi: false, motivo: 'ci-security non ancora completato per l\'ultimo commit' };
    return { procedi: true, run_id: String(run.id), head_sha: pull.head.sha, pr: t.pull_request };
  }
  return { procedi: false, motivo: `evento ${nomeEvento} non gestito` };
}

async function assicuraEtichetta(api, repo, nome, colore) {
  try { await api('POST', `/repos/${repo}/labels`, { name: nome, color: colore }); } catch (e) { if (e.status !== 422) throw e; }
}

export async function valuta({ ctx, dir, repo, api, policy, sastPolicyBuf, nomeEvento, evento, adesso = new Date() }) {
  const run = await api('GET', `/repos/${repo}/actions/runs/${ctx.run_id}`);
  const atteso = { repository: repo, run_id: String(run.id), run_attempt: run.run_attempt, head_sha: run.head_sha, event: run.event };
  if (ctx.pr) atteso.pull_request = ctx.pr;
  let integrita = verificaPacchetto(dir, { atteso, policyBuf: sastPolicyBuf });
  const errRun = [];
  if (run.path !== policy.workflow_evidenze) errRun.push(`run di un altro workflow: ${run.path}`);
  if (run.head_sha !== ctx.head_sha) errRun.push('commit della run diverso da quello atteso');
  if (run.repository?.full_name !== repo) errRun.push('run di un altro repository');
  if (ctx.fork) errRun.push('PR da fork: evidenze non accettate');
  if (errRun.length) integrita = { esito: 'ERROR', errori: [...errRun, ...integrita.errori] };
  const result = integrita.esito === 'PASS' ? JSON.parse(fs.readFileSync(path.join(dir, 'sast-result.json'), 'utf8')) : { verdict: 'ERROR', counts: {}, findings: [] };

  // Ticket della PR (uno per PR, aggiornato a ogni valutazione).
  let ticket = null;
  let commenti = [];
  const risposte = [];
  if (ctx.pr) {
    const issues = await api('GET', `/repos/${repo}/issues?labels=${encodeURIComponent(policy.etichetta_ticket)}&state=all&per_page=100`);
    ticket = issues.filter((i) => !i.pull_request && leggiTicket(i.body)?.pull_request === ctx.pr).sort((a, b) => b.number - a.number)[0] ?? null;
    if (ticket) commenti = await api('GET', `/repos/${repo}/issues/${ticket.number}/comments?per_page=100`);
  }

  // Comando dell'approvatore.
  if (nomeEvento === 'issue_comment' && ticket && evento.issue?.number === ticket.number) {
    const cmd = leggiComando(evento.comment, policy, adesso);
    const r = riscontri(result);
    if (cmd && cmd.errori.length) risposte.push(`Comando non accettato:\n${cmd.errori.map((e) => `- ${e}`).join('\n')}`);
    else if (cmd && integrita.esito !== 'PASS') risposte.push('Comando non accettato: evidenze non integre o errore tecnico, non derogabile.');
    else if (cmd && result.verdict !== 'FAIL') risposte.push(`Comando non necessario: gate tecnico ${result.verdict}.`);
    else if (cmd && r.some((x) => x.non_derogabile)) risposte.push('Comando non accettato: ci sono riscontri di segreti (gitleaks), non derogabili.');
    else if (cmd) {
      const e = { approvatore: cmd.approvatore, giustificazione: cmd.giustificazione, scadenza: cmd.scadenza,
        criticita: criticita(r), impronte: r.map((x) => x.impronta), head_sha: ctx.head_sha, run_id: ctx.run_id,
        commento_id: cmd.commento_id, registrata_il: adesso.toISOString() };
      const c = await api('POST', `/repos/${repo}/issues/${ticket.number}/comments`, { body: commentoEccezione(e) });
      commenti.push({ ...c, body: c?.body ?? commentoEccezione(e), user: c?.user ?? { login: 'github-actions[bot]', type: 'Bot' } });
    }
  }

  const eccezione = eccezioneValida(eccezioniRegistrate(commenti), adesso);
  const decisione = decidi({ integrita, result, eccezione });
  const tj = ticketJson({ repository: repo, pr: ctx.pr, headSha: ctx.head_sha, runId: ctx.run_id, result, decisione,
    eccezione: decisione.esito === 'PASS_CON_ECCEZIONE' ? eccezione : null });

  if (ctx.pr) {
    const titolo = `SAST ${decisione.esito} · PR #${ctx.pr} · ${criticita(decisione.riscontri)}`;
    if (decisione.esito !== 'PASS') {
      await assicuraEtichetta(api, repo, policy.etichetta_ticket, 'd73a4a');
      if (!ticket) {
        ticket = await api('POST', `/repos/${repo}/issues`, { title: titolo, body: corpoTicket(tj), labels: [policy.etichetta_ticket] });
        await api('POST', `/repos/${repo}/issues/${ctx.pr}/comments`, { body: `release-policy-gate: **${decisione.esito}**. Ticket SAST: #${ticket.number}` });
      } else {
        await api('PATCH', `/repos/${repo}/issues/${ticket.number}`, { title: titolo, body: corpoTicket(tj), state: 'open' });
      }
      if (decisione.esito === 'PASS_CON_ECCEZIONE') {
        await assicuraEtichetta(api, repo, policy.etichetta_rischio_accettato, 'fbca04');
        await api('POST', `/repos/${repo}/issues/${ticket.number}/labels`, { labels: [policy.etichetta_rischio_accettato] });
      }
    } else if (ticket && ticket.state === 'open') {
      await api('PATCH', `/repos/${repo}/issues/${ticket.number}`, { title: titolo, body: corpoTicket(tj) });
      await api('POST', `/repos/${repo}/issues/${ticket.number}/comments`, { body: `Risolto al commit \`${ctx.head_sha}\`: gate tecnico PASS ${result.score}. Ticket chiuso dal release-policy-gate.` });
      await api('PATCH', `/repos/${repo}/issues/${ticket.number}`, { state: 'closed', state_reason: 'completed' });
    }
    for (const r of risposte) await api('POST', `/repos/${repo}/issues/${ticket.number}/comments`, { body: r });
  }

  const ok = decisione.esito === 'PASS' || decisione.esito === 'PASS_CON_ECCEZIONE';
  const sommario = [`**${decisione.esito}**: ${decisione.motivo}`, '',
    ticket ? `Ticket SAST: #${ticket.number}` : 'Nessun ticket.', '',
    `Run ci-security ${ctx.run_id}; evidenze riverificate con il codice di main: ${integrita.esito}.`,
    'Controller simulato in GitHub Actions (CP1-ENFORCE); il controller vero usera\' una GitHub App dedicata.'].join('\n');
  await api('POST', `/repos/${repo}/check-runs`, { name: policy.nome_check, head_sha: ctx.head_sha, status: 'completed',
    conclusion: ok ? 'success' : 'failure', output: { title: `${decisione.esito} (${criticita(decisione.riscontri)})`, summary: sommario } });
  return { decisione, ticket: tj, numeroTicket: ticket?.number ?? null };
}

// ---- riga di comando ----
async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const policy = JSON.parse(fs.readFileSync('.security/release-policy.json', 'utf8'));
  const evento = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const nomeEvento = process.env.GITHUB_EVENT_NAME;
  const api = clientGithub(process.env.GITHUB_TOKEN);
  const cmd = process.argv[2];
  if (cmd === 'trova') {
    const t = await trova({ nomeEvento, evento, repo, api, policy });
    console.log(t.procedi ? `Run ${t.run_id}, commit ${t.head_sha}, PR ${t.pr ?? '-'}` : `Nulla da valutare: ${t.motivo}`);
    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `procedi=${t.procedi}\nrun_id=${t.run_id ?? ''}\nhead_sha=${t.head_sha ?? ''}\npr=${t.pr ?? ''}\nfork=${t.fork ? 'true' : 'false'}\n`);
    }
    return 0;
  }
  if (cmd === 'valuta') {
    const i = process.argv.indexOf('--dir');
    const ctx = { run_id: process.env.RUN_ID, head_sha: process.env.HEAD_SHA, pr: process.env.PR ? Number(process.env.PR) : null, fork: process.env.FORK === 'true' };
    const { decisione, ticket, numeroTicket } = await valuta({ ctx, dir: i > 0 ? process.argv[i + 1] : 'evidence', repo, api, policy,
      sastPolicyBuf: fs.readFileSync('.security/sast-policy.json'), nomeEvento, evento });
    fs.writeFileSync('ticket.json', JSON.stringify(ticket, null, 2) + '\n');
    const righe = [`## release-policy-gate: ${decisione.esito}`, '', decisione.motivo, '', numeroTicket ? `Ticket: #${numeroTicket}` : ''];
    console.log(righe.join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, righe.join('\n') + '\n');
    return 0;
  }
  console.error('uso: release-policy-gate.mjs trova|valuta');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((c) => { process.exitCode = c; }, (e) => { console.error(`ERROR: ${e.message}`); process.exitCode = 1; });
}

export { impronta };
