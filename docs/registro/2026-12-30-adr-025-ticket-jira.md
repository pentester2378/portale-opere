# Rapporto: proposta ADR-025, tracciamento dei gate su Jira

## 1. Obiettivo
Decidere come tracciare su Jira ogni gate (SAST, DAST, approvazione) e in quale ordine. Solo
documenti: nessuna modifica a codice, policy o workflow.

## 2. Comandi eseguiti
1. `git grep -i jira` e lettura dell'handoff V7: verificare che cosa era previsto e che cosa esiste.
2. Lettura di `rilascio.mjs` e `rilascio.yml`: trovare dove collegare Jira senza toccare l'esito.
3. `gh api` sulle issue `dast-ticket`: due issue, #28 e #33, entrambe chiuse.
4. Documentazione Atlassian su token e account di servizio: permessi, scadenza e indirizzo dell'API.
5. `gh api` su check, stati del commit e approvazioni: verificare dove ogni gate scrive l'esito.
6. `npm test` su un database locale di prova: obbligatorio prima del commit.

## 3. File creati
| File | sha256 |
|---|---|
| `docs/adr/ADR-025-ticket-jira.md` | `1cca4fe9e680bc2388dcc63e4f601b12c990d5612a5603e301656e014dfc8fd0` |
| `docs/registro/2026-12-30-adr-025-ticket-jira.md` | questo file |

## 4. Esito
Test locali: 85 su 85 (Node 22; la CI usa Node 24). Gate SAST: vedi i check della pull request.

## 5. Commit e pull request
Branch `docs/adr-025-ticket-jira`. Numero della pull request e run di CI: nella pagina della
pull request.

## 6. Problemi incontrati
- Jira era previsto dall'ADR-003 ma non era mai stato realizzato ne' segnalato nel documento di
  progetto v1.0. Correzione: questa proposta e l'aggiornamento del documento.
- La documentazione consultata non dice se il piano gratuito di Jira consente gli account di
  servizio. Si verifica alla creazione del sito; in alternativa si usa un account dedicato.
- La prima stesura copriva solo i blocchi del DAST. L'utente ha precisato che Jira deve tracciare ogni
  gate. Correzione: proposta riscritta nella stessa pull request.

## 7. Scelte da confermare
- Due tipi di ticket: uno per versione con tutti i gate, uno per ogni difetto che blocca.
- Il SAST superato di una pull request non genera un ticket finche' non diventa una versione.
- Sito Jira Cloud di prova, separato da quello aziendale.
- Rischio accettato indicato con etichetta e scadenza, non con uno stato dedicato: non richiede di
  modificare il flusso del progetto Jira.
- Con Jira fermo il rilascio prosegue e mostra un avviso.

## 8. Cosa resta
- Utente: approvare l'ADR-025 unendo la pull request; creare il sito Jira, il token e l'ambiente
  GitHub `jira`, con istruzioni passo per passo.
- Poi: script, policy e test in una pull request; workflow in una pull request dedicata; prove reali.
