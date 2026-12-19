// CP1-ENFORCE E1: pacchetto delle evidenze SAST e job evidence-integrity.
// Il pacchetto si costruisce come in CI: SARIF di prova, gate reale (scripts/sast-gate.mjs),
// poi scripts/evidenze.mjs crea. Ogni alterazione deve dare ERROR; un gate FAIL con evidenze
// integre deve dare PASS (l'integrita' non dipende dall'esito). Non serve il database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { creaPacchetto, verificaPacchetto, CAMPI_MANIFEST, MANIFEST } from '../../scripts/evidenze.mjs';

const RADICE = new URL('../../', import.meta.url).pathname;
const POLICY = path.join(RADICE, '.security/sast-policy.json');
const policyBuf = fs.readFileSync(POLICY);
const STRUMENTI = JSON.parse(policyBuf).required_tools;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

const contesto = {
  repository: 'pentester2378/portale-opere',
  workflow_ref: 'pentester2378/portale-opere/.github/workflows/ci-security.yml@refs/pull/99/merge',
  event: 'pull_request', ref: 'refs/pull/99/merge',
  evaluated_sha: 'a'.repeat(40), head_sha: 'b'.repeat(40), pull_request: 99, run_id: '123456', run_attempt: 1,
};
const sarif = (risultati = []) => JSON.stringify({ version: '2.1.0',
  runs: [{ tool: { driver: { name: 'prova', rules: [] } }, results: risultati }] });

// Costruisce un pacchetto in una cartella temporanea; ritorna il percorso del pacchetto.
function pacchetto({ conRiscontro = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'evidenze-'));
  for (const t of STRUMENTI) {
    fs.mkdirSync(path.join(tmp, 'sarif', `sarif-${t}`), { recursive: true });
    const ris = conRiscontro && t === 'semgrep'
      ? [{ ruleId: 'regola.di.prova', level: 'error', message: { text: 'riscontro di prova' },
        locations: [{ physicalLocation: { artifactLocation: { uri: 'src/x.js' }, region: { startLine: 3 } } }] }]
      : [];
    fs.writeFileSync(path.join(tmp, 'sarif', `sarif-${t}`, `${t}.sarif`), sarif(ris));
  }
  const env = { PATH: process.env.PATH, GITHUB_SHA: contesto.evaluated_sha, GITHUB_RUN_ID: contesto.run_id, GITHUB_RUN_ATTEMPT: '1' };
  const g = spawnSync(process.execPath, [path.join(RADICE, 'scripts/sast-gate.mjs'), '--sarif-dir', path.join(tmp, 'sarif'),
    '--policy', POLICY, '--out', path.join(tmp, 'sast-result.json')], { env, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  const out = path.join(tmp, 'evidence');
  creaPacchetto({ sarifDir: path.join(tmp, 'sarif'), resultFile: path.join(tmp, 'sast-result.json'),
    policyFile: POLICY, outDir: out, contesto });
  return out;
}
const verifica = (dir, atteso = contesto) => verificaPacchetto(dir, { atteso, policyBuf });
const leggiManifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
const scriviManifest = (dir, m) => fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(m));

test('schema JSON e verifica concordano sui campi del manifest', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(RADICE, 'schemas/evidence-manifest.schema.json'), 'utf8'));
  assert.deepEqual([...schema.required].sort(), [...CAMPI_MANIFEST].sort());
  assert.deepEqual(Object.keys(schema.properties).sort(), [...CAMPI_MANIFEST].sort());
  assert.equal(schema.additionalProperties, false);
});

test('pacchetto integro: PASS, con un SARIF per strumento e il risultato del gate', () => {
  const dir = pacchetto();
  const r = verifica(dir);
  assert.deepEqual(r.errori, []);
  assert.equal(r.esito, 'PASS');
  assert.equal(r.manifest.technical_verdict, 'PASS');
  assert.equal(r.manifest.policy_sha256, sha256(policyBuf));
  assert.deepEqual(r.manifest.files.map((f) => f.path),
    ['sarif/sarif-codeql/codeql.sarif', 'sarif/sarif-gitleaks/gitleaks.sarif', 'sarif/sarif-semgrep/semgrep.sarif',
      'sarif/sarif-trivy/trivy.sarif', 'sast-result.json']);
});

test('gate FAIL con evidenze integre: l\'integrita\' resta PASS', () => {
  const r = verifica(pacchetto({ conRiscontro: true }));
  assert.equal(r.esito, 'PASS');
  assert.equal(r.manifest.technical_verdict, 'FAIL');
  assert.equal(r.manifest.technical_score, 80);
});

