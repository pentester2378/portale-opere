# .security

Configurazione del gate tecnico SAST (ADR-013).

- `sast-policy.json`: pesi, soglia, normalizzazione della gravita, strumenti obbligatori e non derogabili.

Ogni modifica richiede la revisione di `pentester2378-approver` (CODEOWNERS, ruleset `protezione-main`).
Il gate tecnico non applica deroghe: le eccezioni sono Risk Acceptance valutate dal controller (ADR-007).

## Rilascio con DAST (ADR-022)
- `rilascio-policy.json`: rami ammessi, check richiesti, soglia, autori ammessi della risposta, approvatore,
  durata massima e motivo minimo dell'accettazione del rischio (ADR-024).
- `dast-target.json`: server di TEST, API, esclusioni e tipo di accesso. Mai IP, password o token.
- `dast-mitigazioni.json`: testi delle issue per regola ZAP.
