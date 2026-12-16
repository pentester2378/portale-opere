// Gate tecnico SAST (ADR-013, ADR-007): legge i SARIF dei 4 scanner, normalizza la gravita,
// toglie i doppioni, calcola il punteggio e registra PASS, FAIL o ERROR.
// Nessuna deroga qui: le eccezioni sono Risk Acceptance valutate dal controller nel
// release-policy-gate e non modificano mai questo risultato tecnico.
// Nessuna dipendenza: solo moduli di Node. Esce sempre con 0: l'esito e in sast-result.json
// e nell'output "verdict"; e il passo successivo del job a fallire se l'esito non e PASS.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const SARIF_DIR = arg('sarif-dir', 'sarif');
const POLICY = arg('policy', '.security/sast-policy.json');
const OUT = arg('out', 'sast-result.json');

const errors = [];
const readJson = (file, what) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { errors.push(`${what} illeggibile: ${file} (${e.message})`); return null; }
};

const policy = readJson(POLICY, 'policy') ?? {};
const policyHash = (() => { try { return crypto.createHash('sha256').update(fs.readFileSync(POLICY)).digest('hex'); } catch { return null; } })();
const SEV = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

// 1) Esito tecnico dei job degli scanner (passato dal workflow in NEEDS_JSON).
if (process.env.NEEDS_JSON) {
  try {
    const needs = JSON.parse(process.env.NEEDS_JSON);
    for (const [job, v] of Object.entries(needs)) {
      if (v.result !== 'success') errors.push(`job ${job}: ${v.result}`);
    }
  } catch (e) { errors.push(`NEEDS_JSON illeggibile (${e.message})`); }
}

// 2) Gravita di un risultato: security-severity, poi livello, poi regola per strumento.
const severityOf = (tool, result, rule) => {
  if ((policy.always_critical ?? []).includes(tool)) return 'CRITICAL';
  const raw = rule?.properties?.['security-severity'] ?? result?.properties?.['security-severity'];
  const num = raw === undefined ? NaN : Number.parseFloat(raw);
  if (Number.isFinite(num)) {
    const m = policy.security_severity_min ?? {};
    if (num >= m.CRITICAL) return 'CRITICAL';
    if (num >= m.HIGH) return 'HIGH';
    if (num >= m.MEDIUM) return 'MEDIUM';
    return 'LOW';
  }
  const level = result.level ?? rule?.defaultConfiguration?.level ?? policy.default_level ?? 'warning';
  return (policy.level_map ?? {})[level] ?? policy.unknown_severity ?? 'MEDIUM';
};

// 3) Lettura dei SARIF: una cartella per strumento, sarif-<strumento>/*.sarif.
const findings = [];
const evidence = [];
const seen = new Set();
for (const tool of policy.required_tools ?? []) {
  const dir = path.join(SARIF_DIR, `sarif-${tool}`);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.sarif')); } catch { /* gestito sotto */ }
  if (files.length === 0) { errors.push(`SARIF mancante per ${tool} (${dir})`); continue; }
  for (const f of files) {
    const full = path.join(dir, f);
    try {
      const buf = fs.readFileSync(full);
      evidence.push({ tool, file: f, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
    } catch { /* l'errore di lettura viene registrato sotto */ }
    const doc = readJson(full, `SARIF di ${tool}`);
    if (!doc) continue;
    if (!Array.isArray(doc.runs)) { errors.push(`SARIF di ${tool} senza "runs": ${f}`); continue; }
    for (const run of doc.runs) {
      const rules = new Map();
      for (const comp of [run.tool?.driver, ...(run.tool?.extensions ?? [])]) {
        for (const r of comp?.rules ?? []) if (r?.id) rules.set(r.id, r);
      }
      for (const res of run.results ?? []) {
        if (res.kind && res.kind !== 'fail') continue;
        const ruleId = res.ruleId ?? res.rule?.id ?? run.tool?.driver?.rules?.[res.ruleIndex]?.id ?? 'sconosciuta';
        const loc = res.locations?.[0]?.physicalLocation;
        const file = loc?.artifactLocation?.uri ?? '';
        const line = loc?.region?.startLine ?? 0;
        const key = `${tool}|${ruleId}|${file}|${line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ tool, rule: ruleId, severity: severityOf(tool, res, rules.get(ruleId)), file, line,
          non_waivable: (policy.non_waivable_tools ?? []).includes(tool),
          message: (res.message?.text ?? '').slice(0, 200) });
      }
    }
  }
}

// 4) Nessuna deroga: contano tutti i risultati (ADR-007).
const counted = findings;

// 5) Punteggio ed esito.
const counts = Object.fromEntries(SEV.map((s) => [s, counted.filter((f) => f.severity === s).length]));
const weights = policy.weights ?? {};
const penalty = SEV.reduce((sum, s) => sum + (weights[s] ?? 0) * counts[s], 0);
const score = Math.max(0, 100 - penalty);
const blocked = (policy.blocking ?? []).some((s) => counts[s] > 0);
const verdict = errors.length > 0 ? 'ERROR' : (score > (policy.threshold ?? 90) && !blocked ? 'PASS' : 'FAIL');

const result = {
  adr: policy.adr ?? 'ADR-013', policy_version: policy.version ?? null, policy_sha256: policyHash,
  commit: process.env.GITHUB_SHA ?? null, run_id: process.env.GITHUB_RUN_ID ?? null,
  run_attempt: process.env.GITHUB_RUN_ATTEMPT ?? null, generated_at: new Date().toISOString(),
  verdict, score, threshold: policy.threshold ?? 90, counts,
  non_waivable_findings: counted.filter((f) => f.non_waivable).length,
  findings: counted, evidence, errors,
};
fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n');

// 6) Riepilogo leggibile e output per i job successivi.
const lines = [
  `## Gate tecnico SAST (ADR-013): ${verdict}`, '',
  `Punteggio **${score}** (soglia > ${result.threshold}) - CRITICAL ${counts.CRITICAL} - HIGH ${counts.HIGH} - MEDIUM ${counts.MEDIUM} - LOW ${counts.LOW}`, '',
];
if (errors.length) lines.push('### Errori tecnici (non derogabili)', ...errors.map((e) => `- ${e}`), '');
if (counted.length) {
  lines.push('| Gravita | Strumento | Regola | File:riga |', '| --- | --- | --- | --- |',
    ...counted.map((f) => `| ${f.severity} | ${f.tool} | \`${f.rule}\` | \`${f.file}:${f.line}\` |`), '');
}
if (result.non_waivable_findings) lines.push(`Risultati non derogabili (segreti): ${result.non_waivable_findings}`, '');
lines.push('Evidenze:', ...evidence.map((e) => `- ${e.tool}/${e.file} sha256:${e.sha256}`), '');
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `verdict=${verdict}\nscore=${score}\n`);
