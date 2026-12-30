# ADR-025: ticket su Jira per i difetti del DAST

**Stato:** proposto il 30/12/2026. Si approva unendo la pull request. Sostituisce l'ADR-003
(Jira simulato con file JSON).

## Contesto
Il DAST fallito apre una issue GitHub `dast-ticket`; la versione corretta la chiude. Jira era previsto
dall'ADR-003 ma non e' mai stato realizzato. L'utente chiede di averlo nella PoC e di scegliere
l'ordine: da GitHub a Jira o da Jira a GitHub.

## Decisione proposta
**Da GitHub a Jira.** Prima si apre la issue, poi GitHub crea il ticket. Decide GitHub, Jira mostra.

| Motivo | Perche' |
|---|---|
| L'esito del DAST arriva su GitHub | partendo da Jira ci sarebbe un passaggio in piu' |
| Il blocco non dipende da Jira | con Jira fermo la issue si apre lo stesso e la versione resta bloccata |
| Meno permessi | GitHub scrive ticket in un solo progetto; al contrario Jira dovrebbe scrivere nel repository |

Per la PoC si usa un sito Jira Cloud di prova, separato da quello aziendale.

| Su GitHub | Su Jira |
|---|---|
| Issue aperta | si crea il ticket, con versione, punteggio, difetti e link alla issue |
| Nuovo DAST fallito, stessa issue | si aggiorna lo stesso ticket |
| Rischio accettato | etichetta `rischio-accettato`, scadenza nel campo data, motivo nella descrizione |
| Issue chiusa da un DAST superato | il ticket passa a completato |

Il numero del ticket viene scritto in un commento della issue.

## Funzionamento
Un workflow nuovo, `ticket-jira`, confronta le issue `dast-ticket` con i ticket e corregge le
differenze. Parte in due modi: dentro `rilascio`, dopo `attesa-dast`; oppure a mano, per recuperare
dopo un guasto di Jira. Ripeterlo non crea doppioni.

## Regole
| Regola | Motivo |
|---|---|
| Un errore di Jira non cambia l'esito del DAST e non ferma `autorizza-prod` | Jira e' una copia, non un controllo |
| Dentro `rilascio` l'errore appare come avviso; avviato a mano, il workflow fallisce | il guasto si vede senza falsare il rilascio |
| Un ticket chiuso a mano viene riaperto alla sincronizzazione successiva, se la issue e' aperta | Jira non sblocca una versione |
| Ne' un commento ne' uno stato su Jira valgono come accettazione del rischio | vale solo l'ADR-024 |
| Ogni ticket porta un'etichetta con il numero della issue, cercata prima di creare | niente doppioni |
| Il ticket si crea solo per issue aperte e scritte dal workflow | niente ticket per issue vecchie o scritte da altri |
| Nel ticket mai payload, indirizzi del laboratorio o report grezzi | come nelle issue |

## Accesso
- Account di servizio Jira, con permessi solo sul progetto della PoC. Se il piano gratuito non lo
  consente, un account Jira dedicato.
- Token con i soli permessi `read:jira-work` e `write:jira-work`. Scade al massimo dopo un anno.
- Token nell'ambiente GitHub `jira`, utilizzabile solo da `main`. Lo inserisce l'utente. Il lavoro
  che lo usa e' separato da quello che decide l'esito.
- Nessuna dipendenza nuova: si usa `fetch` di Node.
- GitHub contatta Jira Cloud, non il laboratorio: l'ADR-002 resta valido.

## Cosa cambia
| Elemento | Modifica |
|---|---|
| `scripts/jira.mjs` | nuovo: confronto e aggiornamento |
| `.security/jira-policy.json` | nuovo: etichette e tipo di ticket |
| `tests/integration/jira.test.mjs` | nuovo: un test per ogni regola, con Jira simulato |
| `.github/workflows/ticket-jira.yml` | nuovo |
| `.github/workflows/rilascio.yml` | un lavoro in piu' dopo `attesa-dast` |
| `scripts/rilascio.mjs`, `dast-zap-01` | nessuna |

Script e policy in una pull request, workflow in un'altra dedicata.

## Prove di accettazione
Reali, su TEST e sul sito Jira di prova:
1. 1.1.0-demo: `FAIL 79`, issue e ticket creati, numero del ticket nella issue.
2. Ticket chiuso a mano, poi `ticket-jira`: ticket riaperto, versione ancora bloccata.
3. Rischio accettato e nuovo `rilascio`: stesso ticket, con etichetta, motivo e scadenza.
4. 1.1.1-demo con token non valido: `PASS 99`, issue chiusa, avviso su Jira, approvazione possibile.
5. Token ripristinato, poi `ticket-jira` a mano: ticket completato.

## Ritorno indietro
Una pull request che toglie il lavoro da `rilascio`, poi revoca del token. Le issue continuano a
funzionare come oggi.

## Limiti
- Riguarda i difetti del DAST. Le eccezioni del SAST (issue `sast-ticket`) restano su GitHub.
- Il lavoro pianificato puo' nascere su Jira, con il numero riportato nella pull request: fuori da
  questa decisione.
- Un Jira aziendale raggiungibile solo dalla rete interna richiede che a creare il ticket sia un
  server interno. L'ordine non cambia.
- Tra un rilascio e l'altro il ticket non si aggiorna, salvo avvio a mano.
- Lo spostamento del repository (passo B dell'ADR-023) richiede di ricontrollare l'ambiente `jira`.

## Decisione richiesta all'utente
Approvazione della proposta, compreso l'uso di un sito Jira Cloud di prova.
