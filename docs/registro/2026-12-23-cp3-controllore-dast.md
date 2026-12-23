# Registro: CP3, controllore DAST per dast-zap-01 (23 dicembre 2026)

## 1. Obiettivo
Lo script che su `dast-zap-01` legge le richieste di DAST da GitHub, scansiona TEST e risponde
(ADR-022). Non e' ancora installato sulla VM.

## 2. Passi e comandi
| Comando | Perche' |
|---|---|
| `git checkout -b feat/dast-vm feat/rilascio-dast` | dipende dalla logica della PR #24 |
| `git checkout origin/feat/dast-demo -- ...` | riuso di piano ZAP, gate, policy, login e test della PR #21, senza il suo workflow |
| scrittura di `controllore.mjs` ed `esito.mjs` | ciclo completo; processo separato per il report |
| `npm test` con PostgreSQL 16 locale | 81/81 |
| prova completa: app in HTTPS con CA di prova, ZAP 2.17.1, GitHub finto | tabella nella sezione 4 |

## 3. File
| File | sha256 |
|---|---|
| `scripts/dast/controllore.mjs` | `581d61b44a56a4cfd35fc68b80db4fef94e57533c660c792775ba0e7b9780308` |
| `scripts/dast/esito.mjs` | `fdef325637ca5c244895bd88fe2eac58afbe0459507cb72b07a9cb288e394d3e` |
| `scripts/dast/sessione.mjs` | `926a23867e6a6e5e8da7253ac5a4c690041024fa4047421ecda4092d5a91390c` |
| `scripts/dast-gate.mjs` | `1e22a3b78104108b6b030f0abd6845c3a0a34eacd351df018d69dd5e4a96513f` |
| `dast/zap-plan.yaml` | `8ac4fe6cf3eb4dbc561e31064097af731c1bdf939d3f658564671730f6bfbda1` |
| `.security/dast-policy.json` | `931d521218e9571fadfbb0920c983d01bace7f5a4b57f87527174ada2577c2d7` |
| `tests/integration/controllore-dast.test.mjs` | `3a95620a0669986cfed66503a29a6ddea9d96fb3c530320973df8f499b3869b7` |
| `tests/integration/dast-gate.test.mjs` | `b0f978bd48b64e6b148958dfa3bf27ed16c7951f0b93d99311d77675f6beb9b6` |
| `infra/dast-zap-01/dast-controllore.service` | `5f2e830581bf7b524443bfbd4f1f5a0c6319b32d9023cce6bb67a69270da06ba` |
| `infra/dast-zap-01/dast-controllore.timer` | `b45649114b76900881e5a4b494e1e22deb27620d37543160f85e436ef76aa1eb` |
| `infra/dast-zap-01/dast.env.esempio` | `d1a10cb84a5fa531ed0ac6f1ab7a3941c9bf00677bd86745b9cab5c88b21ef13` |

Modificati: `scripts/rilascio.mjs` e `.security/dast-target.json` (`dati_iniziali`), ADR-022.

## 4. Test e gate
Gate SAST **PASS 94** su `7df7484`: CRITICAL 0, HIGH 0, MEDIUM 1, LOW 1, non nei file nuovi.

| Prova con ZAP reale, in locale | Esito |
|---|---|
| 1.1.0-demo, dati iniziali | FAIL 78: 40018 su `codice`, 10035, 40014 |
| 1.1.1-demo, dati iniziali | PASS 98: 10035, 40014 |
| 1.1.1-demo, dati della scansione precedente | ERROR `dati-da-ripristinare` |
| versione diversa, server non ammesso, limite basso, CA mancante | ERROR con il motivo |

Durata di una scansione: circa 105 secondi. Il Low 10035 e' l'intestazione HSTS mancante nel proxy
di prova: su TEST la aggiunge Nginx.

## 5. Commit, PR e CI
Commit `57698f0`, `7df7484` e commit di questo rapporto; branch `feat/dast-vm`; PR #26;
`ci-security` run 51318022046 (FAIL 59) e 51319799738 (PASS 94).

## 6. Problemi
- **Falso positivo sulla versione corretta.** I nomi salvati dalla scansione precedente facevano
  rispondere "gia' esistente" invece di "creato", e ZAP segnalava SQL injection su `nome`. In CI il
  database era sempre nuovo. Correzione: controllo dei dati iniziali prima di ZAP.
- **Cookie nel registro di ZAP.** Il replacer scrive i valori delle regole. Correzione: cookie e
  token oscurati in registro e report a fine scansione.
- **Gate FAIL 59 sul primo commit.** HIGH `js/file-system-race`: ora un solo descrittore. MEDIUM
  `js/file-access-to-http`: configurazione e segreti dall'ambiente, report ridotto da un processo
  separato. Ticket SAST #27 aperto e chiuso dal gate.
- `functional-tests` run 51319798650 non partita: limite di traffico del registro delle immagini.

## 7. Scelte non richieste, da confermare
- Controllore in Node, per riusare gli script gia' provati; l'ADR-009 (proposto) indicava Python.
  Serve Node 24 su `dast-zap-01`.
- Limite di richieste dell'app su TEST ad almeno 10000 al minuto, altrimenti ERROR.
- Il controllore gira con `zapsvc`; `cdsvc` non serve nella PoC.

## 8. Cosa resta
- Utente: merge di #24, #25 e #26 in ordine; output di CP2-a; token GitHub con il solo permesso
  sui deployment, creato e conservato dall'utente.
- Poi: installazione su TEST e su `dast-zap-01`, con approvazione dei pacchetti.
