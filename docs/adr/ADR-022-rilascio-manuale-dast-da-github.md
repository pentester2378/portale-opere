# ADR-022: installazione manuale e DAST richiesto da GitHub

**Stato:** approvato dall'utente il 23/12/2026 per la PoC. Numero provvisorio: gli ADR precedenti
sono nel V6, non nel repository.

## Contesto
L'applicazione viene installata a mano su TEST: non esiste un CD. Il DAST deve comunque bloccare
il rilascio, e l'esito deve comparire su GitHub con le indicazioni per correggere.

## Decisione
1. Una release nasce da un workflow, con pacchetto, sha256 e identita' (`release.json`).
2. Lo sviluppatore installa a mano su TEST e avvia il workflow `rilascio` da `main`.
3. GitHub registra la richiesta come deployment dell'ambiente `test` e aspetta.
4. `dast-zap-01` legge i deployment in polling (solo connessioni in uscita, ADR-002), prende il
   server e il tipo di accesso da `.security/dast-target.json`, verifica che il server sia tra
   quelli ammessi in locale e che `/version` dichiari il commit richiesto, poi scansiona.
5. La risposta e' lo stato del deployment. GitHub ne verifica autore, formato e commit e ricalcola
   il punteggio.
6. FAIL: rilascio rosso e issue con problema, parametro e correzione. PASS: serve
   l'approvazione di `pentester2378-approver` nell'ambiente `produzione`.
   L'ADR-024 aggiunge l'accettazione del rischio dopo un FAIL.
7. Errore tecnico o nessuna risposta entro 60 minuti: rilascio fermo, mai derogabile.

8. Prima di ogni DAST il database di TEST si ripristina ai dati sintetici iniziali
   (`dati_iniziali` nel profilo). I dati lasciati da una scansione producono falsi positivi:
   se il conteggio non torna, l'esito e' ERROR.

## Eccezione all'ADR-008, solo per la demo
Le release nascono da `main`. Per mostrare il DAST fallito sono ammesse pre-release con suffisso
`-demo` dal branch `demo/blind-sqli`, da installare solo su TEST. Il branch non viene unito.

## Effetto sugli altri ADR
| ADR | Effetto |
|---|---|
| 002 connessioni solo in uscita | invariato |
| 008 artefatto con sha256 | invariato, con l'eccezione qui sopra |
| 009 stack del controller (proposto) | senza Ansible |
| 010 polling 60 s | legge le richieste di rilascio, non le release |
| 013 gate SAST | invariato |
| 014 soglia DAST | **da allineare**: chiede zero Medium, la policy della PoC blocca solo su High e punteggio fino a 90 |
| 018 controller | valuta e risponde, non installa |

## Limiti
- L'installazione in PROD e' fuori dalla PoC: ci si ferma alla release autorizzata.
- `/version` prova l'identita' dichiarata, non l'integrita' dei file installati.
- Con un token personale la risposta porta il nome dell'utente che lo ha creato. In esercizio
  serve una GitHub App dedicata.
- Il proprietario del repository puo' cambiare le regole: la separazione dei ruoli richiede
  un'organizzazione.
