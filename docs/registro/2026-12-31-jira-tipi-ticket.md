# Rapporto: tipi di ticket di Jira non trovati (ADR-025)

## 1. Obiettivo
Correggere la prima sincronizzazione reale: collegamento riuscito, ticket non creato.

## 2. Comandi eseguiti
1. `gh api` su esecuzione e log di `release-policy-gate` dopo l'unione della PR #38: leggere l'avviso.
2. Controllo dell'utente nelle impostazioni di Jira: i tipi Bug e Task sono presenti nel progetto.
3. Documentazione Atlassian: i tipi creabili da un account hanno una richiesta dedicata.
4. `npm test` e tre modifiche volute allo script: controllare che i test le rilevino.

## 3. File creati o modificati
Creato questo file. Modificati: `scripts/jira.mjs` e `tests/integration/jira.test.mjs`.

## 4. Esito
Test locali: 102 su 102, uno nuovo. Mutazioni rilevate: 3 su 3. Gate SAST: vedi i check della pull
request.

Prova reale, esecuzione 53008729890: token, sito e progetto validi; avviso `tipo di ticket assente nel
progetto: Bug o Task`; nessun ticket creato. Il gate SAST e' rimasto superato: il guasto di Jira non
cambia l'esito, come richiesto dall'ADR-025.

## 5. Commit e pull request
Branch `fix/jira-tipi-ticket`. Numero della pull request e run di CI: nella pagina della pull request.

## 6. Problemi incontrati
- Lo script leggeva i tipi dai dati del progetto, che non li riportano sempre. Causa probabile, da
  confermare con la prova reale. Correzione: richiesta dedicata ai tipi che l'account puo' creare.
- Il messaggio non elencava i tipi presenti e il sommario diceva che non c'era nulla da riportare.
  Corretti entrambi.
- Il Jira simulato dei test rispondeva come lo script si aspettava, non come il servizio vero: per
  questo il difetto non e' emerso prima.

## 7. Scelte da confermare
- Vale anche il nome originale di un tipo, se Jira lo mostra tradotto.
- Rilanciato a mano il solo check `functional-tests` della PR #38, bloccato dal limite del registro.

## 8. Cosa resta
- Utente: approvazione, unione e verifica del primo ticket su Jira.
- Poi: ripetizione automatica del download di PostgreSQL nella CI e prove reali dell'ADR-025.
