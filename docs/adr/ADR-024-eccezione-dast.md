# ADR-024: accettazione del rischio nel DAST

**Stato:** approvato dall'utente il 29/12/2026 (PR #31). Modifica il punto 6 dell'ADR-022.

## Contesto
Nel SAST l'approvatore puo' accettare un rischio con `/accetto-rischio`: provato il 20/12/2026 sulla
PR #19 (gate tecnico FAIL 74, ticket #20). Nel DAST non puo': con FAIL il job `autorizza-prod` viene
saltato, come per la 1.1.0-demo (FAIL 79, ticket #28). L'unica strada e' correggere. L'utente chiede
la stessa possibilita' nel DAST.

## Decisione proposta
1. Il DAST fallisce e apre la issue `dast-ticket`, come oggi. La issue riporta anche il comando gia'
   compilato con versione, commit e difetti trovati.
2. L'approvatore lo scrive in un commento della issue, con scadenza e motivo:

   ```
   /accetto-rischio
   versione: 1.1.0-demo
   commit: c3dc5d3
   difetti: 40018:codice, 40014:nome
   scadenza: 2027-01-31
   giustificazione: motivo, misure compensative, piano di correzione
   ```

3. Lo sviluppatore ripristina i dati di TEST e avvia un nuovo `rilascio` della stessa versione. Il
   DAST viene rifatto per intero.
4. Se il DAST fallisce, `attesa-dast` cerca un'accettazione valida. Se copre tutti i difetti
   l'esito e' `PASS_CON_ECCEZIONE`, altrimenti resta `FAIL`.
5. L'approvatore autorizza nell'ambiente `produzione`, come oggi. Il riepilogo mostra punteggio,
   difetti accettati, motivo e scadenza.

L'accettazione da sola non autorizza nulla: servono anche il nuovo DAST e l'approvazione finale.

## Regole
| Regola | Motivo |
|---|---|
| Conta solo un commento di `approvatore` (`.security/rilascio-policy.json`) | lo sviluppatore non puo' accettare il proprio rischio |
| Un commento modificato dopo la pubblicazione non vale | chi amministra il repository puo' modificare i commenti altrui |
| I difetti accettati si leggono dal commento, mai dal testo della issue | il testo della issue puo' essere cambiato |
| Vale solo per la versione e il commit indicati | la riga di esito porta un solo parametro per regola: un difetto nuovo sullo stesso parametro non si distinguerebbe |
| Ogni difetto trovato deve essere nell'elenco | un difetto nuovo blocca di nuovo |
| Se i difetti elencati nell'esito sono meno di quelli contati, resta `FAIL` | la riga e' limitata a 140 caratteri e puo' essere troncata |
| Scadenza futura, al massimo 90 giorni dalla data del commento; motivo di almeno 20 caratteri | come nel SAST |
| `ERROR` non e' mai derogabile | ADR-022, punto 7 |

Per revocare l'accettazione si cancella il commento.

## Cosa cambia
| Elemento | Modifica |
|---|---|
| `scripts/rilascio.mjs` | lettura e controllo dell'accettazione, nuovo esito, testo della issue |
| `.security/rilascio-policy.json` | giorni massimi, lunghezza minima del motivo, etichetta `rischio-accettato` |
| `tests/integration/rilascio.test.mjs` | un test per ogni regola |
| `.github/workflows/rilascio.yml` | nessuna: `attesa-dast` ha gia' `issues: write` |
| `dast-zap-01` | nessuna: continua a scrivere `FAIL 79`, l'esito tecnico non viene alterato |

Lo stato del commit `release-dast-gate` diventa `success` con testo `PASS_CON_ECCEZIONE 79`. La
issue resta aperta con l'etichetta `rischio-accettato`, finche' una versione corretta non passa.

`scripts/` e `.security/` richiedono la revisione dell'approvatore.

## Prove di accettazione
Automatiche, nei test: una per ogni riga della tabella "Regole".

Reali, su TEST:
1. 1.1.0-demo senza accettazione: `FAIL 79`, `autorizza-prod` saltato.
2. Comando scritto da `pentester2378` e nuovo `rilascio`: ancora `FAIL 79`.
3. Comando scritto da `pentester2378-approver` e nuovo `rilascio`: `PASS_CON_ECCEZIONE 79`, in attesa
   dell'approvazione.
4. Approvazione in `produzione`: release autorizzata, issue ancora aperta.
5. 1.1.1-demo: `PASS 99`, issue chiusa.

## Ritorno indietro
Una pull request che annulla la modifica: si torna all'ADR-022, dove un FAIL non e' derogabile.

## Limiti
- La 1.1.0-demo resta solo su TEST anche se autorizzata.
- La scadenza impedisce nuovi rilasci, ma non ritira una versione gia' autorizzata: va seguita a mano.
- GitHub vede un solo parametro per regola. Prima di accettare, l'approvatore deve leggere il report
  completo su `dast-zap-01`.
- La stessa persona accetta il rischio e poi autorizza. In azienda conviene che ad accettare sia il
  responsabile del rischio.
- Nella PoC gli account sono della stessa persona. Restano le debolezze 2 e 3 dell'ADR-023: chi
  amministra il repository puo' cambiare le regole, e un PASS puo' essere scritto con il token dello
  sviluppatore. Le chiudono i passi B e C.

## Decisioni richieste all'utente
1. Approvazione della proposta.
2. Difetti mai accettabili: nessuno, come proposto qui, oppure un elenco di regole ZAP. Se si esclude
   la SQL Injection (40018), la prova sulla 1.1.0-demo non e' possibile.
