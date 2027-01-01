# Rapporto: download di PostgreSQL ripetuto nella CI

## 1. Obiettivo
Evitare che `functional-tests` fallisca quando il registro pubblico rifiuta l'immagine di PostgreSQL.
Pull request dedicata: modifica `.github/`.

## 2. Comandi eseguiti
1. Lettura dei log dei check falliti nelle PR #34, #36, #38 e #39: stesso errore, `toomanyrequests`.
2. Lettura del passo con Python e `bash -n`: controllare sintassi e struttura.
3. Esecuzione del passo con un comando `docker` finto: riuscita al primo, secondo e terzo tentativo, e
   nessuna riuscita.
4. `npm test` su un database locale di prova: obbligatorio prima del commit.

## 3. File creati o modificati
Creato questo file. Modificato `.github/workflows/functional-tests.yml`
(sha256 `eedac114fbda33072d1909b6c8eb25180fb40d78d734b4e4e8711f65df06cd30`).

## 4. Esito
Test locali: 102 su 102. Gate SAST e prova reale: vedi i check della pull request.
Primo ticket reale su Jira dopo la PR #39: `POR-1`, dalla issue #37, creato in To Do e completato dal
workflow (esecuzione 53011438122).

## 5. Commit e pull request
Branch `fix/ci-postgres-riprova`. Numero della pull request e run di CI: nella pagina della pull request.

## 6. Problemi incontrati
Un "service" di GitHub Actions scarica l'immagine prima dei passi del lavoro, con pochi tentativi
ravvicinati. Correzione: PostgreSQL si avvia in un passo, fino a quattro giri a distanza crescente.

## 7. Scelte da confermare
- Docker Hub come riserva: il digest e' lo stesso, quindi il contenuto non puo' essere diverso.
- Il database ascolta solo sull'indirizzo locale del runner.

## 8. Cosa resta
- Utente: approvazione e unione.
- Poi: prove reali dell'ADR-025 con le versioni 1.2.0-demo e 1.2.1-demo.
