# Verifica catalogo campione · ticket #3

## Scope

Pubblicazione di due fixture, catalogo HTML con dati incorporati e ricerca locale titolo/tag, riferimenti espliciti tra passaggi e tra guide tramite destinazioni stabili. Seam confermato dalla spec madre #1: punto d’ingresso di pubblicazione → artefatti su filesystem, senza mock delle strutture interne. Nessun editor, registratore, ritiro o pulizia delle pubblicazioni.

Le attribuzioni e le verifiche nelle fixture sono esempi dichiarativi, non attestazioni di prove reali di un collega. La conferma storica delle prove di #2 non vale come collaudo del nuovo catalogo.

## Ambiente e verifiche

Windows 11, Bun 1.4.4, Rust stable/MSVC presente; cache Cargo senza `serde`. Nessun cambiamento a policy, certificati, WebView2 o impostazioni TLS.

| Comando / prova | Esito |
| --- | --- |
| `bun run check` (durante implementazione) | PASS, 0 errori / 0 warning. |
| `bun run build` | PASS, typecheck e Vite (112 moduli). È il frontend desktop, non una compilazione Rust o una prova del catalogo generato. |
| `cargo test --locked -p runbook-publisher --test catalog` | BLOCCATO prima della compilazione: crates.io `config.json`, Schannel `CRYPT_E_NO_REVOCATION_CHECK (0x80092012)`. |
| `cargo test --offline --locked -p runbook-publisher --test catalog` | BLOCCATO prima della compilazione: `serde` assente nella cache locale. |
| `cargo test --offline --locked --workspace` (suite completa, fine implementazione) | BLOCCATO prima della compilazione: `serde` assente nella cache locale. |
| `cargo fmt --all -- --check` | BLOCCATO: componente `rustfmt` non installato. Nessuna installazione effettuata. |
| `bun build publisher/src/catalog.js --target browser …` e `bun build publisher/tests/catalog-search.mjs --target bun …` | PASS: parsing/bundling degli script, non esecuzione dei test sugli artefatti generati. |
| Edge `file://`, rete assente, navigazione reale del nuovo catalogo | NON ESEGUITO. Nessuna equivalenza implicita con la conferma utente per #2. |

Il test iniziale è stato scritto prima dell’implementazione. RED/GREEN non dimostrabile: la risoluzione delle dipendenze blocca anche il test iniziale. I test aggiunti non si dichiarano superati senza esecuzione Rust.

## Copertura predisposta al seam pubblico

`publisher/tests/catalog.rs` esercita `publish_to_catalog` su directory temporanee e controlla:

- Dati HTML di titolo/tag, escaping e collegamenti stabili indipendenti dal titolo. Il test esegue anche lo script pubblicato tramite Bun: HTMLRewriter legge i dati dal catalogo reale, un piccolo adattatore degli eventi DOM verifica ricerca per titolo/tag, maiuscole, nessun risultato e cancellazione della ricerca. Lo script del lettore viene eseguito per verificare l’azzeramento della checklist a `pageshow`. Bun è necessario anche per questo test Rust; non è una dipendenza del lettore distribuito.
- Collegamento al passaggio locale e all’inizio della destinazione, nuova pubblicazione di B raggiunta da A senza ripubblicare A, precedenti versioni conservate fuori dall’elenco operativo.
- Trasferimento dell’intero catalogo mediante rinomina della cartella e risorse relative.
- Riferimenti interni inesistenti, destinazioni mancanti/non regolari, ID/URL non consentiti: errore e confronto byte per byte del catalogo precedente e dei sorgenti.
- Su Windows, blocco reale della sostituzione dei tre file di controllo tramite handle senza condivisione dell’eliminazione: errore senza modifiche e nuovo tentativo dopo lo sblocco.
- Rifiuto di cartelle estranee e sovrapposizione con i sorgenti; ripubblicazione della stessa revisione senza sovrascrivere le precedenti; rifiuto dello stato che supererebbe i limiti di lettura del catalogo.
- Entrambe le fixture distribuite, media presenti e sorgenti invariati.

Restano applicabili i test della pubblicazione singola in `publisher/tests/publication.rs`.

## Review della modifica

Review indipendente sui due assi Standards e Spec, includendo diff staged/unstaged e file nuovi. Corretti: iterazione su doppio riferimento dopo estrazione del codice comune (errore di compilazione), controllo della regolarità degli artefatti pubblicati, copertura della ricerca eseguita sullo script e rollback limitato alle sostituzioni effettivamente completate. Corretta anche la proprietà delle cartelle: la copia può ripulire solo una nuova directory riservata con successo, mai una versione già presente; suffisso progressivo sulle versioni conservate invece di nomi casuali. Aggiunte regressioni; la verifica statica non sostituisce la compilazione/esecuzione ancora bloccata.

## Collaudo manuale ancora necessario

1. Compilare/testare Rust in un ambiente autorizzato con dipendenze disponibili, quindi creare il catalogo dal pulsante desktop o dall’esempio `publish_sample`.
2. In Edge aprire `catalogo/index.html` come file locale, con app chiusa e rete assente. Cercare per titolo, maiuscole/minuscole, tag e testo inesistente; cancellare la ricerca e verificare entrambe le guide operative, nessuna vecchia versione.
3. Seguire indice, riferimento esplicito al passaggio e percorso alternativo nella seconda guida. Seguire il riferimento alla guida offline e verificarne l’inizio. Verificare tastiera e lettura completa senza istruzioni nascoste.
4. Usare la checklist, ricaricare e navigare avanti/indietro: nessuno stato persistente. Verificare immagine, video e copia/fallback del campione precedente.
5. Pubblicare una nuova revisione della destinazione tramite API, con verifica dichiarata corrispondente. Da una nuova navigazione nella guida chiamante raggiungere la nuova destinazione senza ripubblicare la chiamante.
6. Spostare tutto il catalogo e ripetere; aprire anche una singola versione con le sue risorse isolata, senza attendersi riferimenti interguida funzionanti.
7. Ripetere dalla cartella OneDrive completamente disponibile offline dopo sincronizzazione senza errori. Non dedurre disponibilità remota dal successo locale.

Nessuna promessa di atomicità multi-file o sincronizzazione distribuita, nessuna pulizia automatica, nessun recupero completo di un aggiornamento interrotto. Richiesto accesso esclusivo al catalogo. Media ancora limitati ai due allegati campione esatti. Non modificare manualmente lo stato del catalogo o le pubblicazioni riconosciute.
