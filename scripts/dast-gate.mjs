// Gate DAST della demo (scenario S2): legge il report JSON di ZAP (traditional-json) e calcola
// il punteggio con la stessa forma del gate SAST (ADR-013).
//
//   node scripts/dast-gate.mjs --report zap/zap-report.json --policy .security/dast-policy.json --out dast-result.json
//
// Conta i tipi di alert (pluginid), con il rischio massimo trovato, esclusi Informational e i
// falsi positivi (confidence 0). S = 100 - somma dei pesi; PASS se S > soglia e nessun alert di
// un rischio bloccante. Report assente o illeggibile: ERROR. Exit 0 solo con PASS.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const RISCHI = ['Informational', 'Low', 'Medium', 'High'];

export function valutaReport(report, policy) {
  const tipi = new Map();
  const informativi = new Set();
  const falsiPositivi = new Set();
  for (const site of report?.site ?? []) {
    for (const a of site.alerts ?? []) {
      const rischio = RISCHI[Number(a.riskcode)];
      if (rischio === 'Informational') informativi.add(String(a.alert ?? a.name).slice(0, 80));
      if (String(a.confidence) === '0') falsiPositivi.add(`${a.pluginid} ${String(a.alert ?? a.name).slice(0, 80)}`);
      if (!rischio || rischio === 'Informational' || String(a.confidence) === '0') continue;
      const istanze = (a.instances ?? []).map((i) => ({ metodo: i.method, uri: i.uri, parametro: i.param ?? '' }));
      const prec = tipi.get(a.pluginid);
      if (!prec || RISCHI.indexOf(rischio) > RISCHI.indexOf(prec.rischio)) {
        tipi.set(a.pluginid, { pluginid: String(a.pluginid), nome: a.alert ?? a.name, rischio, cwe: String(a.cweid ?? ''),
          istanze: [...(prec?.istanze ?? []), ...istanze] });
      } else {
        prec.istanze.push(...istanze);
      }
    }
  }
  const riscontri = [...tipi.values()].map((t) => ({ ...t, istanze: t.istanze.slice(0, 20) }))
    .sort((a, b) => RISCHI.indexOf(b.rischio) - RISCHI.indexOf(a.rischio) || a.pluginid.localeCompare(b.pluginid));
  const conteggi = { High: 0, Medium: 0, Low: 0 };
  for (const r of riscontri) conteggi[r.rischio] += 1;
  const score = Math.max(0, 100 - Object.entries(conteggi).reduce((s, [k, n]) => s + n * (policy.pesi[k] ?? 0), 0));
  const bloccanti = riscontri.filter((r) => policy.blocca_su.includes(r.rischio));
  const verdict = score > policy.threshold && bloccanti.length === 0 ? 'PASS' : 'FAIL';
  return { verdict, score, threshold: policy.threshold, counts: conteggi, findings: riscontri, informativi: [...informativi].sort(), falsi_positivi: [...falsiPositivi].sort() };
}

function arg(nome, predefinito) {
  const i = process.argv.indexOf(`--${nome}`);
  return i > 0 ? process.argv[i + 1] : predefinito;
}

function main() {
  const reportFile = arg('report', 'zap/zap-report.json');
  const policyBuf = fs.readFileSync(arg('policy', '.security/dast-policy.json'));
  const policy = JSON.parse(policyBuf);
  let result;
  try {
    const buf = fs.readFileSync(reportFile);
    result = { ...valutaReport(JSON.parse(buf), policy), report_sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  } catch (e) {
    result = { verdict: 'ERROR', score: 0, threshold: policy.threshold, counts: {}, findings: [], errors: [`report ZAP assente o illeggibile: ${e.message}`] };
  }
  result = { schema_version: 1, tipo: 'DAST', commit: process.env.GITHUB_SHA ?? null, run_id: process.env.GITHUB_RUN_ID ?? null,
    policy_sha256: crypto.createHash('sha256').update(policyBuf).digest('hex'), ...result };
  fs.writeFileSync(arg('out', 'dast-result.json'), JSON.stringify(result, null, 2) + '\n');
  const righe = [`## Gate DAST: ${result.verdict}`, '',
    `Punteggio **${result.score}** (soglia > ${result.threshold}) - HIGH ${result.counts.High ?? 0} - MEDIUM ${result.counts.Medium ?? 0} - LOW ${result.counts.Low ?? 0}`, ''];
  if (result.findings.length) {
    righe.push('| Rischio | Alert ZAP | Plugin | CWE | Esempio |', '|---|---|---|---|---|');
    for (const f of result.findings) {
      const es = f.istanze[0];
      const cella = (s) => String(s ?? '').replace(/[|\n\r]/g, ' ').slice(0, 120);
      righe.push(`| ${f.rischio} | ${cella(f.nome)} | ${f.pluginid} | ${f.cwe} | ${es ? cella(`${es.metodo} ${es.uri} ${es.parametro}`) : ''} |`);
    }
  }
  if (result.falsi_positivi?.length) righe.push('', `Falsi positivi dichiarati nel piano (non contano): ${result.falsi_positivi.join('; ')}`);
  if (result.informativi?.length) righe.push('', `Alert informativi (non contano): ${result.informativi.join('; ')}`);
  for (const e of result.errors ?? []) righe.push(`- ERROR: ${e}`);
  console.log(righe.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, righe.join('\n') + '\n');
  return result.verdict === 'PASS' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