test('alterazioni del pacchetto: sempre ERROR', () => {
  const casi = {
    'SARIF modificato dopo il manifest': (d) => fs.appendFileSync(path.join(d, 'sarif/sarif-semgrep/semgrep.sarif'), ' '),
    'file aggiunto e non dichiarato': (d) => fs.writeFileSync(path.join(d, 'extra.txt'), 'x'),
    'file dichiarato e rimosso': (d) => fs.rmSync(path.join(d, 'sarif/sarif-trivy/trivy.sarif')),
    'SARIF di uno strumento tolto anche dal manifest': (d) => {
      fs.rmSync(path.join(d, 'sarif/sarif-trivy'), { recursive: true });
      const m = leggiManifest(d); m.files = m.files.filter((f) => !f.path.includes('trivy')); scriviManifest(d, m);
    },
    'percorso con ..': (d) => { const m = leggiManifest(d); m.files[0].path = '../fuori.sarif'; scriviManifest(d, m); },
    'campo in piu\' nel manifest': (d) => { const m = leggiManifest(d); m.approvato = true; scriviManifest(d, m); },
    'esito del manifest cambiato in PASS su un FAIL': null,
    'risultato del gate riscritto con hash aggiornato': (d) => {
      const f = path.join(d, 'sast-result.json');
      const r = JSON.parse(fs.readFileSync(f)); r.verdict = 'FAIL'; r.score = 40; fs.writeFileSync(f, JSON.stringify(r));
      const m = leggiManifest(d); const v = m.files.find((x) => x.path === 'sast-result.json');
      const b = fs.readFileSync(f); v.sha256 = sha256(b); v.bytes = b.length; scriviManifest(d, m);
    },
    'collegamento simbolico': (d) => fs.symlinkSync('/etc/hostname', path.join(d, 'link')),
    'manifest assente': (d) => fs.rmSync(path.join(d, MANIFEST)),
    'manifest non JSON': (d) => fs.writeFileSync(path.join(d, MANIFEST), '{"schema_version":'),
  };
  for (const [nome, altera] of Object.entries(casi)) {
    let dir;
    if (altera) { dir = pacchetto(); altera(dir); } else {
      dir = pacchetto({ conRiscontro: true });
      const m = leggiManifest(dir); m.technical_verdict = 'PASS'; m.technical_score = 100; scriviManifest(dir, m);
    }
    const r = verifica(dir);
    assert.equal(r.esito, 'ERROR', nome);
    assert.ok(r.errori.length > 0, nome);
  }
});

test('identita\' della run e policy diverse da quelle attese: ERROR', () => {
  const dir = pacchetto();
  assert.equal(verifica(dir, { ...contesto, run_id: '999' }).esito, 'ERROR');
  assert.equal(verifica(dir, { ...contesto, run_attempt: 2 }).esito, 'ERROR');
  assert.equal(verifica(dir, { ...contesto, head_sha: 'c'.repeat(40) }).esito, 'ERROR');
  assert.equal(verifica(dir, { ...contesto, repository: 'altro/repo' }).esito, 'ERROR');
  const altraPolicy = Buffer.from(policyBuf.toString().replace('"threshold": 90', '"threshold": 50'));
  const r = verificaPacchetto(dir, { atteso: contesto, policyBuf: altraPolicy });
  assert.equal(r.esito, 'ERROR');
  assert.ok(r.errori.some((e) => e.startsWith('policy:')));
  // workflow diverso da ci-security dello stesso repository: rifiutato gia' dalla forma del manifest
  const m = leggiManifest(dir);
  m.workflow_ref = 'pentester2378/portale-opere/.github/workflows/altro.yml@refs/heads/main';
  scriviManifest(dir, m);
  assert.equal(verifica(dir, {}).esito, 'ERROR');
});

test('riga di comando: exit 0 con evidenze integre, 1 con evidenze alterate', () => {
  const dir = pacchetto();
  const env = { PATH: process.env.PATH, GITHUB_REPOSITORY: contesto.repository, GITHUB_WORKFLOW_REF: contesto.workflow_ref,
    GITHUB_EVENT_NAME: contesto.event, GITHUB_REF: contesto.ref, GITHUB_SHA: contesto.evaluated_sha,
    HEAD_SHA: contesto.head_sha, PR_NUMBER: '99', GITHUB_RUN_ID: contesto.run_id, GITHUB_RUN_ATTEMPT: '1' };
  const cli = () => spawnSync(process.execPath, [path.join(RADICE, 'scripts/evidenze.mjs'), 'verifica', '--dir', dir,
    '--policy', POLICY], { env, encoding: 'utf8' });
  const ok = cli();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /Integrita' delle evidenze: PASS/);
  fs.appendFileSync(path.join(dir, 'sast-result.json'), '\n');
  const ko = cli();
  assert.equal(ko.status, 1);
  assert.match(ko.stdout, /Integrita' delle evidenze: ERROR/);
});
