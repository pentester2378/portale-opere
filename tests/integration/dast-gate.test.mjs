// Demo DAST: gate sul report di ZAP (scripts/dast-gate.mjs). Non serve il database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { valutaReport } from '../../scripts/dast-gate.mjs';

const RADICE = new URL('../../', import.meta.url).pathname;
const policy = JSON.parse(fs.readFileSync(path.join(RADICE, '.security/dast-policy.json'), 'utf8'));
const alert = (pluginid, riskcode, confidence = '2', uri = 'http://127.0.0.1:3000/api/opere?codice=x') =>
  ({ pluginid, alert: `alert ${pluginid}`, riskcode, confidence, cweid: '89', instances: [{ method: 'GET', uri, param: 'codice' }] });
const report = (...alerts) => ({ site: [{ '@name': 'http://127.0.0.1:3000', alerts }] });

test('DAST: nessun alert o solo Informational: PASS 100', () => {
  assert.deepEqual([valutaReport(report(), policy).verdict, valutaReport(report(alert('10049', '0')), policy).score], ['PASS', 100]);
});

test('DAST: un High (SQL injection) blocca anche con punteggio alto', () => {
  const r = valutaReport(report(alert('40018', '3'), alert('10038', '1')), policy);
  assert.equal(r.verdict, 'FAIL');
  assert.equal(r.score, 79);
  assert.deepEqual(r.counts, { High: 1, Medium: 0, Low: 1 });
  assert.equal(r.findings[0].pluginid, '40018');
});

test('DAST: tipi contati una volta, rischio massimo, falsi positivi esclusi', () => {
  const r = valutaReport(report(alert('10202', '1', '2', 'u1'), alert('10202', '2', '2', 'u2'), alert('40012', '3', '0')), policy);
  assert.deepEqual(r.counts, { High: 0, Medium: 1, Low: 0 });
  assert.equal(r.findings[0].istanze.length, 2);
  assert.deepEqual(r.falsi_positivi, ['40012 alert 40012']);
  assert.equal(r.verdict, 'PASS');
  assert.equal(r.score, 95);
  const molti = valutaReport(report(alert('1', '2'), alert('2', '2')), policy);
  assert.deepEqual([molti.score, molti.verdict], [90, 'FAIL'], 'soglia: S deve superare 90');
});

test('DAST: report assente da ERROR e exit 1; report pulito exit 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dast-'));
  const run = (rep) => spawnSync(process.execPath, [path.join(RADICE, 'scripts/dast-gate.mjs'), '--report', rep,
    '--policy', path.join(RADICE, '.security/dast-policy.json'), '--out', path.join(dir, 'r.json')], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  const assente = run(path.join(dir, 'manca.json'));
  assert.equal(assente.status, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'r.json'), 'utf8')).verdict, 'ERROR');
  fs.writeFileSync(path.join(dir, 'ok.json'), JSON.stringify(report(alert('10038', '1'))));
  const ok = run(path.join(dir, 'ok.json'));
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /Gate DAST: PASS/);
});
