# Rapporto: script per i ticket Jira (ADR-025)

## 1. Obiettivo
Scrivere e provare lo script che riporta su Jira gli esiti di SAST, DAST e approvazione. Nessun
workflow lo avvia ancora: arriva in una pull request dedicata.

## 2. Comandi eseguiti
1. Lettura di `rilascio.mjs`, `policy-gate.mjs` e `release-policy-gate.mjs`: riusare i formati esistenti.
2. `gh api` su release, stati, check, approvazioni e issue #20 e #33: conoscere la forma reale dei dati.
3. Documentazione Atlassian su ricerca, permessi e indirizzo dell'API.
4. `node --test tests/integration/jira.test.mjs`: prove con GitHub e Jira simulati.
5. 20 modifiche volute allo script, una alla volta: controllare che i test le rilevino.
6. `npm test` su un database locale di prova: obbligatorio prima del commit.

## 3. File creati o modificati
| File | sha256 |
|---|---|
| `scripts/jira.mjs` | `6c3badeca0b7fe598828229a27f539bb2f75dd2c66738e973dde056c1dfb65ab` |
| `.security/jira-policy.json` | `6b9d2fcfd5711b5dc172a1e7f50cab7dcb3a5b065c7e0422f7199274f9a2feaf` |
| `tests/integration/jira.test.mjs` | `d36e8fba80bb2d0298fdaee2ebd61789a1c4d1f7fb824bf84b6a810556e44ef9` |
| `docs/registro/2026-12-30-jira-script.md` | questo file |

Modificati: `.security/README.md` e ADR-025 (stato approvato, collegamento tra i ticket).

## 4. Esito
Test locali: 100 su 100, di cui 15 nuovi (Node 22; la CI usa Node 24). Mutazioni rilevate: 20 su 20.
Gate SAST: vedi i check della pull request. Collegamento con il Jira vero: non ancora provato.

## 5. Commit e pull request
Branch `feat/jira-script`. Numero della pull request e run di CI: nella pagina della pull request.

## 6. Problemi incontrati
- La ricerca di Jira si aggiorna in ritardo: due esecuzioni vicine potrebbero creare doppioni.
  Correzione: dopo la creazione lo script aspetta che il ticket sia visibile.
- Una scrittura con risposta incerta (errore 5xx) potrebbe essere riuscita: non si ripete.
- Suite completa ferma al primo tentativo: PostgreSQL locale era spento.
- Primo commit bloccato dal SAST: 4 HIGH di CodeQL nel file di test (espressioni regolari imprecise) e
  1 MEDIUM di Semgrep nello script (`Object.assign`). Issue #37. Correzione: codice riscritto, senza
  eccezioni ne' soppressioni.
- `functional-tests` fallito prima di partire: il registro pubblico ha rifiutato l'immagine di PostgreSQL
  (`toomanyrequests`), come nella PR #34. Controlli rieseguiti. E' la seconda volta: va valutato un
  registro diverso, in una pull request dedicata ai workflow.

## 7. Scelte da confermare
- Ticket del difetto e della versione uniti da un collegamento di Jira, non dal numero nel testo.
- Difetto di tipo Bug, oppure Task se il progetto non ha Bug; versione di tipo Task.
- Se un ticket viene rifiutato, gli altri vengono scritti lo stesso.
- Sito Jira in prova Standard, attivata da Atlassian: con il passaggio a Free i permessi dell'account
  di servizio vanno ricontrollati. Token in scadenza il 30/03/2027.

## 8. Cosa resta
- Utente: approvazione con l'account approvatore e unione.
- Poi: workflow `ticket-jira` in una pull request dedicata, prova di collegamento, prove reali.
