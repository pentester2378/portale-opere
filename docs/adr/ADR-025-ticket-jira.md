# ADR-025: tracciamento dei gate su Jira

**Stato:** approvato dall'utente il 30/12/2026 (PR #35). Sostituisce l'ADR-003 (Jira simulato con
file JSON).

## Contesto
I gate sono tre: SAST, DAST e approvazione. Gli esiti oggi sono solo su GitHub, in punti diversi:
check, stato del commit, issue `sast-ticket` e `dast-ticket`, approvazione dell'esecuzione. Jira era
previsto dall'ADR-003 ma non e' mai stato realizzato. L'utente chiede che nella PoC Jira tracci ogni
gate, superato o fallito.

## Decisione proposta
**Da GitHub a Jira.** Il gate da' l'esito su GitHub, poi GitHub lo riporta su Jira. Decide GitHub,
Jira mostra.

| Motivo | Perche' |
|---|---|
| Gli esiti nascono su GitHub | partendo da Jira ci sarebbe un passaggio in piu' |
| Il blocco non dipende da Jira | con Jira fermo la versione resta bloccata lo stesso |
| Meno permessi | GitHub scrive ticket in un solo progetto; al contrario Jira dovrebbe scrivere nel repository |

Per la PoC si usa un sito Jira Cloud di prova, separato da quello aziendale.

### Due tipi di ticket
**Ticket della versione**, uno per ogni release. Contiene l'esito di tutti i gate:

| Gate | Esito riportato | Origine su GitHub |
|---|---|---|
| SAST | esito e difetti per gravita' | check `release-policy-gate` del commit |
| DAST | esito e punteggio | stato `release-dast-gate` del commit |
| Approvazione | in attesa, approvata o rifiutata, da chi e quando | approvazione dell'esecuzione `rilascio` |

Ogni nuovo tentativo aggiunge un commento: la storia resta leggibile. Il ticket si completa quando
la versione e' autorizzata, oppure quando ne viene autorizzata una successiva della stessa linea.

**Ticket del difetto**, uno per ogni issue `sast-ticket` o `dast-ticket`. Si apre quando un gate
blocca, prima ancora che esista una versione nel caso del SAST:

| Su GitHub | Su Jira |
|---|---|
| Issue aperta | si crea il ticket, con difetti e link alla issue |
| Stesso difetto a un nuovo controllo | si aggiorna lo stesso ticket |
| Rischio accettato | etichetta `rischio-accettato`, scadenza nel campo data, motivo nella descrizione |
| Issue chiusa | il ticket passa a completato |

Il ticket del difetto del DAST e quello della versione sono collegati con un collegamento di Jira,
visibile da entrambi. I numeri dei ticket vengono scritti anche nelle issue.

## Funzionamento
Un workflow nuovo, `ticket-jira`, legge gli esiti da GitHub, li confronta con i ticket e corregge le
differenze. Ripeterlo non crea doppioni. Parte:

| Quando | Che cosa aggiorna |
|---|---|
| dopo `release-policy-gate` | difetti del SAST |
| dopo `release` | crea il ticket della versione, con l'esito del SAST |
| in `rilascio`, dopo `attesa-dast` | esito del DAST e difetti |
| in `rilascio`, dopo `autorizza-prod` | approvazione o rifiuto |
| ogni 15 minuti circa | tutto: corregge i ticket cambiati a mano su Jira (aggiunta del 02/01/2027) |
| a mano | tutto, per recuperare dopo un guasto di Jira |

## Regole
| Regola | Motivo |
|---|---|
| Un errore di Jira non cambia l'esito di nessun gate | Jira e' una copia, non un controllo |
| Nei workflow dei gate l'errore appare come avviso; nel controllo periodico e a mano, `ticket-jira` fallisce | il guasto si vede senza falsare il rilascio |
| Un ticket chiuso a mano viene riaperto alla sincronizzazione successiva, se su GitHub e' aperto | Jira non sblocca una versione |
| Ne' un commento ne' uno stato su Jira valgono come approvazione o accettazione del rischio | valgono solo gli ADR-022 e ADR-024 |
| Ogni ticket porta un'etichetta con la versione o il numero della issue, cercata prima di creare | niente doppioni |
| Contano solo issue scritte dai workflow e versioni pubblicate dopo l'attivazione | niente ticket per lo storico o per issue scritte da altri |
| Nel ticket mai segreti, payload, indirizzi del laboratorio o report grezzi | come nelle issue |

