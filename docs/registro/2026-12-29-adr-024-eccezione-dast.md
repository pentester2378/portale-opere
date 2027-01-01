# Rapporto: proposta ADR-024, accettazione del rischio nel DAST

## 1. Obiettivo
Proporre per il DAST la stessa possibilita' del SAST: l'approvatore accetta un rischio con motivo e
scadenza. Solo documenti: nessuna modifica a codice, policy o workflow.

## 2. Comandi eseguiti
1. `gh api` su issue #20 e #28, PR #19, deployment ed esecuzioni: verificare che cosa e' stato provato.
2. Lettura di `rilascio.mjs`, `policy-gate.mjs`, `release-policy-gate.mjs` ed `esito.mjs`: riusare le
   regole del SAST e trovare i limiti della riga di esito.
3. `database/bootstrap.sql`, migration e seed su un database locale di prova: servono ai test.
4. `npm test`: obbligatorio prima del commit.

## 3. File creati
| File | sha256 |
|---|---|
| `docs/adr/ADR-024-eccezione-dast.md` | `1e007433f42c516adf732f961679f77f332cf2ed669b9c59d53886707495b56d` |
| `docs/registro/2026-12-29-adr-024-eccezione-dast.md` | questo file |

## 4. Esito
Test locali: 81 su 81 (Node 22; la CI usa Node 24). Gate SAST: vedi i check della pull request.

## 5. Commit e pull request
Branch `docs/adr-024-eccezione-dast`. Numero della pull request e run di CI: nella pagina della
pull request.

## 6. Problemi incontrati
- La riga di esito porta un solo parametro per regola e puo' essere troncata. Correzione proposta:
  accettazione legata al commit e rifiuto se l'elenco e' incompleto.
- Chi amministra il repository puo' modificare i commenti altrui. Correzione proposta: un commento
  modificato non vale.

## 7. Scelte da confermare
- Accettazione valida solo per una versione e un commit. Nel SAST vale invece per i riscontri
  elencati, anche su commit successivi.
- Nessun difetto escluso in partenza.

## 8. Cosa resta
- Utente: approvare l'ADR-024 unendo la pull request.
- Poi: codice, policy e test in una pull request separata, con la revisione dell'approvatore, e le
  prove reali su TEST.
