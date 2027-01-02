# Rapporto: prove reali dell'ADR-025 e ritocchi ai ticket

## 1. Obiettivo
Eseguire le otto prove di accettazione dell'ADR-025 con GitHub, TEST, `dast-zap-01` e Jira veri, poi
correggere i testi dei ticket emersi dalle prove.

## 2. Comandi eseguiti
1. Dall'utente, su GitHub: `release` e `rilascio` delle versioni `1.2.0-demo` e `1.2.1-demo`,
   approvazioni, accettazione del rischio, `ticket-jira` con `sincronizza`.
2. Dall'utente, su TEST: verifica dell'impronta del pacchetto, installazione e
   `portale-ripristina`, perche' ZAP modifica i dati.
3. Dall'utente, su Jira: chiusura a mano di `POR-4`, token nuovo e revoca del precedente.
4. Lettura con `gh api` di esecuzioni, log, stati dei commit e issue: verificare ogni esito.
5. `npm test` su un database locale di prova: obbligatorio prima del commit.

## 3. File creati o modificati
Creato questo file. Modificati:

| File | sha256 |
|---|---|
| `scripts/jira.mjs` | `ae2ab652db764617712ef48f576857c5babea6201774c9d540b49d5a6aee56c5` |
| `tests/integration/jira.test.mjs` | `e7567922a8c39bd552c3f1b91a00d6d9d81f362e7eb895e6d59d8fb3ce8de69c` |
| `docs/adr/ADR-025-ticket-jira.md` | `195862580b510c7be16cb71ee43e845cb46f15974320ce78b11adbdaf4a9ed48` |

## 4. Esito
| Prova | Esito | Riferimento |
|---|---|---|
| 1. Difetto nel codice | SAST `FAIL 74`, `POR-2` creato | PR #41, issue #42 |
| 2. Codice corretto | SAST `PASS 94`, `POR-2` completato | PR #41 |
| 3. Release con difetto visibile solo al DAST | SAST `PASS`, `POR-3` creato | esecuzione 53173562275 |
| 4. DAST | `FAIL 79`, `POR-4` creato e collegato, autorizzazione non richiesta | esecuzione 53204517551, issue #43 |
| 5. `POR-4` chiuso a mano | riaperto da GitHub in meno di un minuto, versione ancora bloccata | esecuzione 53278237331 |
| 6. Rischio accettato e approvazione | `PASS_CON_ECCEZIONE 79`, motivo e scadenza su `POR-4`, `POR-3` completato | esecuzione 53283510821 |
| 7. Versione corretta con token non valido | DAST `PASS 99`, due avvisi, approvazione riuscita | esecuzione 53289238271 |
| 8. Token nuovo e `sincronizza` | `POR-4` e `POR-5` completati, 5 ticket su 5 chiusi | esecuzione 53299950214 |

La riapertura della prova 5 e' avvenuta con `release-policy-gate`, dopo l'unione della PR #44, non
con il controllo periodico. Test locali: 103 su 103. Gate SAST: vedi i check della pull request.

## 5. Commit e pull request
Branch `fix/jira-testi`. Numero della pull request e run di CI: nella pagina della pull request.

## 6. Problemi incontrati
| Problema | Causa | Correzione |
|---|---|---|
| Il controllo periodico non parte: zero avvii in oltre tre ore | non accertata: file su `main` corretto e workflow attivo | nessuna per ora; limite scritto nell'ADR-025 |
| Avviso di Jira in cinese | la richiesta non indicava una lingua | richiesta in inglese, da confermare al prossimo guasto reale |
| "Bloccato" anche con rischio accettato o issue chiusa | frase fissa | frase secondo la situazione |
| Difetti in ordine sparso | ordine del gate tecnico | dal piu' grave |
| `dast-zap-01`: 19 `fetch failed` su 101 controlli | in analisi | nessuna per ora: il giro successivo riprova |

## 7. Scelte da confermare
- "Chiuso su GitHub" e non "corretto": una issue si puo' chiudere anche a mano.
- Titolo della versione con "approvata" o "rifiutata", senza ripetere "approvazione".
- Messaggi di Jira in inglese: in un'altra lingua i nomi dei tipi di ticket potrebbero cambiare.

## 8. Cosa resta
- Utente: approvazione e unione. I ticket esistenti si aggiornano da soli dopo l'unione.
- Causa dei `fetch failed` e del controllo periodico fermo.
- Passi B e C dell'ADR-023 entro il 23/01/2027.
