// Logica del release-policy-gate (CP1-ENFORCE, handoff 6.2): decisione, ticket, eccezioni.
// Funzioni pure, senza rete: le usa scripts/release-policy-gate.mjs (controller simulato in
// GitHub Actions) e le usera' il controller vero su dast-zap-01.
//
// Esiti: PASS, PASS_CON_ECCEZIONE, FAIL, ERROR.
// - ERROR: evidenze non integre o errore tecnico del gate. Mai derogabile.
// - FAIL: gate tecnico FAIL senza eccezione valida, o con riscontri non coperti dall'eccezione,
//   o con riscontri di strumenti non derogabili (segreti: gitleaks).
// - PASS_CON_ECCEZIONE: gate tecnico FAIL, ogni riscontro coperto da un'eccezione registrata,
//   non scaduta, approvata dall'approvatore della policy.
import crypto from 'node:crypto';

export const COMANDO = '/accetto-rischio';
const MARCA_TICKET = 'ticket-json';
const MARCA_ECCEZIONE = 'eccezione-json';

// Impronta di un riscontro: strumento, regola e file (non la riga, che cambia con le modifiche).
export function impronta(f) {
  return crypto.createHash('sha256').update(`${f.tool}|${f.rule}|${f.file}`).digest('hex').slice(0, 16);
}

export function riscontri(result) {
  return (result.findings ?? []).map((f) => ({
    impronta: impronta(f), strumento: f.tool, regola: f.rule, gravita: f.severity,
    file: f.file, riga: f.line, non_derogabile: Boolean(f.non_waivable),
  }));
}

// JSON nascosto in un commento HTML del testo dell'issue o di un commento.
export function incorpora(marca, oggetto) {
  return `<!-- ${marca}\n${JSON.stringify(oggetto).replace(/--/g, '\\u002d\\u002d')}\n-->`;
}
// Ricerca a posizioni fisse, senza espressioni regolari costruite a runtime
// (Semgrep detect-non-literal-regexp).
export function estrai(marca, testo) {
  const t = String(testo ?? '');
  const inizio = t.indexOf(`<!-- ${marca}\n`);
  if (inizio < 0) return null;
  const da = inizio + marca.length + 6;
  const fine = t.indexOf('\n-->', da);
  if (fine < 0) return null;
  try { return JSON.parse(t.slice(da, fine)); } catch { return null; }
}

// Comando dell'approvatore in un commento del ticket:
//   /accetto-rischio
//   scadenza: AAAA-MM-GG
//   giustificazione: testo
export function leggiComando(commento, policy, adesso = new Date()) {
  const testo = String(commento.body ?? '').replace(/\r/g, '');
  if (!testo.trimStart().startsWith(COMANDO)) return null;
  const errori = [];
  if (commento.user?.login !== policy.approvatore) {
    errori.push(`solo ${policy.approvatore} puo' accettare il rischio (autore: ${commento.user?.login ?? 'sconosciuto'})`);
  }
  const scad = testo.match(/^\s*scadenza:\s*(\d{4}-\d{2}-\d{2})\s*$/m)?.[1];
  const giust = testo.match(/^\s*giustificazione:\s*(.+)$/m)?.[1]?.trim();
  const oggi = new Date(Date.UTC(adesso.getUTCFullYear(), adesso.getUTCMonth(), adesso.getUTCDate()));
  if (!scad) errori.push('manca la riga "scadenza: AAAA-MM-GG"');
  else {
    const d = new Date(`${scad}T00:00:00Z`);
    const giorni = (d - oggi) / 86400000;
    if (Number.isNaN(giorni) || d.toISOString().slice(0, 10) !== scad) errori.push(`scadenza non valida: ${scad}`);
    else if (giorni < 1) errori.push('la scadenza deve essere futura');
    else if (giorni > policy.giorni_massimi_eccezione) errori.push(`scadenza oltre ${policy.giorni_massimi_eccezione} giorni`);
  }
  if (!giust) errori.push('manca la riga "giustificazione: ..."');
  else if (giust.length < policy.lunghezza_minima_giustificazione) errori.push(`giustificazione troppo breve (minimo ${policy.lunghezza_minima_giustificazione} caratteri)`);
  else if (giust.length > 1000) errori.push('giustificazione troppo lunga (massimo 1000 caratteri)');
  return { errori, approvatore: commento.user?.login, scadenza: scad, giustificazione: giust?.slice(0, 1000), commento_id: commento.id, data: commento.created_at };
}

// Eccezione registrata dal gate (solo commenti del bot di GitHub Actions contano).
export function eccezioniRegistrate(commenti, botLogin = 'github-actions[bot]') {
  return commenti.filter((c) => c.user?.login === botLogin && c.user?.type === 'Bot')
    .map((c) => estrai(MARCA_ECCEZIONE, c.body)).filter(Boolean);
}

export function eccezioneValida(registrate, adesso = new Date()) {
  const oggi = adesso.toISOString().slice(0, 10);
  const valide = registrate.filter((e) => e.scadenza > oggi && !e.revocata);
  return valide.length ? valide[valide.length - 1] : null;
}

