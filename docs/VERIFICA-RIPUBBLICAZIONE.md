# Ripubblicazione e pulizia · ticket #4

## Ambito

Confine di test già concordato nella spec madre #1: API Rust di pubblicazione → cartella HTML osservabile. Nessun editor, registratore, ritiro o sincronizzazione proprietaria. Le fixture e le verifiche dichiarate nei loro JSON non attestano prove hardware reali.

Il desktop ripubblica le due fixture nello stesso catalogo locale, `pubblicazioni/catalogo/` nei dati dell’app. I vecchi cataloghi `campione-*/catalogo/` non vengono migrati o cancellati. Il percorso viene mostrato dopo il successo di entrambe le pubblicazioni; le due guide non costituiscono una transazione unica. Se la seconda fallisce, la prima può essere già aggiornata validamente.

La richiesta di pulizia compare soltanto dopo il successo locale. **Conserva versioni precedenti**, chiusura della finestra o mancata conferma non cancellano nulla. La conferma riguarda le precedenti pubblicazioni riconosciute delle due guide campione, mai i progetti o la versione corrente. I comandi desktop non accettano percorsi o ID arbitrari e vengono serializzati nello stesso processo. La libreria richiede comunque accesso esclusivo alle cartelle, anche rispetto ad altri processi.

La conferma avverte che OneDrive può propagare le cancellazioni prima dei nuovi file sugli altri PC, riducendo il recupero: OneDrive non è un backup; successo locale e disponibilità remota sono distinti.

## API pubbliche

- `publish_to_catalog(progetto, catalogo)`: pubblica una nuova copia autosufficiente, preservando le precedenti.
- `recover_catalog(catalogo)`: recupera un aggiornamento interrotto mediante informazioni locali; il desktop la invoca prima di ripubblicare.
- `cleanup_previous(catalogo, id_guida, confirmed)`: senza consenso non cancella; con consenso elimina solo le precedenti pubblicazioni riconosciute della guida. Un errore, anche dopo eliminazioni parziali, deve lasciare valida la pubblicazione corrente e consentire un nuovo tentativo.

Il journal è locale e persistente: `%LOCALAPPDATA%/runbook-publisher/<hash-percorso>.json` su Windows; `$XDG_STATE_HOME/runbook-publisher/` oppure `~/.local/state/runbook-publisher/` sugli altri sistemi. Contiene stato precedente/nuovo e byte esatti degli artefatti, viene sincronizzato e installato prima delle modifiche al catalogo. La ripresa verifica i byte della copia prima di completare gli aggiornamenti; una copia incompleta non viene promossa. Il journal deve restare disponibile nello stesso profilo locale e il catalogo deve mantenere il percorso fino al recupero. Spostare il catalogo durante un’operazione interrotta o cancellare i dati locali perde queste informazioni; non è un backup.

Non modificare manualmente catalogo, versioni o informazioni di recupero. Nessuna promessa di atomicità multi-file, sincronizzazione distribuita o resistenza a sostituzioni ostili concorrenti del filesystem.

## Verifiche locali

Ambiente Windows, Rust/Cargo 1.99.1 MSVC, Bun 1.4.4. Nessuna modifica a policy, certificati, WebView2 o impostazioni TLS.

| Comando / prova | Esito |
| --- | --- |
| `bun run check` | PASS, 0 errori / 0 warning. |
| `bun run build` | PASS, typecheck e Vite, 112 moduli. |
| `cargo check --offline --locked -p runbook-publisher` | BLOCCATO prima della compilazione: `serde` assente nella cache. |
| `cargo check --locked -p runbook-publisher` | BLOCCATO: errori Schannel `CRYPT_E_NO_REVOCATION_CHECK (0x80092012)` verso crates.io; comando interrotto al timeout di 90 secondi. |
| `cargo check --offline --locked --workspace` | BLOCCATO prima della compilazione: `serde` assente nella cache. |
| `cargo test --offline --locked -p runbook-publisher --test catalog` | BLOCCATO prima della compilazione: stessa dipendenza mancante. |
| `cargo test --offline --locked --workspace` (suite completa, fine implementazione) | BLOCCATO prima della compilazione: stessa dipendenza mancante. Nessun test Rust dichiarato superato. |
| `git diff --check` | PASS. |
| `cargo fmt --all -- --check` | BLOCCATO: componente `rustfmt` non installato. |
| Desktop, Edge offline e cartella OneDrive | NON ESEGUITI per #4; le evidenze storiche #2/#3 non dimostrano questa modifica. |

## Copertura predisposta

I test al confine pubblico coprono consenso/rifiuto, sorgenti invariati, nuova pubblicazione dopo pulizia, rifiuto della pulizia con corrente incompleta, traversal e collegamenti filesystem (symlink Unix e junction Windows), errori reali con file bloccati (Windows), interruzioni in sottoprocessi e recupero degli artefatti. I punti di interruzione sono abilitati soltanto nelle build debug; non costituiscono una prova di perdita di alimentazione o sincronizzazione OneDrive.

Una pulizia interrotta può lasciare una precedente versione incompleta: il manifesto viene eliminato per ultimo. Il publisher riconosce questi resti senza considerarli versioni operative; la nuova pubblicazione rimane possibile e una successiva pulizia richiede una nuova conferma. Non si deduce consenso dalla sola presenza di file mancanti.

## Review finale

