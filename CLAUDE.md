# Portale opere e associati: istruzioni per Claude

Valgono per Claude Code nel Codespace e per Claude che lavora sul repository tramite la GitHub App.

PoC DevSecOps (handoff V6). App Node 24, Express 5, EJS, PostgreSQL 17. Le decisioni approvate
(handoff, ADR, manuale del progetto) non si cambiano senza chiedere. Lingua: italiano tecnico
essenziale, anche nei commenti del codice.

## Regole vincolanti
- Mai segreti nel repository: password, token, chiavi, IP del laboratorio, `.env`, report grezzi
  degli scanner. Non stampare valori di `.env` o di `GITHUB_TOKEN`.
- Solo dati sintetici (email @example.org, codici ASS-NNNNNN e OPR-NNNNNN).
- Dipendenze npm: versione esatta, pubblicate da almeno 7 giorni, licenza e advisory controllati.
  Nessuna dipendenza nuova senza chiedere.
- GitHub Actions fissate per SHA completo, con il commento della versione.
- Nessuna installazione di pacchetti di sistema senza approvazione: la mancanza di un tool e' un
  dato di inventario. Niente `curl -k`, niente `curl | bash`, niente disattivazione di TLS.
- SQL solo con query parametrizzate; nelle viste EJS solo `<%= %>`.
- Ogni modifica ha i suoi test in `tests/integration`; `npm test` deve passare prima del commit.

## Git e GitHub
- Lavoro su branch `feat/*`, `fix/*` o `docs/*`; titoli delle PR sotto i 70 caratteri.
- Consentito: commit, push sui propri branch, apertura e aggiornamento delle PR, lettura di
  check e log.
- Vietato: merge, approvazione di PR, push su `main`, force push, modifiche a ruleset,
  impostazioni, segreti, collaboratori, webhook o CODEOWNERS, creazione di repository,
  uso dell'account pentester2378-approver. Il merge e le eccezioni sono sempre dell'utente.
- Modifiche ai workflow in `.github/` solo in PR dedicate, segnalate all'utente prima del merge.
- Vulnerabilita' dimostrative solo nei branch `demo/*` concordati, mai unite senza richiesta.

## Modo di lavorare
- Prima di modificare file, descrivi il piano. Le scelte non previste vanno confermate.
- Gate SAST (ADR-013): S = 100 - 40C - 20H - 5M - 1L; PASS se S > 90 e nessun HIGH o CRITICAL.
  Gitleaks non e' mai derogabile. Un riscontro si corregge o segue il percorso delle eccezioni:
  non si spegne la regola e non si aggiungono soppressioni.
- Se PostgreSQL non risponde nel Codespace: `sudo service postgresql start`. Le VM del
  laboratorio non sono raggiungibili dal Codespace.

## Rapporto di fine passo
Alla fine di ogni passo scrivi un rapporto in `docs/registro/AAAA-MM-GG-<checkpoint>.md`, nella
stessa PR, senza segreti, IP del laboratorio o valori di `.env`:
1. Obiettivo del passo e checkpoint (es. CP1-CRUD).
2. Comandi eseguiti, in ordine, ciascuno con una riga che spiega perche'.
3. File creati o modificati, con sha256 dei nuovi.
4. Esito dei test (pass/fail) e del gate (punteggio, CRITICAL/HIGH/MEDIUM/LOW).
5. Commit, branch, PR e numero delle run di CI.
6. Problemi incontrati, causa e correzione.
7. Scelte non richieste, da confermare.
8. Cosa resta da fare e cosa deve fare l'utente (merge, approvazioni, prove nel browser).
