# ADR-023: ruoli separati e identita' dedicata per il server DAST

**Stato:** proposto il 29/12/2026, da approvare. Completa l'ADR-022.

## Contesto
Il ciclo completo dell'ADR-022 e' stato eseguito su macchine reali (1.0.0 PASS, 1.1.0-demo FAIL,
1.1.1-demo PASS). Il gate ferma il codice difettoso, ma lo sviluppatore puo' ancora aggirarlo:

| # | Debolezza | Verifica |
|---|---|---|
| 1 | `CODEOWNERS` chiede la revisione dell'approvatore su `.github/`, `.security/` e `scripts/`, ma il ruleset `protezione-main` non la impone (0 approvazioni, revisione dei code owner spenta) | API GitHub, 29/12/2026 |
| 2 | Lo sviluppatore e' proprietario del repository: puo' cambiare ruleset e ambienti | tipo di account |
| 3 | L'esito del DAST e' accettato se scritto da `pentester2378` (`autori_esito`): un token dello sviluppatore puo' scrivere un PASS falso | lettura del codice |
| 4 | Niente impone che in PROD vada proprio il pacchetto approvato | installazione manuale |

In azienda i ruoli di sviluppatore, approvatore e amministratore sono gia' divisi (dichiarato
dall'utente). I punti 1, 3 e 4 vanno comunque controllati anche li'.

## Decisione proposta
**Passo A. Revisione obbligatoria dei controlli.** L'utente attiva "Require review from Code
Owners" in `protezione-main`. `CODEOWNERS` si estende a `dast/` e `infra/`, oggi scoperti.

**Passo B. Organizzazione GitHub.** Il repository passa a un'organizzazione.

| Account | Ruolo |
|---|---|
| `pentester2378` | sviluppatore, permesso Write, non amministratore |
| `pentester2378-approver` | approvatore e proprietario dell'organizzazione |

**Passo C. GitHub App per `dast-zap-01`.** La crea l'organizzazione, non lo sviluppatore.
- Permessi: Deployments in lettura e scrittura, Contents e Metadata in lettura. Solo questo repository.
- La chiave privata sta solo su `dast-zap-01`, leggibile solo da root.
- Il controllore firma un JWT (RS256, con `node:crypto`: nessuna dipendenza nuova) e ottiene un
  token che scade dopo un'ora. Ne chiede uno nuovo prima di scrivere l'esito, perche' la
  scansione puo' durare fino a 45 minuti.
- `autori_esito` contiene solo l'identita' della App. Il token personale viene revocato.

**Passo D. Installazione verificata.** Uno script scarica il pacchetto, controlla sha256 e commit
e lo installa. Per un ambiente PROD rifiuta le versioni `-demo` e quelle senza approvazione.

Ordine: A, B, C, D. B precede C perche' una App creata dallo sviluppatore lascerebbe a lui le
chiavi, e per collegare `dast-zap-01` una volta sola.

## Conseguenze
- Gli indirizzi del repository cambiano; GitHub reindirizza quelli vecchi. Vanno aggiornati i
  cloni, `DAST_REPOSITORY` e i collegamenti nella guida. Il vecchio nome non va riusato.
- Il token personale di `dast-zap-01` vale per l'account e non per l'organizzazione: tra B e C il
  DAST si ferma.
- Dopo il trasferimento vanno ricontrollati ruleset, ambienti `produzione` e `sast-override`,
  permesso effettivo di `pentester2378` e accesso di Claude al repository.
- Ogni pull request sui controlli aspetta l'approvatore.

## Prove di accettazione
1. Una pull request dello sviluppatore che cambia la soglia non si puo' unire senza approvazione.
2. `pentester2378` non vede piu' le impostazioni del repository.
3. Un esito PASS scritto con un token di `pentester2378` non sblocca il rilascio.
4. Un nuovo `rilascio` riceve l'esito dalla App.
5. Lo script rifiuta un pacchetto alterato e, per PROD, una versione non approvata.

## Ritorno indietro
A: si toglie la spunta. B: il proprietario dell'organizzazione ritrasferisce il repository.
C: si ripristinano `autori_esito` e un token personale. D: comandi manuali dell'ADR-022.

## Limiti
- L'approvatore e' anche amministratore: puo' cambiare le regole. Serve un terzo ruolo.
- Nella PoC gli account sono della stessa persona: si dimostra il meccanismo, non la separazione.
- Chi e' root su `dast-zap-01` o sul server di destinazione puo' aggirare i controlli.

## Decisioni richieste all'utente
1. Approvazione dei passi A-D.
2. Nome dell'organizzazione.

## Fonti
- [Trasferimento di un repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository)
- [Token di installazione di una GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