Ambito: diff staged (vuoto), unstaged e nuovo resoconto; `README.md`, `publisher/src/lib.rs`, `publisher/tests/catalog.rs`, `src-tauri/src/main.rs`, `src/App.svelte`, questo documento. Nessun commit, push o chiusura automatica della issue.

- **Standards:** review indipendente iniziale più passaggio diretto finale: corretti catalogo incompleto dopo errore iniziale, scrittura parziale dello script e temporanei operativi non tracciati. Corretto anche il test Windows della pulizia parziale: dopo una nuova pubblicazione deve sopravvivere la nuova corrente, non quella ormai precedente. Aggiunta regressione junction Windows. Nessun ulteriore difetto funzionale identificato staticamente; resta duplicazione dei controlli del manifesto, rischio manutentivo non bloccante.
- **Spec:** corretti recupero della copia troncata e possibilità di ripubblicare dopo pulizia interrotta senza dedurre consenso. Verificati staticamente confini di cancellazione, conferma successiva al successo e messaggio OneDrive. Nessun ulteriore scostamento identificato staticamente; esecuzione Rust allora non dimostrata, successivamente superata in CI come sotto. Prove interattive non eseguite.

I revisori indipendenti si sono fermati per limite d’uso prima del ricontrollo finale. I due passaggi finali sono quindi del coordinatore, non una seconda approvazione indipendente. RED/GREEN locale non dimostrato a causa del blocco dipendenze; i test aggiunti, allora non eseguibili, sono stati successivamente superati in CI come sotto.

## CI Windows — 2026-10-28

Su autorizzazione dell’utente, commit e push `56c55de` e avvio del workflow manuale **Windows sample**, Windows Server 2022, Bun 1.4.4 e Rust 1.99.1 MSVC. Nessun aggiramento del TLS locale o modifica alle policy.

Prima esecuzione [40657316551](https://github.com/TommasoBuoso/RunbookStudio/actions/runs/40657316551): compilazione Rust riuscita, **18/19 test catalogo passati**. Fallisce la preparazione del test junction: il percorso contiene separatori misti e `cmd /C mklink` interpreta `/r1-v1` come opzione. Build desktop e test della pubblicazione singola non raggiunti in questa esecuzione.

Corretto soltanto il passaggio dei percorsi al comando di test, normalizzando `/` in `\` prima di invocare `mklink`. Smoke locale con Bun e junction Windows reale: PASS su percorso con separatori misti; nessuna modifica ai dati dell’app. Review diretta della correzione: **Standards**, conversione confinata all’adattatore del test; **Spec**, nessuna asserzione rimossa o test saltato. Seconda esecuzione descritta sotto.

Seconda esecuzione [40657622128](https://github.com/TommasoBuoso/RunbookStudio/actions/runs/40657622128), commit `32a75b2ed582f750e0f372b05409c00e8b89664e`: **PASS**, job 4m29s. **26/26 test publisher Windows**: 19 catalogo e 7 pubblicazione singola, nessun test ignorato. Incluse interruzioni in sottoprocessi, copia troncata, recupero dopo errore iniziale e dopo pulizia parziale, file bloccati, rifiuto/consenso e junction reale. I test Unix/Linux non sono applicabili al runner Windows. Build debug desktop MSVC riuscita, typecheck Svelte 0 errori/0 warning, lockfile invariati e hash delle fixture distribuite verificati.

Artefatto portabile [runbook-studio-windows-x64-debug](https://github.com/TommasoBuoso/RunbookStudio/actions/runs/40657622128/artifacts/12801994340), ID `12801994340`, 4.529.660 byte, disponibile fino al 4 novembre 2026. Comprende eseguibile e cartella `fixtures/` adiacente. Log CI locale: `/tmp/runbook-4-ci-success.log`, non versionato. Nessuna modifica produttiva dopo la CI superata, solo aggiornamento del resoconto e del README.

Questi risultati validano il percorso automatico richiesto da #4; chiusura autorizzata dall’utente dopo il completamento. Le prove interattive del catalogo su PC reale, Edge offline e OneDrive restano da eseguire nel collaudo complessivo #8. La milestone #1 non è dichiarata completata. Il blocco TLS della compilazione locale rimane, ma non impedisce l’esecuzione autonoma della CI autorizzata.

## Collaudo manuale residuo

1. Eseguire test e build Rust in ambiente autorizzato con dipendenze disponibili. Non disabilitare controlli TLS per aggirare il blocco aziendale.
2. Avviare il desktop con le fixture distribuite; pubblicare due volte e controllare percorso invariato, versioni distinte e allegati propri.
3. Rifiutare la pulizia: entrambe le versioni rimangono leggibili, solo la corrente appare nel catalogo. Ripetere chiudendo senza rispondere.
4. Ripubblicare e confermare la pulizia dopo aver letto l’avviso OneDrive: le sole precedenti pubblicazioni delle guide campione scompaiono, sorgenti e correnti restano intatti.
5. Provare un file precedente bloccato: errore di pulizia esplicito, versione corrente navigabile, nuovo tentativo dopo sblocco.
6. Aprire il catalogo in Edge `file://`, offline e con app chiusa; verificare ricerca, collegamenti stabili, media, copia/fallback e checklist. Ripetere da OneDrive interamente disponibile offline dopo sincronizzazione completa.

Nessuna prova multi-PC o garanzia sull’ordine di sincronizzazione OneDrive.
