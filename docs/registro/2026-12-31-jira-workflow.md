# Rapporto: workflow per i ticket Jira (ADR-025)

## 1. Obiettivo
Avviare lo script `jira.mjs` dopo ogni gate e a mano. Pull request dedicata: modifica `.github/`.

## 2. Comandi eseguiti
1. Lettura dei workflow esistenti: trovare dove collegare Jira senza toccare i gate.
2. Documentazione GitHub su workflow riusabili, segreti degli ambienti e code di esecuzione.
3. Lettura dei file YAML con Python: controllare sintassi, dipendenze e condizioni dei lavori.
4. `npm test` su un database locale di prova: obbligatorio prima del commit.

## 3. File creati o modificati
| File | sha256 |
|---|---|
| `.github/workflows/ticket-jira.yml` | `f4d812ac066cdf4abe05a784a7a12e515efc03fc63ffeca1e5515f10f4c94df0` |
| `docs/registro/2026-12-31-jira-workflow.md` | questo file |

Modificati: `release-policy-gate.yml`, `release.yml` (un lavoro in piu'), `rilascio.yml` (due lavori in
piu'), `tests/integration/jira.test.mjs` (un test in piu').

## 4. Esito
Test locali: 101 su 101 (Node 22; la CI usa Node 24). Gate SAST: vedi i check della pull request.
Collegamento con il Jira vero: si prova dopo l'unione, perche' il token e' usabile solo da `main`.

## 5. Commit e pull request
Branch `feat/jira-workflow`. Numero della pull request e run di CI: nella pagina della pull request.

## 6. Problemi incontrati
- Prima approvazione della PR #38 annullata da GitHub (`The merge-base changed after approval`): il ramo
  era partito da quello della PR #36, unita poco prima. Correzione: ramo riallineato a `main`, nuova
  approvazione. Regola per il futuro: un ramo nuovo parte da `main` dopo l'unione del precedente.

## 7. Scelte da confermare
- Le esecuzioni si mettono in coda, una alla volta: due insieme potrebbero creare ticket doppi.
- L'avvio a mano propone `verifica`, che prova il collegamento senza scrivere.
- Il segreto passa per nome e non con `secrets: inherit`: il lavoro riceve solo quello di Jira.
- GitHub registra un deployment nell'ambiente `jira` a ogni esecuzione. `dast-zap-01` legge solo
  quelli dell'ambiente `test`.

## 8. Cosa resta
- Utente: approvazione con l'account approvatore e unione.
- Poi: avvio a mano di `ticket-jira` con `verifica`, poi con `sincronizza`. La issue #37 dovrebbe
  diventare il primo ticket. Infine le prove reali dell'ADR-025.
