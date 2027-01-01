# Rapporto: controllo periodico dei ticket Jira

## 1. Obiettivo
Riaprire da solo un ticket chiuso a mano su Jira mentre il gate su GitHub non e' superato, senza avvii
manuali (ADR-025, prova 5). Pull request dedicata: modifica `.github/`.

## 2. Comandi eseguiti
1. Lettura di `ticket-jira.yml` e `scripts/jira.mjs`: la riapertura esiste gia', mancava l'avvio.
2. Lettura della documentazione di GitHub su `schedule`: intervallo minimo, ritardi, sospensione.
3. Lettura del workflow con un parser YAML: controllare la sintassi.
4. `npm test` su un database locale di prova: obbligatorio prima del commit.
5. Test di Jira senza la riga `cron`: verificare che il nuovo controllo la rilevi.

## 3. File creati o modificati
Creato questo file. Modificati:

| File | sha256 |
|---|---|
| `.github/workflows/ticket-jira.yml` | `1916e931fdcb720aa79c7086e1d3fc6fb1b7ca3f0ceceb3d99bd16ecafc0392d` |
| `docs/adr/ADR-025-ticket-jira.md` | `9a1afda696af07a09aab5a556af4e0f1f7b220cdfb38d5bfffa002c192d07e48` |
| `tests/integration/jira.test.mjs` | `be8fbc5d9f0ccc1d2229ce7ca9d38d80f21e605072b9ec6799a8eaa1fac6f247` |

## 4. Esito
Test locali: 102 su 102. Senza la riga `cron` il test del workflow fallisce, come atteso. Gate SAST:
vedi i check della pull request. L'avvio programmato si puo' provare solo dopo l'unione, perche'
GitHub lo esegue solo da `main`.

## 5. Commit e pull request
Branch `feat/jira-controllo-periodico`. Numero della pull request e run di CI: nella pagina della pull
request.

## 6. Problemi incontrati
Nessuno.

## 7. Scelte da confermare
- Intervallo di 15 minuti, ai minuti 7, 22, 37 e 52: GitHub sconsiglia l'inizio dell'ora.
- Nel controllo periodico un guasto di Jira rende rossa l'esecuzione di `ticket-jira`. I gate non
  cambiano.
- Nessun avviso immediato da Jira a GitHub: servirebbe un token GitHub conservato in Jira.

## 8. Cosa resta
- Utente: approvazione e unione. Poi chiusura a mano di `POR-4`, senza altri avvii: atteso ticket
  riaperto al controllo successivo.
- Poi: prove 6, 7 e 8 dell'ADR-025.