## Accesso
- Account di servizio Jira, con permessi solo sul progetto della PoC. Se il piano gratuito non lo
  consente, un account Jira dedicato.
- Token con i soli permessi `read:jira-work` e `write:jira-work`. Scade al massimo dopo un anno.
- Token nell'ambiente GitHub `jira`, utilizzabile solo da `main`: una pull request non puo'
  leggerlo. Lo inserisce l'utente. Il lavoro che lo usa e' separato da quelli che decidono.
- Nessuna dipendenza nuova: si usa `fetch` di Node.
- GitHub contatta Jira Cloud, non il laboratorio: l'ADR-002 resta valido.

## Cosa cambia
| Elemento | Modifica |
|---|---|
| `scripts/jira.mjs` | nuovo: confronto e aggiornamento |
| `.security/jira-policy.json` | nuovo: etichette e tipi di ticket |
| `tests/integration/jira.test.mjs` | nuovo: un test per ogni regola, con Jira simulato |
| `.github/workflows/ticket-jira.yml` | nuovo |
| `release-policy-gate.yml`, `release.yml`, `rilascio.yml` | un lavoro in piu' che avvia `ticket-jira`; due in `rilascio.yml` |
| Script dei gate, `dast-zap-01` | nessuna |

Script e policy in una pull request, workflow in un'altra dedicata.

## Prove di accettazione
Reali, su TEST e sul sito Jira di prova. Servono due versioni nuove, una con difetto e una corretta,
perche' quelle esistenti sono precedenti all'attivazione.
1. Pull request con un difetto nel codice: SAST `FAIL`, ticket del difetto creato.
2. Codice corretto: ticket del difetto completato.
3. Nuova release con difetto visibile solo al DAST: ticket della versione, SAST superato.
4. DAST `FAIL`: gate aggiornato sul ticket della versione e ticket del difetto creato.
5. Ticket chiuso a mano: il controllo periodico lo riapre, versione ancora bloccata.
6. Rischio accettato e approvazione: esito, motivo, scadenza e approvatore sui ticket.
7. Versione corretta con token non valido: `PASS`, avviso su Jira, approvazione possibile.
8. Token ripristinato e `ticket-jira` a mano: tutti i ticket completati.

## Ritorno indietro
Una pull request che toglie i lavori dai workflow, poi revoca del token. Gate e issue continuano a
funzionare come oggi.

## Limiti
- Il controllo periodico non e' immediato: GitHub puo' ritardare o saltare un avvio programmato, e nei
  repository pubblici lo sospende dopo 60 giorni senza attivita'. Un avviso immediato da Jira
  richiederebbe un token GitHub conservato in Jira: escluso. Il 02/01/2027, a oltre tre ore
  dall'attivazione, non era ancora partito: nessuna garanzia si basa su questo avvio.
- Il SAST superato di una pull request compare su Jira solo quando il codice diventa una versione.
- L'installazione su TEST non e' un gate: GitHub conosce solo la versione dichiarata, che il DAST
  confronta con quella in funzione.
- Il lavoro pianificato puo' nascere su Jira, con il numero riportato nella pull request: fuori da
  questa decisione.
- Un Jira aziendale raggiungibile solo dalla rete interna richiede che a scrivere i ticket sia un
  server interno. L'ordine non cambia.
- Lo spostamento del repository (passo B dell'ADR-023) richiede di ricontrollare l'ambiente `jira`.

## Decisione richiesta all'utente
Approvazione della proposta, compresi i due tipi di ticket e il sito Jira Cloud di prova.
