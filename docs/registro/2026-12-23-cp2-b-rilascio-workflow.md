# Registro: CP2-b, workflow release e rilascio (23 dicembre 2026)

## 1. Obiettivo
Creare il pacchetto installabile e il rilascio che aspetta il DAST (ADR-022).

## 2. Passi e comandi
| Comando | Perche' |
|---|---|
| `git checkout -b feat/rilascio-workflow` | branch dedicato, come richiesto per `.github/` |
| scrittura di `release.yml` e `rilascio.yml` | azioni con gli stessi SHA gia' usati nel repository |
| `actionlint` sui due file | nessun riscontro |
| costruzione del pacchetto in locale, Node 24, dal commit `fc053ac` | due build con lo stesso sha256; nessun `.env`; app avviata dal pacchetto con database finto: `/version` e `/health` corretti |

## 3. File
| File | sha256 |
|---|---|
| `.github/workflows/release.yml` | `edf0966250742411288a09d9643d6ddff2378496aff3ab7623c77ce373fb4a54` |
| `.github/workflows/rilascio.yml` | `62a46163f94009f913c09a1b689a041dccb83b67e760df1a99f2d08730efe7a9` |

## 4. Test e gate
70/70 in CI. Gate SAST **PASS 94**: CRITICAL 0, HIGH 0, MEDIUM 1, LOW 1, non nei file nuovi.
I due workflow non sono ancora stati eseguiti: `workflow_dispatch` richiede il file su `main`.

## 5. Commit, PR e CI
Commit `0ed1078` e commit di questo rapporto; branch `feat/rilascio-workflow`; PR #25;
`ci-security` run 51308148057, `functional-tests` run 51308148227.

## 6. Problemi
La prima prova del pacchetto e' fallita in locale con Node 22: il progetto richiede Node 24.
Ripetuta con Node 24, riuscita.

## 7. Scelte non richieste, da confermare
- I workflow si avviano da `main` e la versione si scrive in un campo; la demo mostrava la scelta
  del tag. Cosi' vale sempre il workflow approvato su `main`, mai quello di un tag.
- `rilascio` si ferma se `produzione` non ha l'approvatore, ammette l'autoapprovazione o il
  bypass degli amministratori. Se l'ambiente manca, GitHub lo creerebbe senza protezioni.

## 8. Cosa resta
- Utente: revisione, merge dopo la #24, ambiente `produzione`.
- Prima prova reale: `release` con `1.0.0` da `main`. Rischio noto: la creazione del tag su un
  commit con workflow diversi da `main` (le versioni `-demo`) puo' essere rifiutata a
  `GITHUB_TOKEN`; in quel caso il tag lo crea l'utente.
