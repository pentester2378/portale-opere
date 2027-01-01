// Riduce il report di ZAP a una riga di esito, l'unico dato che lascia dast-zap-01.
//
//   node scripts/dast/esito.mjs <report.json> <esito.json> <commit> <origine>   (policy su stdin)
//
// Processo separato dal controllore: chi legge il report non parla con la rete e chi parla con
// la rete riceve solo questa riga, che verifica di nuovo.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { valutaReport } from '../dast-gate.mjs';

export function rigaEsito(r, commit) {
  const { High = 0, Medium = 0, Low = 0 } = r.counts;
  let riga = `${r.verdict} ${r.score} H${High} M${Medium} L${Low} c=${commit.slice(0, 7)}`;
  let primo = true;
  for (const f of r.findings) {
    const param = f.istanze.map((i) => i.parametro).find(Boolean) ?? '';
    const voce = `${primo ? ' a=' : ','}${f.pluginid}:${/^[\w.-]{1,30}$/.test(param) ? param : ''}`;
    if (riga.length + voce.length > 140) break;
    riga += voce;
    primo = false;
  }
  return riga;
}

function main() {
  const [reportFile, esitoFile, commit, origine] = process.argv.slice(2);
  const policy = JSON.parse(fs.readFileSync(0, 'utf8'));
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  // Un report senza il server richiesto vuol dire che ZAP non lo ha scansionato.
  if (!(report.site ?? []).some((s) => s['@name'] === origine)) return 3;
  const r = valutaReport(report, { threshold: policy.soglia, pesi: policy.pesi, blocca_su: ['High'] });
  fs.writeFileSync(esitoFile, JSON.stringify({ commit, ...r }, null, 2) + '\n', { mode: 0o600 });
  process.stdout.write(`${rigaEsito(r, commit)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { process.exitCode = main(); } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; }
}