export function decidi({ integrita, result, eccezione }) {
  if (integrita.esito !== 'PASS') return { esito: 'ERROR', motivo: `evidenze non integre: ${integrita.errori.slice(0, 3).join('; ')}`, riscontri: [] };
  if (result.verdict === 'ERROR') return { esito: 'ERROR', motivo: `errore tecnico del gate: ${(result.errors ?? []).slice(0, 3).join('; ')}`, riscontri: [] };
  const r = riscontri(result);
  if (result.verdict === 'PASS') return { esito: 'PASS', motivo: `gate tecnico PASS ${result.score}`, riscontri: r };
  const nonDerogabili = r.filter((x) => x.non_derogabile);
  if (nonDerogabili.length) return { esito: 'FAIL', motivo: `${nonDerogabili.length} riscontri non derogabili (segreti)`, riscontri: r };
  if (!eccezione) return { esito: 'FAIL', motivo: `gate tecnico FAIL ${result.score}, nessuna eccezione valida`, riscontri: r };
  const coperte = new Set(eccezione.impronte);
  const scoperti = r.filter((x) => !coperte.has(x.impronta));
  if (scoperti.length) return { esito: 'FAIL', motivo: `${scoperti.length} riscontri non coperti dall'eccezione`, riscontri: r, scoperti };
  return { esito: 'PASS_CON_ECCEZIONE', motivo: `gate tecnico FAIL ${result.score}, rischio accettato da ${eccezione.approvatore} fino al ${eccezione.scadenza}`, riscontri: r };
}

// Ticket in JSON (come nel Jira mock del controller vero).
export function ticketJson({ repository, pr, headSha, runId, result, decisione, eccezione }) {
  return {
    schema_version: 1,
    tipo: 'SAST',
    repository, pull_request: pr, head_sha: headSha, run_id: runId,
    esito_tecnico: result.verdict, punteggio: result.score, soglia: result.threshold,
    conteggi: result.counts,
    esito_gate: decisione.esito, motivo: decisione.motivo,
    riscontri: decisione.riscontri,
    eccezione: eccezione ? {
      approvatore: eccezione.approvatore, giustificazione: eccezione.giustificazione,
      scadenza: eccezione.scadenza, criticita: eccezione.criticita, registrata_il: eccezione.registrata_il,
    } : null,
  };
}

const cella = (s) => String(s ?? '').replace(/[|\n\r<>]/g, ' ').slice(0, 160);

export function corpoTicket(t) {
  const righe = [
    `Ticket SAST della PR #${t.pull_request} (release-policy-gate, controller simulato).`, '',
    '| Campo | Valore |', '|---|---|',
    `| Commit | \`${t.head_sha}\` |`,
    `| Run ci-security | ${t.run_id} |`,
    `| Gate tecnico | ${t.esito_tecnico} ${t.punteggio} (soglia > ${t.soglia}) |`,
    `| Conteggi | CRITICAL ${t.conteggi?.CRITICAL ?? 0} · HIGH ${t.conteggi?.HIGH ?? 0} · MEDIUM ${t.conteggi?.MEDIUM ?? 0} · LOW ${t.conteggi?.LOW ?? 0} |`,
    `| release-policy-gate | **${t.esito_gate}**: ${cella(t.motivo)} |`, '',
    '### Riscontri', '', '| Gravita | Strumento | Regola | File:riga | Impronta |', '|---|---|---|---|---|',
    ...t.riscontri.map((r) => `| ${r.gravita} | ${r.strumento} | \`${cella(r.regola)}\` | \`${cella(r.file)}:${r.riga ?? ''}\` | \`${r.impronta}\` |`),
    '',
  ];
  if (t.eccezione) {
    righe.push('### Rischio accettato', '', '| Campo | Valore |', '|---|---|',
      `| Criticita | ${cella(t.eccezione.criticita)} |`,
      `| Approvatore | ${cella(t.eccezione.approvatore)} |`,
      `| Giustificazione | ${cella(t.eccezione.giustificazione)} |`,
      `| Scadenza | ${t.eccezione.scadenza} |`, '');
  } else {
    righe.push('### Come procedere', '',
      '- **Strada A:** correggere il codice e aggiornare la PR; il gate rivaluta da solo.',
      '- **Strada B (eccezione):** solo l\'approvatore indipendente scrive in questo ticket:', '',
      '```', COMANDO, 'scadenza: AAAA-MM-GG', 'giustificazione: motivo, misure compensative, piano di correzione', '```', '',
      'Segreti (gitleaks) ed errori tecnici non sono derogabili.', '');
  }
  righe.push(incorpora(MARCA_TICKET, t));
  return righe.join('\n');
}

export function leggiTicket(body) { return estrai(MARCA_TICKET, body); }

export function commentoEccezione(e) {
  return [
    `**Eccezione registrata dal release-policy-gate.**`, '',
    `- Criticita: ${cella(e.criticita)}`,
    `- Approvatore: ${cella(e.approvatore)}`,
    `- Giustificazione: ${cella(e.giustificazione)}`,
    `- Scadenza: ${e.scadenza}`,
    `- Commit al momento dell'approvazione: \`${e.head_sha}\``,
    `- Riscontri coperti: ${e.impronte.map((i) => `\`${i}\``).join(', ')}`, '',
    'Un riscontro nuovo, non in questo elenco, riporta il gate a FAIL.', '',
    incorpora(MARCA_ECCEZIONE, e),
  ].join('\n');
}

export function criticita(riscontriElenco) {
  const ordine = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  const conta = Object.fromEntries(ordine.map((g) => [g, riscontriElenco.filter((r) => r.gravita === g).length]));
  return ordine.filter((g) => conta[g]).map((g) => `${conta[g]} ${g}`).join(', ') || 'nessuna';
}
