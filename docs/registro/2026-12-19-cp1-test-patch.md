# Registro: CP1-TEST, aggiunta di PATCH (19 dicembre 2026)

## 1. Obiettivo
Aggiungere `PATCH` alle API di tipologie, associati e opere, come deciso dall'utente nel CP1-TEST
("PUT e poi PATCH"). Formato confermato: oggetto JSON con i soli campi da cambiare,
`Content-Type: application/json`. JSON Patch (RFC 6902) e' registrato nel manuale (Appendice F)
tra le attivita' successive. Capitolo 15.7 del manuale, passo 15g.

| Richiesta | Esito |
|---|---|
| campi validi | 200, cambiano solo i campi inviati; audit `update` con `{campi, parziale: true}` |
| `{}`, `[]`, campo sconosciuto, valore non valido, `null` | 400, riga invariata |
| id inesistente o non numerico | 404 |
| codice duplicato, riferimento inesistente | 409 |
| user / anonimo / senza token CSRF | 403 / 401 / 403 |

## 2. Passi e comandi
| Comando | Perche' |
|---|---|
| `git checkout -b feat/patch` (da `main` `d956cda`) | branch del passo |
| modifica di `src/validazione.js` | `validaParziale`: stesse regole di `valida`, senza obbligatori ne' valori predefiniti |
| modifica di `src/archivio.js` | `aggiornaParziale`: `UPDATE` delle sole colonne inviate, nomi presi dalla lista fissa della risorsa, audit nella stessa transazione |
| modifica di `src/api.js` | rotte `PATCH /api/{tipologie,associati,opere}/:id` |
| modifica di `openapi.json` (0.3.0) | 3 operazioni `PATCH`, schemi `TipologiaPatch`, `AssociatoPatch`, `OperaPatch` (`minProperties: 1`) |
| modifica di `dast/inventario-rotte.json` (1.1.0) | 3 rotte nuove, 37 in tutto: matrice dei ruoli e CSRF le coprono senza test aggiuntivi |
| scrittura di `tests/integration/patch.test.mjs` | 3 test sul comportamento di `PATCH` |
| `node --test "tests/**/*.test.mjs"` | 49/49 (3 nuovi), Node 22 e PostgreSQL 16 nell'ambiente di Claude |
| prova di efficacia 1: `PATCH` con il ruolo di lettura | la matrice fallisce: `PATCH /api/opere/{id} come user: 400, atteso 403` (anche tipologie e associati) |
| prova di efficacia 2: `PATCH` senza validazione | fallisce il test dei casi 400 |
| anteprima Semgrep (regole JavaScript del repository semgrep-rules) su `src/` modificati | nessun riscontro |
| `git push -u origin feat/patch`; apertura della PR via API REST | la CI verifica su Node 24 e PostgreSQL 17 |

## 3. File
| File | sha256 |
|---|---|
| `tests/integration/patch.test.mjs` (nuovo) | `9494f7bed779ae320c46a93ce6389abae27af90a58c4b2ad82b2898cb70d1579` |
| `dast/inventario-rotte.json` (1.1.0) | `9439b7b6203fa719f7ae6b48e358f79c65f4541e24a250093f6d795e55fb8f2c` |
| `openapi.json` (0.3.0) | `924cd56d4f15dd4faae6161d16acad3929f3817acf96c112aebc94716a006732` |
| `src/validazione.js`, `src/archivio.js`, `src/api.js` | modificati |

## 4. Test
- `PATCH cambia solo i campi inviati, verificato nel database` (opera, associato, tipologia; `updated_at` aggiornato)
- `PATCH: corpo vuoto, campi sconosciuti, valori non validi e null danno 400 senza modifiche` (8 casi)
- `PATCH: risorse inesistenti, conflitti, ruoli e audit`
- Gia' esistenti, ora estesi alle 3 rotte nuove dall'inventario: coerenza inventario/app/OpenAPI,
  matrice dei ruoli, 403 senza CSRF.

Gate e CI: sezione 5.

## 5. Commit, PR e CI
| Elemento | Valore |
|---|---|
| Branch | `feat/patch` da `main` `d956cda` |
| PR | #16 |
| Commit | `e16e03b` (codice e test), commit di questo rapporto |
| CI su `e16e03b` | `ci-security` run 50473076900: gate **PASS 94** (CRITICAL 0, HIGH 0, MEDIUM 1, LOW 1, gli stessi di `main`); `functional-tests` run 50473076896: **49/49** su Node 24 e PostgreSQL 17 |

## 6. Problemi
Nessuno.

## 7. Scelte non richieste, da confermare
- I test di `PATCH` sono in un file nuovo (`patch.test.mjs`) invece che in `api.test.mjs`, come
  annunciato nel piano: stesso contenuto, file piu' leggibile.
- Il piano prevedeva `SELECT ... FOR UPDATE` e la validazione dell'oggetto unito. Le regole di
  validazione sono tutte per singolo campo, quindi basta validare i campi inviati e aggiornare
  solo quelli con un `UPDATE`: stesso risultato, una query in meno, nessuna finestra tra lettura
  e scrittura.
- `null` non e' ammesso su nessun campo, anche facoltativo: per svuotare la descrizione si invia
  `""` (la colonna non accetta `NULL`).

## 8. Cosa resta
- Utente: merge della PR dopo la CI verde, `git pull` nel Codespace, `npm test` (attesi 49/49).
- Claude: CP1-ENFORCE.
