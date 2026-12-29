# Rapporto: ciclo DAST reale completo e proposta ADR-023

## 1. Obiettivo
Registrare il ciclo reale dell'ADR-022 e proporre la separazione dei ruoli (ADR-023).

## 2. Comandi eseguiti
1. `gh api` su esecuzioni, deployment, issue e regole di `main`: stato reale, solo lettura.
2. Lettura di `rilascio.mjs`, `controllore.mjs` e delle policy: capire chi puo' cambiare l'esito.
3. `database/bootstrap.sql`, migration e seed su un database locale di prova: servono ai test.
4. `npm test`: obbligatorio prima del commit.

## 3. File creati
| File | sha256 |
|---|---|
| `docs/adr/ADR-023-ruoli-separati-e-identita-del-dast.md` | `0d815c9bda0b5e9fc56edf8e4fc4755d7038cd00dd4221fc7c0ffe55e9a68285` |
| `docs/registro/2026-12-29-adr-023-ruoli-separati.md` | questo file |

## 4. Esito
Test locali: 81 su 81 (Node 22; la CI usa Node 24). Gate SAST: vedi i check della pull request.

DAST reale su TEST:
| Versione | Commit | Esito | High | Medium | Low | Esecuzione |
|---|---|---|---|---|---|---|
| 1.0.0 | `ca0becc` | PASS 99 | 0 | 0 | 1 | 51566299023, approvata |
| 1.1.0-demo | `c3dc5d3` | FAIL 79 | 1 | 0 | 1 | 51589896065, bloccata, issue #28 |
| 1.1.1-demo | `fc053ac` | PASS 99 | 0 | 0 | 1 | 52523701395, issue #28 chiusa, in attesa di approvazione |

## 5. Commit e pull request
Branch `docs/adr-023-ruoli-separati`. Numero della pull request e run di CI: nella pagina della
pull request.

## 6. Problemi incontrati
- `CODEOWNERS` dichiara obbligatoria la revisione dell'approvatore, ma il ruleset non la impone.
  Causa: opzione "Require review from Code Owners" spenta. Correzione: a carico dell'utente (passo A).
- Primo `npm test` fallito per variabili del database assenti; ripetuto dopo il bootstrap.

## 7. Scelte da confermare
- Approvatore anche amministratore dell'organizzazione, solo per la PoC.
- Estensione di `CODEOWNERS` a `dast/` e `infra/`.

## 8. Cosa resta
- Utente: approvare il rilascio 1.1.1-demo, attivare la revisione dei code owner, decidere su
  ADR-023 e sul nome dell'organizzazione.
- Poi: passi B, C e D dell'ADR-023, ciascuno con la propria pull request.
