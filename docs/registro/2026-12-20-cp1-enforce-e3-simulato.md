# Registro: CP1-ENFORCE, blocco E3 simulato (20 dicembre 2026)

## 1. Obiettivo
Chiudere il flusso SAST per la demo simulando il controller (richiesta dell'utente: "simulando
questi punti mancanti, che verranno poi integrati successivamente"). Un workflow con il codice di
`main` fa il lavoro del controller di dast-zap-01: riverifica le evidenze, apre il ticket,
registra l'eccezione dell'approvatore, scrive il check `release-policy-gate`.

| Esito | Quando | Check |
|---|---|---|
| PASS | gate tecnico PASS | verde; ticket aperto chiuso con commento |
| FAIL | gate tecnico FAIL senza eccezione, o riscontri non coperti, o segreti | rosso; ticket aperto o aggiornato |
| PASS_CON_ECCEZIONE | gate FAIL, ogni riscontro coperto da un'eccezione valida | verde; ticket con criticita', approvatore, giustificazione, scadenza; etichetta `rischio-accettato` |
| ERROR | evidenze non integre, di un'altra run, da fork, o errore tecnico | rosso, mai derogabile |

Ticket: GitHub Issue con etichetta `sast-ticket`, una per PR, con il ticket JSON incorporato e
allegato come artefatto `sast-ticket`. Eccezione: commento dell'approvatore nel ticket

```
/accetto-rischio
scadenza: AAAA-MM-GG
giustificazione: ...
```

Valida solo da `pentester2378-approver`, scadenza futura entro 90 giorni, giustificazione di
almeno 20 caratteri. Copre le impronte (strumento, regola, file) dei riscontri presenti in quel
momento: un riscontro nuovo riporta FAIL. Contano solo le eccezioni registrate dal bot di
GitHub Actions, non commenti scritti a mano con lo stesso formato.

## 2. Passi e comandi
| Comando | Perche' |
|---|---|
| `git checkout -b feat/policy-gate` (da `main` `5cecffd`) | branch del blocco |
| scrittura di `.security/release-policy.json` | approvatore, durata massima, strumenti non derogabili, nomi di etichette e check |
| scrittura di `scripts/policy-gate.mjs` | logica pura: impronte, comando, decisione, ticket JSON e testo |
| scrittura di `scripts/release-policy-gate.mjs` | controller simulato: eventi, API REST di GitHub con `GITHUB_TOKEN`, check |
| scrittura di `.github/workflows/release-policy-gate.yml` | `workflow_run` dopo ci-security e `issue_comment` sui ticket; nessun checkout della PR |
| scrittura di `tests/integration/policy-gate.test.mjs` | 6 test con un GitHub finto in memoria e pacchetti costruiti dal gate reale |
| `node --test "tests/**/*.test.mjs"` | 61/61 (6 nuovi) |
| prove di efficacia: controllo dell'autore tolto, riscontri scoperti ignorati, segreti derogabili | falliscono rispettivamente 2, 2 e 1 test |

## 3. File
| File | sha256 |
|---|---|
| `scripts/policy-gate.mjs` | `2788f2b0483a6d380e8059980439c3e1eb7af3ae3485eda6cf470c09488270a1` |
| `scripts/release-policy-gate.mjs` | `2705765ef4549818a1eebb1b282536d0e6a2b68d3df587e759202efbe1f561b3` |
| `.security/release-policy.json` | `e4c7f82d6c21378d56a4c2d5b2c1c30470099baf4bf566bbd471ca59b47e4f4f` |
| `.github/workflows/release-policy-gate.yml` | `6be1c6910eb3e6fa538c62d31eac20a314315fbb0ae4f49954cd1a254b67679c` |
| `tests/integration/policy-gate.test.mjs` | `807e0df6724e4ec9f7a92c3a95239596a207e28bdc005adc4ad0cb3ab9ac27c5` |

## 4. Test
- `comando dell'approvatore: autore, scadenza e giustificazione`
- `decisione: ERROR mai derogabile, segreti mai derogabili, eccezione solo sui riscontri coperti`
- `flusso completo: FAIL con ticket, eccezione dell'approvatore, PASS con eccezione, correzione e chiusura`
- `segreti: il comando dell'approvatore non basta`
- `evidenze alterate o di un'altra run: ERROR e check rosso, anche con eccezione`
- `trova: solo ci-security, run annullate ignorate, fork rifiutati`

Il workflow parte solo da `main` (`workflow_run` e `issue_comment` usano la versione del branch
predefinito): la prova reale avviene dopo il merge, con la PR dimostrativa dello scenario S1.

## 5. Commit, PR e CI
| Elemento | Valore |
|---|---|
| Branch | `feat/policy-gate` da `main` `5cecffd` |
| PR | #18 |
| Commit | `34e0be6` (controller simulato), `1ea3622` (correzione dei riscontri), commit di questo rapporto |
| CI su `34e0be6` | `ci-security` run 50625132916: gate **FAIL 69** (HIGH 1, MEDIUM 2, LOW 1; sezione 6) |
| CI su `1ea3622` | `ci-security` run 50625473377: gate **PASS 94** (MEDIUM 1, LOW 1, gli stessi di `main`), `evidence-integrity` PASS; `functional-tests` run 50625473373: **61/61** |

## 6. Problemi
- Prima CI (commit `34e0be6`): gate **FAIL 69**, due riscontri nel codice nuovo.
  - HIGH CodeQL `js/insecure-temporary-file` su `scripts/evidenze.mjs:168`: il flusso partiva
    da un test che passava alla verifica un percorso fisso in `os.tmpdir()`. Correzione nel test:
    cartella creata con `fs.mkdtempSync`.
  - MEDIUM Semgrep `detect-non-literal-regexp` su `scripts/policy-gate.mjs:34`: espressione
    regolare costruita a runtime. Correzione: ricerca con `indexOf`, senza `RegExp`.

## 7. Scelte non richieste, da confermare
- Ticket come GitHub Issue (simulazione del Jira mock), con il JSON incorporato e allegato.
- Impronta del riscontro senza numero di riga, per non invalidare l'eccezione a ogni modifica
  del file; un riscontro nuovo nello stesso file con la stessa regola resta coperto.
- Una PR da fork da' ERROR: le evidenze di un fork non sono accettate (6.2, repository di terzi).
- Limite noto: il check e' firmato dall'app GitHub Actions; una PR potrebbe creare un job con lo
  stesso nome. Il controller vero lo firmera' con una GitHub App dedicata (E4).

## 8. Cosa resta
- Utente: controllare il workflow nuovo (`.github/`), merge, poi i required checks nel ruleset:
  `functional-tests`, `evidence-integrity`, `release-policy-gate`.
- Claude: PR dimostrativa S1 (`demo/sqli-codice`) per provare FAIL, ticket, eccezione e correzione.
