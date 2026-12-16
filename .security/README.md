# .security

Configurazione del gate tecnico SAST (ADR-013).

- `sast-policy.json`: pesi, soglia, normalizzazione della gravita, strumenti obbligatori e non derogabili.

Ogni modifica richiede la revisione di `pentester2378-approver` (CODEOWNERS, ruleset `protezione-main`).
Il gate tecnico non applica deroghe: le eccezioni sono Risk Acceptance valutate dal controller (ADR-007).
