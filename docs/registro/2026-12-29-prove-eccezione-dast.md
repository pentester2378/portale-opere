# Rapporto: prove reali dell'accettazione del rischio nel DAST (ADR-024)

## 1. Obiettivo
Eseguire su TEST le prove di accettazione dell'ADR-024.

## 2. Comandi eseguiti
Dall'utente, su `srvdebian-test`:
1. `ln -sfn` di `current` sulla 1.1.0-demo, poi sulla 1.1.1-demo: scegliere la versione da provare.
2. `portale-ripristina` prima di ogni `rilascio`: ZAP modifica i dati.

Da GitHub: quattro esecuzioni di `rilascio` e due commenti `/accetto-rischio` nella issue #33.
Claude ha solo letto esecuzioni, deployment e issue con `gh api`.

## 3. File creati
Solo questo rapporto. Nessuna modifica al codice.

## 4. Esito
| Rilascio | Versione | Comando | Esito | `autorizza-prod` | Esecuzione |
|---|---|---|---|---|---|
| #4 | 1.1.0-demo | nessuno | FAIL 79 | saltato | 52623517353 |
| #5 | 1.1.0-demo | `pentester2378` | FAIL 79, comando rifiutato | saltato | 52627669971 |
| #6 | 1.1.0-demo | `pentester2378-approver` | PASS_CON_ECCEZIONE 79 | approvato | 52629161078 |
| #7 | 1.1.1-demo | non necessario | PASS 99 | approvato | 52631158990 |

- Nei rilasci da #4 a #6 `dast-zap-01` ha sempre risposto `FAIL 79`: l'esito tecnico non cambia.
- Con l'eccezione la issue #33 e' rimasta aperta, con l'etichetta `rischio-accettato`. Si e' chiusa
  da sola con il rilascio #7.
- Entrambe le approvazioni sono di `pentester2378-approver`.

Provati solo nei test automatici: commento modificato, accettazione scaduta, altro commit, difetto
nuovo, elenco troncato.

## 5. Commit e pull request
Logica unita con la pull request #32 (`b78c846`), approvata da `pentester2378-approver`.
Questo rapporto: branch `docs/prove-adr-024`.

## 6. Problemi incontrati
- Rilascio #4 fermo per 17 minuti: `dast-zap-01` era spento. Riacceso, ha preso da solo la richiesta
  in attesa.
- Due errori del controllore alle 16:30 e 16:32, prima dello spegnimento; il secondo e' `fetch failed`.
  Causa non accertata, probabilmente la rete. Nessun effetto sulle prove.
- `functional-tests` della pull request fallito prima di eseguire i test: il registro pubblico ha
  rifiutato l'immagine di PostgreSQL (`toomanyrequests: Data limit exceeded`). Il codice non c'entra.
  Correzione: branch riallineato a `main` e controlli rieseguiti.

## 7. Scelte da confermare
Nessuna.

## 8. Cosa resta
- Decidere quali difetti non si possono mai accettare, prima di un uso reale.
- Passi B, C e D dell'ADR-023.
- La 1.1.0-demo e' autorizzata ma resta solo su TEST. Accettazione valida fino al 31/01/2027.
