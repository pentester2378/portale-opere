# Registro: CP2-b, logica del rilascio con DAST (23 dicembre 2026)

## 1. Obiettivo
Richiedere da GitHub il DAST della versione installata a mano su TEST e riportare su GitHub esito
e correzione (ADR-022). Questa PR contiene solo la logica; i workflow sono nella PR #25.

## 2. Passi e comandi
| Comando | Perche' |
|---|---|
| `git checkout -b feat/rilascio-dast origin/main` | branch del passo, da `b647853` |
| scrittura di `scripts/rilascio.mjs` | `prepara`, `richiedi`, `attendi` con le API REST di GitHub |
| scrittura dei tre JSON in `.security/` | regole, profilo DAST, testi delle correzioni |
| `node --test` su `rilascio`, `policy-gate`, `evidenze` | 20/20 in locale, senza database |

## 3. File
| File | sha256 |
|---|---|
| `scripts/rilascio.mjs` | `5c11443aea1d1b217aa4b6eeaf1fd3d220a747fe041f3da0443766370cf8b80b` |
| `tests/integration/rilascio.test.mjs` | `d71fed153c4ed929c83b21cc959b2313a65dfca9f382501d468a05070ca37eea` |
| `.security/rilascio-policy.json` | `d0f1304fd3f9cc2d5a1713af0ccf0f2edecc86d7dbe7a63aabd7a6bcc73b506e` |
| `.security/dast-target.json` | `02964bf27879e8d0fe934e5cb32b29229a67575432cc4be60f32a7783e477dbe` |
| `.security/dast-mitigazioni.json` | `aefa58dd5162d6cefb3295a3aeafea5cd6361e6cd1713103c6554a71a8627747` |
| `docs/adr/ADR-022-rilascio-manuale-dast-da-github.md` | `d3d0e4d1290eab94e87184c55c5fef629f7fd473ffcb437170ef0e972513ec0f` |

Modificato: `.security/README.md`.

## 4. Test e gate
70/70 in CI (8 nuovi). Gate SAST **PASS 94**: CRITICAL 0, HIGH 0, MEDIUM 1, LOW 1, entrambi in
`src/app.js`, non modificato qui.

## 5. Commit, PR e CI
Commit `b40781e` e commit di questo rapporto; branch `feat/rilascio-dast`; PR #24;
`ci-security` run 51308143753, `functional-tests` run 51308143844.

## 6. Problemi
Nessuno.

## 7. Scelte non richieste, da confermare
- La richiesta e la risposta passano dal deployment dell'ambiente `test`, non da uno stato del
  commit: ogni richiesta ha la sua risposta e un vecchio PASS non vale per un nuovo rilascio.
- Issue e stato del commit li scrive il workflow, non `dast-zap-01`: al token della VM basta il
  permesso sui deployment.
- Il punteggio viene ricalcolato su GitHub. Soglia e pesi sono quelli della demo DAST: bloccano
  High e punteggio fino a 90, non un singolo Medium (ADR-014 da allineare).
- L'autore ammesso della risposta e' `pentester2378`, che creera' il token: e' la stessa persona
  che avvia il rilascio. Limite della PoC, da togliere con una GitHub App.

## 8. Cosa resta
- Utente: revisione e merge di questa PR, poi della #25; ambiente `produzione`.
- Poi: installazione su TEST e script di `dast-zap-01`.
