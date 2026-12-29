# Rapporto: accettazione del rischio nel DAST (ADR-024)

## 1. Obiettivo
Permettere all'approvatore di accettare, con motivo e scadenza, i difetti trovati dal DAST.

## 2. Comandi eseguiti
1. `git fetch` e branch da `main` (`d9ea5d9`): partire dall'ADR approvato.
2. Modifica di `rilascio.mjs`, policy e test: vedi sotto.
3. `node --test tests/integration/rilascio.test.mjs`: prova rapida della logica.
4. Sette prove di efficacia: tolto un controllo alla volta, i test devono fallire.
5. `database/bootstrap.sql`, migration, seed e `npm test`: obbligatorio prima del commit.

## 3. File modificati
| File | Modifica | sha256 |
|---|---|---|
| `scripts/rilascio.mjs` | lettura e controllo del comando, esito `PASS_CON_ECCEZIONE`, testo della issue, etichetta | `efb6553a79b3830fac1af8d5349c9a81ba3c28311519bc7baedc339f3fe7cec6` |
| `.security/rilascio-policy.json` | durata massima, motivo minimo, etichetta | `e6f18ad65cd69fbd8914a324d3248a6d500946d1bac6b58b590ad9bad37f2265` |
| `tests/integration/rilascio.test.mjs` | quattro test nuovi | `c1cae332a4fc50583b459fba10c3a12be31e1b6537ad968f8b578169c1727969` |
| `.security/README.md`, ADR-022, ADR-024 | riferimenti e stato | - |

Workflow, `dast-zap-01` e dipendenze: nessuna modifica.

## 4. Esito
Test locali: 85 su 85 (Node 22; la CI usa Node 24). Gate SAST: vedi i check della pull request.

| Controllo tolto | Test falliti |
|---|---|
| autore, durata e motivo | 2 |
| commento modificato | 1 |
| scadenza passata | 1 |
| versione | 1 |
| commit | 2 |
| difetti non elencati | 2 |
| elenco troncato | 1 |

## 5. Commit e pull request
Branch `feat/eccezione-dast`. Numero della pull request e run di CI: nella pagina della pull request.

## 6. Problemi incontrati
- Nel SAST il testo di esempio del motivo e' abbastanza lungo da essere accettato se copiato senza
  modifiche. Qui il motivo proposto e' vuoto. Il SAST non e' stato cambiato.
- Primo `npm test` non partito: PostgreSQL locale spento. Riavviato e ripetuto.

## 7. Scelte da confermare
- Un campo ripetuto nel comando lo rende non valido.
- Un commento cancellato revoca l'accettazione dal rilascio successivo.
- I motivi del rifiuto compaiono nel riepilogo dell'esecuzione, non come commento nella issue.

## 8. Cosa resta
- Utente: revisione di `pentester2378-approver` e unione.
- Prove reali su TEST con la 1.1.0-demo, elencate nell'ADR-024.
