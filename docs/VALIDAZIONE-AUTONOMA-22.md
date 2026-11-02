# Validazione autonoma #22 — 29 ottobre 2026

Rapporto storico #22–#23: conserva in ordine le evidenze e i checkpoint dell’epoca, compresi stati intermedi poi superati. La consegna riassunta sotto non attesta una nuova esecuzione sulla revisione corrente. Sviluppo e distribuzione attuali: [README](../README.md); comportamento corrente: [architettura](ARCHITETTURA.md).

**Consegna:** implementazione pubblicata su `main` nel commit `7e24d900f7caeee48c76d500b6ff3f58a6fd19e6`; collaudo reale #23 completato e chiusura delle issue autorizzata. **CI Windows remota PASS:** [run 41046028658](https://github.com/TommasoBuoso/RunbookStudio/actions/runs/41046028658), sullo stesso commit: 114 test Rust distinti superati (4 intenzionalmente ignorati), 50 Edge, 8 Bun, Svelte 0 errori/0 warning, build desktop, test native-focus, hash fixture e lockfile invariati. Artefatti `runbook-studio-windows-x64-debug` ed `edge-ui-validation` caricati (conservazione 7 giorni). Le prove hardware/Cloud interattive non sono attribuite alla CI: i riscontri reali dell'utente sono documentati sotto. Warning residuo CI: deprecazione Node delle Actions upstream. I due documenti preesistenti `PERIMETRO.md` e `PROGETTAZIONE-TECNICA.md` restano modificati localmente, esclusi dalla consegna e non alterati. I percorsi temporanei personali sotto sono redatti come `<TEMP>`. Le sezioni seguenti conservano la cronologia delle verifiche.

Stato all'inizio della validazione: lavoro non committato su `main`; nessuna creazione di branch, push, PR o modifica delle issue. Conservate le modifiche preesistenti, incluse `PERIMETRO.md` e `PROGETTAZIONE-TECNICA.md`. **Non dichiara completata #9 né certifica hardware/RDP/OneDrive.**

## Ambiente e confini

- Windows 11 Enterprise 10.0.22631, Rust MSVC 1.99.1, Bun 1.4.4.
- Edge e WebView2 156.0.4314.50; monitor provato 1920×1080, scala 150%.
- Rust: API pubbliche autore, filesystem temporaneo reale, media realmente codificati/decodificati e artefatti effettivi. Nessun filesystem simulato.
- UI ordinaria: Svelte reale in Edge headless, **solo IPC desktop simulato**. Gli esempi Cargo producono inoltre pubblicazioni reali, lette offline in Edge.
- Prova separata nell'app Tauri reale, tramite WebView2 CDP loopback, identificatore e profilo isolati; **nessun IPC di test o accesso filesystem generico aggiunto al prodotto**. Scelta archivio mediante vero dialogo Windows.
- Catture esclusivamente dentro finestre opache create dai test, con margini interni; microfono disabilitato. Non eseguito il test generico che cattura desktop/microfono ambientali.

## Correzioni confermate

1. **#20, ricevuta dopo EncoderStop:** conferma nativa e ricevuta durevole distinte. Se la ricevuta fallisce, Stop può riprovare ricevuta/associazione senza ricatturare; stato, protezione chiusura e altri chiamanti condividono la stessa condizione. Nessuna promozione di file solo perché decodificabili. Un secondo Stop dopo l'associazione non trasforma il successo in stato fallito.
2. **#20, registrazioni oltre 64 MiB:** selezione esplicita dell'intervallo prima dell'associazione, nel registratore o nel recupero; taglio nativo limitato e associazione alla destinazione immutabile. Il filmato integrale resta privato, fuori dal progetto, nel percorso mostrato. Test con MP4 realmente decodificabile oltre 65 MiB, taglio effettivo e SHA-256 streaming dell'intero originale invariato; nessun limite arbitrario di durata, troncamento o cancellazione del raw.
3. **#13, tabelle annidate:** rifiuto prima della mutazione tramite filtro condiviso delle transazioni e controllo del paste HTML. Coperti elenco con caret finale, HTML già annidato e tabella dentro cella, oltre alle celle unite. Clipboard e lavoro precedente conservati; Rust continua a rifiutare gli alberi non ammessi.
4. **Percorso senza microfono:** `windows-capture 2.0.1` si bloccava in `VideoEncoder::finish()` anche con soli frame sintetici e audio disabilitato, senza cattura. Video-only sostituito con Sink Writer H.264 Media Foundation, senza audio fittizio. Percorso SDK con microfono separato e invariato. Restano crop fisico, orientamento, clock, pause, errori e preservazione dei file.
5. **Intervallo video durante autosave:** un nuovo oggetto blocco equivalente resettava i campi del taglio mentre veniva salvata la descrizione. L'effetto ora dipende da identità del media e intervallo, non dall'identità dell'oggetto. Regressione osservabile rossa prima del fix, poi verde; prova mirata ripetuta tre volte.
6. **Cloud Files:** non più rifiuto indiscriminato di ogni reparse point. Solo famiglia Microsoft CLOUD..CLOUD_F, tag ricavato da `FileAttributeTagInfo`, stato controllato con `CfGetPlaceholderStateFromAttributeTag`; file parziali/non pronti, symlink, junction, name-surrogate e tag sconosciuti restano rifiutati. Directory antenate parzialmente popolate non vietano figli residenti. Nessuna idratazione automatica o promessa di lock distribuito.
7. **Harness/CI:** eliminate tutte e tre le configurazioni Cargo legate al registry locale dai test. Frontend ed esempi precompilati prima del timeout dei test, Vite **preview di produzione**, niente HMR/retry di suite o aumento del timeout per nascondere cold start. Workflow aggiunge Edge UI, report/tracce/screenshot su errore e prerequisito Media Foundation. Controllo risorse portabile anche a Windows PowerShell 5 tramite `Resolve-Path`.

Preservati gli invarianti #18/#19: maschere opache per ultime, PNG pubblico RGB ricodificato, binding privato oggetti/livello e originale/intervallo/video selezionato (coerenza cache, non autenticazione), snapshot/remapping completi, cache contenuto limitata e rivalidazione dei byte esterni, letture fuori dal mutex della sessione, riparazione dal video originale, AAC e taglio non-zero con `SetAlwaysReencode(true)`, pubblicazione esclusiva e preservazione della precedente, ritiro/riferimenti/pulizia confermata. Il limite del trim resta controllato ai callback di avanzamento: possibile overshoot temporaneo, come documentato nel codice; wrapper standalone non limitato conservato.

## AccessDenied: diagnosi, non retry cieco

L'errore della review non è stato attribuito ad antivirus o sincronizzazione senza evidenza.

- Il test originale `confirmation_blocks_all_authors_invalid_dates_content_and_missing_attestation` è inizialmente passato **100/100**: non era prova dell'assenza del problema.
- Una successiva suite completa è realmente fallita in `paths.rs:165`, stesso `failed to persist temporary file: Accesso negato (os error 5)`. Il test pubblico esatto è fallito nuovamente alla ripetizione 12, riga 175.
- Riduzione a `Archive::create` + cambi titolo + `save`, senza media/readiness/verifica/scelte: errore al salvataggio 73 nella terza ripetizione. Archivio conservato: sorgente `Save 72`/revisione 74, recupero durevole `Save 73`/revisione 75, attributi ordinari `0x20`.
- Le tre ipotesi ordinate sono state mostrate al parent **prima** dei probe: handle esterno/delete-pending; handle trattenuto dal ciclo applicativo; semantica/attributi della primitiva Windows. Approvato il checkpoint, variata una cosa alla volta.
- Controllo senza applicazione, solo `NamedTempFile::persist`: stesso errore dopo 163 sostituzioni. Chiudere prima il nostro handle non risolve: errore dopo 37.
- Separati gli stadi: `SetFileAttributesW` riesce; fallisce `MoveFileExW(MOVEFILE_REPLACE_EXISTING)`, con sorgente/destinazione regolari (`0x80`/`0x20`). Anche `FileRenameInfoEx` senza POSIX fallisce dopo 98 sostituzioni.
- Controprova deterministica: reader con `FILE_SHARE_DELETE` aperto sul vecchio sorgente → primitiva precedente errore 5; `FileRenameInfoEx` con REPLACE+POSIX riesce, reader ancora sui vecchi byte e nuove aperture sui nuovi. Reader che **nega** delete → errore 32, vecchi byte intatti. Il processo che tratteneva il reader nei fallimenti spontanei non è stato identificato.
- Controllo REPLACE+POSIX: **10.000 sostituzioni riuscite**, 31,47 s. Fix unico condiviso tra sorgenti e file di controllo/catalogo: `rename_file`. Nessun remove-before-rename, fallback copy, sleep o retry. Non impostati flag per ignorare readonly/ACL. `ReplaceFileW` non adottato: la documentazione ammette esiti d'errore con perdita del nome originale senza backup.
- Regressione pubblica col reader compatibile: rossa prima, verde dopo. Lock reale che nega delete: errore primario, sorgente byte-per-byte e lavoro locale durevole preservati, retry **esplicito** dopo rilascio riuscito. Restano le regressioni readonly/errori/interruzioni.
- Dopo il fix: **30×100 salvataggi** del ciclo ridotto con riapertura di ogni revisione, e **30/30** del caso completo `paths` già fallito. Nessun errore osservato in questi stress; non è una garanzia contro futuri errori OS legittimi.

## Comandi e risultati

Cargo locale eseguito esclusivamente offline/locked. Nel seguito `CACHE` indica gli argomenti effettivamente usati:

```sh
CACHE=(--config 'source.crates-io.replace-with="cached"' \
       --config 'source.cached.registry="sparse+http://127.0.0.1:18743/"')
cargo test --offline --locked --workspace "${CACHE[@]}"
bun test src/annotations.test.ts src/area-selection.test.ts
bun run build
bun run test:ui --timeout 60000
bun run tauri build --debug --no-bundle -- --offline --locked --workspace "${CACHE[@]}"
```

Il registry è soltanto una cache locale preesistente usata **senza rete**: nessun proxy avviato, TLS disabilitato o modifica alla cache SDK. Per i figli Cargo ordinari della suite UI è stata creata una configurazione locale temporanea con marker, non una configurazione portabile del repository; rimossa al termine dei controlli, insieme alla sola directory `.cargo` creata dal task. Su altre macchine usare i comandi normali README/CI, non questo URL.

| Controllo | Esito |
| --- | --- |
| Rust workspace finale | 112 test distinti superati, 0 falliti, 4 ignorati di default; non ricontate le due esecuzioni figlie del catalogo |
| Bun annotazioni/selezione area | 8 superati, 20 assert |
| Edge UI completo, preview produzione, timeout 60 s | 50 superati; nessun retry di suite |
| `bun run build` / `svelte-check` | build riuscita, 0 errori/0 warning Svelte; Vite segnala chunk oltre 500 KiB |
| Build Tauri debug, isolata e identificatore ordinario | riuscite, no bundle; eseguibile e hash di tutte le fixture adiacenti verificati |
| Receipt retry nativo controllato (`--ignored` esplicito) | superato; include pausa, errore ricevuta reale, retry senza ricattura, Stop ripetuto, stato/chiusura/file coerenti |
| Screenshot nativo controllato (`--ignored` esplicito) | superato: crop fisico 31×23, righe nere/bianche esatte anche nel PNG pubblico RGB; solo risorsa canonica, niente originale/metadati |
| Sync root Cloud Files temporanea (`--ignored` esplicito) | registrazione, conversione ALWAYS_FULL, salvataggio/riapertura e unregister riusciti; HRESULT 0. Il file materializzato riportava attributi `0x20`, tag 0: **non** prova di un vero file residente con tag cloud. Policy dei tag verificata separatamente contro l'API Windows |
| YAML workflow / JSON / PowerShell / transpile harness | YAML/JSON letti, tutti i blocchi `run` e script PowerShell analizzati, harness Bun trasformato; DLL Media Foundation/Cloud Files presenti. Nessuna esecuzione GitHub Actions dichiarata |
| Guida HTML all'autore aggiornata | Edge offline: sette destinazioni/checklist, SVG locale e riproduzione MP4, nessun errore pagina |
| Diff/whitespace e rustfmt del nuovo encoder | controllati; niente formattazione globale dei file preesistenti |

Comandi dei tre test nativi/specifici (sempre con `--offline --locked` e `CACHE`):

```sh
cargo test --offline --locked -p runbook-studio "${CACHE[@]}" native_stop_receipt_failure -- --ignored --nocapture
cargo test --offline --locked -p runbook-recorder "${CACHE[@]}" --test recording screenshot_captures_controlled -- --ignored --nocapture
cargo test --offline --locked -p runbook-publisher "${CACHE[@]}" --test cloud_paths -- --ignored --nocapture
```

Il quarto ignorato (`recording_produces_decodable_video_and_trim`, desktop/microfono ambientali) **non è stato eseguito**. Clippy non installato; non installato appositamente. Un tentativo di typecheck isolato dei test Node si è fermato per assenza di `@types/node`; non è dichiarato riuscito. I test vengono realmente trasformati/eseguiti da Playwright/Bun; il typecheck del prodotto è `svelte-check`.

## Flusso unito nell'app nativa reale

`tests/native/controlled.ts`, non incluso nella suite headless ordinaria. Prerequisiti: desktop Windows sbloccato, Edge/WebView2, PowerShell/WinForms/UI Automation; build debug con **solo** identificatore isolato `it.runbookstudio.validation22`, mai il profilo dell'utente. Il driver verifica l'identificatore nell'eseguibile, usa un nuovo profilo, porta loopback disponibile e archivio temporaneo; rifiuta dati locali preesistenti per l'identificatore isolato. Chiude solo i propri processi e rimuove i propri dati/profilo al termine.

Build e avvio effettivi: configurazione JSON temporanea `{"identifier":"it.runbookstudio.validation22"}`, `bun run tauri build --debug --no-bundle --config <json> -- --offline --locked --workspace CACHE`, copia dell'eseguibile in una directory temporanea `runbook22-isolated`, quindi:

```sh
RUNBOOK_CONTROLLED_EXE='<directory runbook22-isolated>/runbook-studio.exe' bun tests/native/controlled.ts
```

Una sola guida reale con **tutti i sei tipi di blocco**, due passaggi: creazione, modifica avviso, annulla/ripristina, navigazione, autosave, riapertura, conferma/verifica/pubblicazione, modifica e **ripubblicazione**. La precedente pubblicazione resta byte-per-byte identica durante la bozza e dopo la seconda pubblicazione.

- Import immagine PNG generata dal driver, rettangolo modificabile con vero livello PNG privato, maschera opaca; rimozione del file esterno, riapertura e verifica. Originale rosso e livello conservati nel progetto, assenti da entrambe le pubblicazioni; artefatto RGB senza metadati con tutti i pixel neri opachi attesi.
- Vera cattura WGC/video-only dentro la finestra verde opaca del test: ROI fisica 256×128 a (200,350), barra reale, pausa/ripresa, rettangolo dell'overlay incorporato, vera finalizzazione e **associazione automatica**. Player, taglio 2–3,5 s, riapertura e pubblicazione.
- `project_video_info` continua deliberatamente a descrivere l'**originale** (>3,9 s). Originale confrontato byte-per-byte con il raw trattenuto. Durata selezionata ~1,5 s misurata separatamente dal player effettivo nell'app e dal video offline; dimensioni decodificate 256×128.
- Edge separato senza rete: catalogo corrente, testo, comando letterale, avviso, scelta manuale, immagine e video. Pixel video decodificati controllano verde della finestra, rosso del rettangolo e posizione fisica del suo angolo (20,20), non sola presenza/durata. Nessun server necessario al lettore.

Ultima esecuzione dopo la build finale: **exit 0**, log `native-release-check.log`; 29.416 pixel verdi e 2.235 rossi, oltre al controllo dell'angolo fisico. SHA-256 dei file effettivamente eseguiti:

| File | SHA-256 |
| --- | --- |
| `tests/native/controlled.ts` | `6cb69ce32cbcc2eb1225c5cd7f0479f3719bb8157b37d0c848fe6af980163773` |
| Eseguibile isolato | `2ab0c0e032cda79813fe6f887991c80366d01dbaf51099555d61c190d933d484` |
| `tests/media.ts` | `0c353a6b26a0781ecde2b846e4c2cad615f21c11dc67ad21b13cd7b3c95ab088` |
| `controlled-window.ps1` | `612d2db7ffc3057d57e2630d4190c73702f0ca399b1722507b460193053fe302` |
| `pick-folder.ps1` | `38e2e702c6a47ef1e30e2fb3bdb588cd31d853b9030a493f562ffb7d5370531c` |

La build con identificatore ordinario è stata eseguita successivamente, senza usare il profilo utente per la prova. Le prove preliminari `native-ui9` precedono gli ultimi assert e non sono usate come prova del driver corrente. La review ha correttamente rilevato un'aspettativa errata sulla durata originale: corretto il test, non l'API. Corretto anche un evento Escape del driver inviato prima del mount del selettore: ora attende/clicca il vero pulsante Annulla; nessun aumento dei timeout.

La fixture AAC da 2 s è temporalmente codificata: 0–0,5 rosso/440 Hz, 0,5–1,5 verde/880 Hz, coda blu/1320 Hz. Test Edge sulla pubblicazione reale del taglio 500–1500 ms: pixel medi verdi e audio decodificato ~880 Hz tramite zero-crossings. I byte esportati sono decodificati in pagina isolata per poter leggere Canvas, senza indebolire il CSP del lettore; atteso un frame realmente presentato con `requestVideoFrameCallback`.

## Fallimenti preliminari conservati, non spacciati per pass

Oltre agli errori I/O sopra: timeout Cargo freddo dentro il test UI (spostata la compilazione prima dei test); Canvas `file://` tainted e Blob vietato dal CSP (pagina di decodifica isolata, CSP invariato); frame Canvas trasparente prima della presentazione (attesa del frame); reset del range durante autosave (regressione/fix prodotto); hang encoder senza audio (riprodotto senza cattura, poi fix MF); secondo Stop che avvelenava lo stato riuscito (regressione nativa rossa, poi fix); aspettative/delivery premature nel driver nativo. Le riesecuzioni finali non cancellano questi risultati. Nessuna modifica antivirus, policy, TLS o SDK esterno.

Log grezzi locali: `%TEMP%/runbook22/` (diagnosi/stress, `rust-release-check.log`, `native-release-check.log`, `ui-release-check.log`, build e controlli statici). Sono temporanei; questo rapporto conserva risultati e limiti. Tracce/screenshot/report UI in `test-results/` e `playwright-report/` ignorati da Git; CI li carica su errore. Nessun run CI eseguito o push effettuato in questa sessione.

## Revisione e pulizia

Fix verificati rispetto ai rilievi Standards/Spec già confermati e alla review mirata successiva; self-review del delta su chiamanti, errori, fixture, esportazioni, UI/config e documentazione. La self-review ha trovato il problema del secondo Stop e lo ha corretto solo dopo una regressione nativa rossa. Lo scrittore non ha delegato. Successivamente il parent ha eseguito due review indipendenti con `gpt-6.1-sol` sul delta finale: **Standards/correttezza: nessun P1/P2 residuo; Spec/evidenze: nessun rilievo residuo**. La prima ha rieseguito con successo `windows_save`, `projects`, `recovery`, `catalog` e `publication`; la seconda ha controllato log finali e fingerprint del driver, dell'eseguibile e degli helper. Sono review mirate successive alla precedente review completa, non una nuova review integrale da zero. Anche il parent ha rieseguito i tre test `windows_save`, gli otto Bun e la build web con esito positivo.

Rimossi logging `[DEBUG-r22]`, probe temporanei dal repository e configurazione Cargo locale creata dal task. Nessun processo di cattura/driver posseduto dal task lasciato attivo; dati/profili dell'app isolata rimossi. Conservati nei temporanei i log e gli archivi sintetici falliti usati come evidenza, non dati dell'utente. Nessuna modifica ai due documenti utente protetti.

## Conferme dell'utente — #23

Sul PC aziendale, con RDP sul secondo monitor e archivio locale di prova, l'utente ha confermato «funziona tutto» dopo la prova di registrazione di un'area interna alla finestra non riservata `PROVA RDP`, senza microfono: area corretta, freccia incorporata, barra esclusa, pausa/ripresa e ritorno automatico al progetto con filmato riproducibile. Esito riferito dall'utente, non osservazione automatica dell'agente. L'utente ha poi precisato che RDP era a schermo intero. DPI effettivi non ancora registrati. Microfono/A-V, modalità RDP in finestra e sincronizzazione OneDrive reale restano non verificati.

### Errore reale durante il collaudo #23

La prova successiva combinava RDP in finestra e microfono attivo. Al termine l'utente ha ricevuto «Video non supportato: MP4 H.264 con audio AAC opzionale, durata e dimensioni valide»; associazione al progetto non riuscita, registrazione integrale conservata nella sessione locale `sessione-c7Qfat`. **Prova fallita: microfono/A-V e modalità RDP in finestra non attestati.** Sospeso il collaudo umano in attesa di diagnosi/correzione autonoma e minimo retest. La conferma precedente RDP a schermo intero senza microfono resta valida. Diagnosi iniziale limitata a metadati tecnici locali e riproduzione dell'importazione; niente ascolto, trascrizione o invio del contenuto registrato.

### Retest umano dopo il fix H.264

Sull'app aggiornata l'utente ha risposto «funziona» alla nuova prova RDP in finestra con microfono: associazione e riproduzione riuscite, «prima»/«dopo» udibili e parola pronunciata in pausa assente. Questo supera l'esito negativo precedente per le nuove registrazioni; non implica recupero del vecchio raw HEVC. Conferma riferita dall'utente, senza ascolto o invio della sua voce all'agente. Restano da attestare cattura/clipboard operative, sincronizzazione e fluidità prolungate e OneDrive reale su due PC.

### Cattura e clipboard operative

L'utente ha confermato «funziona» dopo cattura dell'area `PROVA RDP` dal secondo monitor e, separatamente, ritaglio con Win+Shift+S e Ctrl+V nel campo Incolla immagine. Entrambe le immagini riferite corrette, senza zone nere o spostamenti. Restano sincronizzazione/fluidità prolungate e OneDrive reale su due PC; nessuna nuova acquisizione o lettura del contenuto da parte dell'agente.

### Sincronizzazione e fluidità nella prova prolungata

L'utente ha confermato «funziona» dopo la prova richiesta di circa 30 secondi con microfono, digitando/pronunciando cifre in RDP all'inizio e alla fine: allineamento voce/azioni e fluidità riferiti accettabili. È un riscontro sul suo ambiente e sulla prova descritta, non una certificazione universale né una misurazione strumentale del carico. Resta il collaudo dell'archivio OneDrive aziendale su due PC.

### OneDrive: prima lettura sul secondo PC

L'utente conferma la cartella di prova visibile nel client OneDrive del secondo PC/RDP e, successivamente, l'apertura di `pubblicato/catalogo/index.html` con `COLLAUDO ONEDRIVE V1`, immagine visibile e video riproducibile. Archivio sintetico separato `collaudo-sintetico-20261030-7e640c9a`; nessun trasferimento dell'archivio contenente voce reale. Conferma di propagazione/lettura V1, non ancora di lettura con rete bloccata sul secondo PC, aggiornamento V2, ritiro o pulizia.

### OneDrive: aggiornamento V2 avviato

Dopo consenso esplicito dell'utente a V2/ritiro/pulizia, eseguito `lifecycle.ps1 -Action v2`: salvataggio, riapertura, conferma/pubblicazione e controlli di disponibilità locali superati. Catalogo corrente `COLLAUDO ONEDRIVE V2`, versione `r3-v2`; `r2-v1` conservata. Propagazione V2 al secondo PC ancora da confermare. Ritiro e pulizia non ancora eseguiti, per osservare separatamente ogni fase.

### OneDrive: V2 confermata, ritiro locale eseguito

L'utente conferma `COLLAUDO ONEDRIVE V2` sul secondo PC. Eseguito quindi il ritiro autorizzato tramite API pubblica: `published=false`, `withdrawn=true`, `verified=true`; SHA-256 del sorgente invariato rispetto a V2. Versioni precedenti conservate, pulizia non ancora avviata. Ritiro sul secondo PC e consultazione offline ancora da confermare.

### OneDrive: ritiro confermato sul secondo PC

Dopo sincronizzazione e aggiornamento del catalogo, l'utente conferma la guida assente dalle pubblicazioni disponibili sul secondo PC. Vecchie versioni ancora conservate intenzionalmente: prima della pulizia restano prova offline su copia locale non sincronizzata del catalogo e osservazione della pulizia sul secondo PC. Nessuna revoca delle copie offline implicata.

### Review indipendente del fix cleanup

Review `cbb5f8a1-66a7-456`: PASS, nessun P1/P2 nel delta. Verificati chiamanti API/Archive/IPC, ownership, readonly file, handle/tipo/tag directory e conservazione della corrente; rieseguite offline/locked suite `projects`, `catalog`, `windows_save`, verdi (58 pass riportati, comprese esecuzioni figlie). Nessuna ripetizione della pulizia reale. DACL-deny non provata separatamente; resta accesso esclusivo previsto. Solo propagazione della pulizia al secondo PC ancora da confermare; consegna non committata.

### Esito finale del collaudo #23

L'utente conferma anche l'ultima verifica nella cartella OneDrive originale del secondo PC: rimane soltanto `r3-v2`, `r2-v1` assente, guida non disponibile nel catalogo e cartella `progetti` presente. Propagazione della pulizia confermata; copia offline intenzionalmente indipendente e conservata. **Collaudo reale concordato completato**, con esiti riferiti dall'utente e limiti documentati nelle sezioni precedenti. Nessun'altra prova umana richiesta. Implementazione e report restano nel worktree non committato: commit/push e chiusura coordinata delle issue attendono autorizzazione alla consegna. Nessuna garanzia di atomicità distribuita, backup o revoca delle copie offline; vecchio raw HEVC conservato, non convertito.

## Checklist originaria delle prove non delegabili — #23

Da proporre soltanto dopo il completamento dei controlli autonomi, non come sostituzione dei test già eseguiti:

| Prova residua | Prerequisiti / esito atteso |
| --- | --- |
| Monitor/DPI e applicazioni aziendali reali | Dati non riservati; monitor misti e selezione fisica reale. Area e annotazioni allineate, barra esclusa, focus/click-through/Esc corretti; niente aggiramento di superfici protette |
| RDP reale finestra/schermo intero | Client/sessione effettivamente usati. Cattura e annotazioni coerenti, cambio scala/monitor gestito senza registrare un'altra area |
| Microfono e A/V reali; carico prolungato | Consenso a registrare audio non riservato, dispositivo reale. Pausa/ripresa, sincronizzazione e fluidità sotto carico accettabili; niente certificazione universale delle prestazioni |
| Clipboard/cattura nell'ambiente operativo | PNG non riservati e applicazioni effettive. Incolla/cattura tornano al punto scelto, annullamento/errori conservano il lavoro; non richiede ripetere il ciclo sintetico già provato |
| Archivio OneDrive aziendale, almeno due PC | Solo archivio di prova autorizzato, file completamente disponibili e catalogo trasferito integralmente. Attendere sync, leggere offline, ripubblicare/ritirare/pulire con consenso e osservare propagazione; nessuna garanzia di atomicità distribuita o revoca di copie offline |

Deployment/policy su PC diversi, runtime assente e avvisi aziendali restano dipendenti dall'ambiente: non disinstallati runtime né aggirati blocchi per testarli. Il test sintetico Cloud Files non attesta sincronizzazione OneDrive reale.

## Fonti primarie consultate

- [Reparse tags / name-surrogate](https://learn.microsoft.com/en-us/windows/win32/fileio/reparse-point-tags).
- [CfConvertToPlaceholder, ALWAYS_FULL](https://learn.microsoft.com/en-us/windows/win32/api/cfapi/nf-cfapi-cfconverttoplaceholder).
- [CfGetPlaceholderStateFromAttributeTag, PARTIAL e FileAttributeTagInfo](https://learn.microsoft.com/en-us/windows/win32/api/cfapi/nf-cfapi-cfgetplaceholderstatefromattributetag).
- [FILE_RENAME_INFO / FileRenameInfoEx](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_rename_info), [flag POSIX e readonly](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/ns-ntifs-_file_rename_information).
- [ReplaceFileW, con esiti d'errore parziali](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew).
- [Media Foundation Sink Writer, RGB32 e timestamp](https://learn.microsoft.com/en-us/windows/win32/medfound/tutorial--using-the-sink-writer-to-encode-video).

## Diagnosi e correzione microfono — #23, 29 ottobre 2026

Questa integrazione non sostituisce gli esiti #22 né la prova umana fallita sopra. Nessuna delega, commit, branch, push o modifica delle issue; preservati lavoro preesistente e i due documenti utente protetti.

### Evidenza e regressione rossa → verde

- File reale: 19.020.669 byte, MP4, 3.366 ms, 640×304, 30 fps; **HEVC** video (bitrate riportato 45.002.128 bit/s), AAC stereo 48.000 Hz, 16 bit, 192.000 bit/s. `runbook_recorder::inspect` e `MediaEncodingProfile` concordano. Lettura strutturale delle sole sample-entry conferma `hvc1` e `mp4a`. Non è il limite 64 MiB e non è un errore AAC.
- Repro minimo pubblico: `Archive::create → begin_video_import → complete_video_import_file`, solo archivio temporaneo privato. Due esecuzioni falliscono con l'esatto errore «Video non supportato: MP4 H.264 con audio AAC opzionale, durata e dimensioni valide»; ultima 0,541 s. Sorgente confrontata byte-per-byte invariata, archivio privato eliminato.
- Le tre ipotesi sono state presentate al parent/utente prima dei probe: default SDK HEVC, override applicativo, discordanza metadata/contenitore. **Confermata la prima**: `windows-capture 2.0.1`, `VideoSettingsBuilder::new`, sceglie HEVC per default; il chiamante microfono non specificava il codec. Il default bitrate SDK è 15 Mbit/s, distinto dal bitrate effettivamente riportato nel file reale.
- Estratta senza cambiare impostazioni la factory realmente chiamata dal percorso live in `recorder/src/audio_encoder.rs`; il generatore sintetico usa quello stesso sorgente, non un profilo H.264 separato nel test. Il test pubblico `synthetic_aac_survives_import_trim_reopen_and_publication` produce HEVC/AAC e fallisce nello stesso import in 1,22 s (`profile-red.log`). Cambiando **soltanto** il subtype video in H.264 passa, incluso taglio AAC non-zero, riapertura e pubblicazione (`profile-codec-green.log`, 5,47 s).
- Poi allineato il profilo al video-only già esistente: H.264, 30 fps, target 4 Mbit/s; AAC esplicito, frequenza/canali forniti dal dispositivo e PCM 16 bit come prima. Nessuna nuova opzione UI, dipendenza, durata massima, eccezione HEVC nell'importatore o rimozione audio. Il target bitrate non è una misura del bitrate futuro su hardware reale.
- Aggiunto il ciclo pubblico con campioni sintetici mono 44,1 kHz, mono 48 kHz e stereo 48 kHz; quest'ultimo corrisponde ai metadati del file reale. Tutte le fixture AAC condividono ora la factory live, compreso l'esempio usato dalla prova Edge con frame verdi e tono sintetico ~880 Hz nel taglio 500–1500 ms. Nessuna cattura microfono reale.

### Recupero del file esistente: bloccato, non dichiarato riuscito

Il raw resta HEVC: il fix del profilo futuro non lo converte retroattivamente. Tentata conversione privata dell'intero intervallo 0–3.366 ms mediante l'attuale `runbook_recorder::trim`: preparazione rifiutata con `TranscodeFailureReason::Unknown`. Probe separati, una variabile alla volta, con accelerazione hardware abilitata e con profilo output/dimensioni espliciti: stesso rifiuto. Enumerazione locale Media Foundation, `MFT_ENUM_FLAG_ALL`: **0 decoder HEVC registrati, 1 decoder H.264**. Non installati componenti/codec né adottato un altro framework.

Di conseguenza **non prodotti né attestati** copia compatibile, import/riapertura/pubblicazione/reader del file reale. Serve un decoder HEVC locale utilizzabile prima di proseguire con quel recupero; non attribuito il problema a corruzione del raw. Nessuna associazione esterna al progetto aperto, nessuna modifica della sessione originale o dei suoi altri file. Tutte le copie/intermedi privati dei tentativi sono stati eliminati. SHA-256 del raw, prima e dopo tutte le prove:

```text
E2AD3B358DD7721BC72DF119C1C24FCB73CC69923EB2E200DBB867E874650637
```

Niente ascolto, playback, trascrizione, screenshot o invio esterno del media reale. Solo metadati tecnici, letture byte per il repro e tentativi locali di transcodifica autorizzati. Nessun media utente in repository, CI, report browser o artefatti di build. Esempio diagnostico effimero spostato fuori dal repository, nei temporanei locali, insieme al suo eseguibile; nessun percorso vocale specifico nel codice di regressione.

### Controlli autonomi finali e limiti

Cargo eseguito offline/locked con gli stessi argomenti `CACHE` sopra. Configurazione `.cargo/config.toml` temporanea marcata #23 per i figli Cargo della suite Edge, con `net.offline = true`; rimossa insieme alla sola directory creata dal task. Nessun TLS/proxy/cache SDK modificato.

| Controllo #23 | Esito effettivo |
| --- | --- |
| Rust workspace finale | **113 test distinti superati**, 0 falliti, 4 ignorati di default; escluse dal conteggio le due esecuzioni figlie del catalogo (`rust-final.log`) |
| Bun annotazioni/selezione | **8 pass**, 20 assert |
| Build web | riuscita, 0 errori/0 warning Svelte; resta l'avviso Vite chunk >500 KiB |
| Edge UI finale | **50 pass**, timeout 60 s invariato, nessun retry di test; include pubblicazione reale H.264/AAC sintetica della factory live, playback, frame verdi e frequenza audio nel taglio (`edge-final.log`) |
| Receipt retry nativo controllato | **1 pass**, sola ROI opaca del test, no mic (`receipt-native-final.log`) |
| Screenshot nativo controllato | **1 pass**, crop fisico dispari e pixel/livello pubblico (`screenshot-native.log`) |
| Cloud Files temporaneo | **1 pass**, stesso limite #22: attributi ordinari/tag 0, non prova OneDrive reale (`cloud-native.log`) |
| Build Tauri isolata | riuscita, identificatore `it.runbookstudio.validation22`, target separato nei temporanei; fixture copiate confrontate con quelle del repository (`isolated-build.log`) |
| Lifecycle nativo completo | **NON verde**: dettagli sotto; non sostituito dal pass headless |
| Self-review/statici | controllati factory/callsite/generatori/fixture, invarianti no-mic/trim/pausa/errori/ricevute; `git diff --check`, rustfmt del nuovo modulo, transpile Bun del driver e parsing PowerShell riusciti |

Prima esecuzione Edge: 49 pass, timeout nel test che avvia l'esempio Cargo dopo una modifica/formattazione dei sorgenti con ricompilazioni concorrenti. Precompilati nuovamente gli esempi dopo l'ultima modifica Rust; esecuzione completa finale 50/50 in 3,4 min, senza cambiare timeout o aggiungere retry. Un primo comando receipt è stato interrotto dal timeout del comando durante la compilazione/avvio della suite: non contato come pass; l'invocazione mirata successiva è riuscita. `esbuild` locale non presente: nessuna installazione; controllo di transpile effettuato con Bun già installato.

**Blocco del driver nativo su questo desktop a due monitor.** Il driver #22 assumeva che il primo monitor enumerato fosse a (0,0); qui è a (1920,0). Corretto il test per scegliere esplicitamente il monitor contenente la sua finestra opaca a (100,100). Il ciclo nativo arriva a sei blocchi, salvataggio/riapertura/pubblicazione/ripubblicazione, ma il controllo dei frame esportati trova **0 pixel verdi attesi**, quindi resta fallito (`native-bounds.log`); nessun abbassamento delle soglie. Aggiunte verifiche della geometria fisica della finestra (100,100)–(700,600), contenimento della ROI e visibilità del verde prima della cattura e dopo l'apertura overlay. Il guard finale fallisce **già prima di Avvia**, «Owned test surface is not visible green at the safe ROI» (`native-surface.log`, exit 1). Anche il probe che riporta davanti la sola finestra posseduta non risolve; probe rimosso. Non identificata la causa della mancata visibilità: non dichiarati desktop bloccato, errore RDP o bug del registratore senza prova. Il guard impedisce nuove catture del test quando non può verificare la superficie controllata. Risorse/processi/profili di tutte le app isolate ripuliti dal driver.

Comando del controllo nativo (eseguibile isolato nei temporanei `runbook23/runbook22-isolated/`):

```sh
RUNBOOK_CONTROLLED_EXE='<percorso privato>/runbook22-isolated/runbook-studio.exe' bun tests/native/controlled.ts
```

SHA-256 dell'eseguibile isolato provato: `3cc6908c494c705b79a50f4c920348e2d1e87e04b0942a412e452fe2082cacf5`. Driver finale: `576cf738ae63655edf6dc5654ba7382ae2ef15a22a944861d660ca48dc7a31fc`; helper finestra: `07506c3b5e266a8c264b093d5ce059200a11fd65a8bcd50e3d2107b760eecc6e`.

**L'eseguibile ordinario `target/debug/runbook-studio.exe` non è stato aggiornato né l'app utente chiusa dal task.** La build corretta è soltanto quella isolata; prima di aggiornare l'app ordinaria serve coordinare con il parent la chiusura sicura. Log tecnici locali in `%TEMP%/runbook23/`. Restano bloccati recupero HEVC e validazione nativa completa della superficie; nessun nuovo collaudo microfono richiesto all'utente. Non eseguiti microfono fisico, RDP/OneDrive reali o test prolungati, e non dichiarati certificati. La precedente conferma umana no-mic a schermo intero resta invariata.

### Stato successivo — deployment e checkpoint superficie, 30 ottobre 2026

**Questo aggiornamento supera lo snapshot precedente sul mancato aggiornamento dell'eseguibile ordinario.** Il parent ha comunicato la chiusura dell'app; ricontrollato `Get-Process -Name runbook-studio` prima della build: nessun processo. Build Tauri ordinaria riuscita offline/locked con `--workspace` e `CACHE`, senza avviare l'app o terminare processi utente. Ricostruita anche l'app isolata nel target separato, poi aggiornata la sola copia del test. Nessuna modifica ulteriore a prodotto, factory, fixture o guard in questa fase; nessuna nuova configurazione Cargo locale creata.

| Artefatto corrente | Identificazione |
| --- | --- |
| `target/debug/runbook-studio.exe` ordinario | SHA-256 `9016b43881fe95b3c95b12f474e830012f39b408d336780b1364e2259fe71df8`; 18.574.848 byte; LastWriteTime UTC **2026-10-30T09:17:56.6464472Z** |
| Copia isolata `runbook23/runbook22-isolated/runbook-studio.exe` | SHA-256 `9f3230c513812f2433a0684643b169b007b05705010fd999bf096ebf3ec4cdba`; 18.574.848 byte; timestamp copia UTC 2026-10-30T09:22:49.0608633Z |
| Driver nativo usato | SHA-256 `576cf738ae63655edf6dc5654ba7382ae2ef15a22a944861d660ca48dc7a31fc`; helper `07506c3b5e266a8c264b093d5ce059200a11fd65a8bcd50e3d2107b760eecc6e`, entrambi invariati rispetto al checkpoint precedente |

**Il driver nativo completo sull'eseguibile isolato corrente è ora passato**, exit 0 (`native-current-binary.log`), senza togliere il guard o ridurre le soglie. Guard verde prima della cattura e attraverso l'overlay; ciclo sei blocchi, pausa/ripresa/annotazione, Stop/associazione, taglio, riapertura, pubblicazione/ripubblicazione e lettore offline. Conteggi del solo filmato sintetico controllato: 30.524 pixel verdi e 1.111 rossi; controlli posizione fisica dell'annotazione e precedenti versioni/private risorse superati. Nessun microfono reale. Una precedente esecuzione del driver in questa fase si era fermata prima del guard su Undo dell'avviso (`native-deployment.log`: atteso «Avviso precedente», ricevuto vuoto); registrata, non cancellata dal pass corrente e non attribuita a una causa non verificata.

I precedenti **113 Rust / 50 Edge / 8 Bun / tre controlli nativi mirati** restano riferiti agli stessi sorgenti del prodotto, non modificati in questa fase; non dichiarati nuovamente rieseguiti qui. Entrambe le build ripetono il controllo/build web, riuscito. Il parent comunica inoltre review indipendente codec `a1d93a16`: PASS, nessun P1/P2, factory live/fixture condivise e due casi sintetici pubblici verificati dal reviewer; nessun accesso reviewer al raw.

**Il precedente fallimento di visibilità non è stato spiegato né attribuito a desktop bloccato.** Riduzione senza registrazioni, file media o schermate:

```sh
bun <TEMP>/runbook23/surface-minimal.ts
# OWN_WINDOW_READY 100 100 700 600
# surface_guard=GREEN; no application, overlay, capture or media

bun <TEMP>/runbook23/surface-dialog.ts
# OWN_WINDOW_READY 100 100 700 600
# selected_native_monitor=2 ROI=200,350,256,128 no_capture_started=true
# dialog_surface_guard=RED expected=OWN_SURFACE_GREEN
# owned_cleanup=PASS no_media_created=true
```

Il secondo comando conserva solo scelta archivio temporaneo, nuova guida vuota, dialogo registrazione, selezione area/annullamento selettore e guard prima di Avvia: fallito due volte, anche sull'isolato corrente (`surface-dialog-current.log`, exit 1). Topologia letta tramite `list_monitors`: ID 1 a (1920,0), 1920×1080, scala 1,5; ID 2 a (0,0), 1920×1080, scala 1. Scelto esplicitamente ID 2, con ROI contenuta nella finestra posseduta (100,100)–(700,600): nessuna assunzione indice 0 = primario. Il percorso completo corrente passa invece entrambi i guard; questa differenza resta un dato, non prova di una causa.

**Checkpoint diagnostico prima di ulteriori probe**, tre ipotesi ordinate e falsificabili:

1. **Guard troppo presto rispetto all'occlusione dell'app/selettore.** Se è la causa, nascondere soltanto il main isolato prima del guard, senza avviare catture o cambiare geometria/DPI, rende verde il ciclo ridotto.
2. **Visibilità/presentazione della fixture non sincronizzata col primo paint o con i cambi focus.** Se è la causa, attendere un segnale esplicito di paint/visibilità della sola finestra posseduta cambia il verdetto, mantenendo invariati main, ROI e z-order.
3. **Coordinate/DC virtualizzate nel processo del guard.** Se è la causa, campionare lo stesso punto fisico della sola fixture con un contesto per-monitor-V2 noto cambia il verdetto senza muovere o nascondere finestre.

Non eseguiti questi nuovi probe; nessuna diagnosi di blocco Windows provata. I due piccoli loop restano esclusivamente nei temporanei per riprendere il checkpoint, non nel repository. Tutti i processi/archivi/profili dei test isolati ripuliti; `.cargo` assente. Ultimo controllo: nessun processo `runbook-studio`, normale non avviata dal task.

Nessun nuovo accesso, ascolto, playback, invio o tentativo di conversione del raw vocale in questa fase: resta integro nella sua sessione originale, con il blocco decoder HEVC già documentato. Nessun codec installato. Il parent decide il successivo handoff; l'eventuale retest umano minimo, non ancora richiesto dal task, è una sola breve registrazione non riservata dell'area RDP in finestra con microfono, pausa/ripresa, Stop e controllo associazione/player. Non sostituisce la diagnosi ancora aperta del guard ridotto né promette il recupero del vecchio HEVC.

### Esito dei probe autorizzati e pulizia — 30 ottobre 2026

Il parent ha mostrato le tre ipotesi all'utente prima dei probe. Nessuna cattura, nessun accesso al raw, immagine del desktop o modifica di prodotto/harness permanente in questa fase. Stessa scena posseduta e ROI fisica; nascosta/ripristinata soltanto la finestra main dell'eseguibile isolato, con controllo di PID/percorso/handle. Il guard è rimasto attivo e non è mai stato usato un suo esito rosso per autorizzare registrazioni.

| Probe | Risultato effettivo / interpretazione |
| --- | --- |
| H1, main visibile → nascosto → ripristinato; identico avvio del guard dal driver | **rosso / rosso / rosso**, main ripristinato. Nasconderlo non risolve nel trial (`visibility-identical-guard-aba.log`); H1 **non confermata** |
| Primi tentativi con guard annidato in PowerShell | Baseline già verde, anche con owner del punto = scena posseduta; non discriminanti. Non usati come prova causale, perché non conservavano identico il lancio del guard |
| H2, osservazione del primo paint della sola fixture | `OWN_FIRST_PAINT` precede il guard, che passa (`surface-first-paint.log`). **Non prova** che il vecchio rosso fosse causato dal paint: manca un'inversione causale ripetuta. Nessun fix permanente introdotto |
| Controllo aggiuntivo della sola console del guard, default → nascosta → default | **rosso / rosso / rosso** (`guard-console-aba.log`); nessuna risoluzione |
| H3, stesso guard diagnostico con awareness system → per-monitor-V2 → system | Awareness misurata **1 / 2 / 1**, guard **verde / verde / verde** (`guard-dpi-aba.log`); nessun cambio di verdetto attribuibile al DPI, H3 non confermata |

Gli exit non-zero dei confronti A/B/A indicano che la previsione rosso→verde→rosso **non** è stata soddisfatta, non un nuovo guasto del prodotto. Il probe paint ha inoltre segnalato `EBUSY` durante la rimozione della propria directory temporanea: successivamente rimossa solo quella directory, senza toccare file utente o cambiare policy; pulizia finale verificata.

**Limite esplicito:** causa storica/intermittente del guard ridotto non determinata; nessun blocco Windows/InputDesktop provato e nessun bug del prodotto dedotto da questi dati. Il rosso ridotto è uno stop di preparazione **prima che venga invocato il Recorder**, mentre il ciclo nativo completo corrente ha verificato il verde prima della cattura e dopo l'apertura dell'overlay, poi superato tutti i controlli. Questo pass resta autentico; non dichiarato che i probe abbiano risolto il vecchio rosso. Non giustificata una modifica del prodotto, dello stadio del guard o delle soglie per ottenere verde.

Nessun nuovo full test necessario per il solo report/pulizia: restano i **113 Rust / 50 Edge / 8 Bun / tre nativi mirati**, review codec indipendente PASS e lifecycle nativo corrente PASS già identificati sopra. Fingerprint driver `576cf738…`, helper `07506c3b…` invariati. Ultima verifica dell'app ordinaria: SHA-256 **`9016b43881fe95b3c95b12f474e830012f39b408d336780b1364e2259fe71df8`**, LastWriteTime UTC **2026-10-30T09:17:56.6464472Z**, quindi ancora la build aggiornata; non avviata dal task.

Rimossi tutti i piccoli sorgenti/eseguibili diagnostici effimeri creati dal task nei temporanei, compresi i vecchi probe di import/recupero; conservati log tecnici e build dell'app validata, senza media utente. Verificati assenti processi `runbook-studio`, finestre/processi della scena posseduta, profilo/dati `validation22`, directory del cleanup fallito e configurazione `.cargo`. Originale HEVC e sessione utente mai modificati; nessun codec installato, ascolto, trascrizione o caricamento esterno. Handoff al parent per l'eventuale singolo collaudo microfono già descritto, non richiesto né avviato dall'agente.

## OneDrive reale — preparazione locale V1, 30 ottobre 2026 (#23)

**PASS dello stadio locale, non del collaudo su due PC.** Le conferme umane RDP/microfono, cattura/clipboard e fluidità già riportate sopra restano valide. L'utente ha autorizzato la cartella aziendale `%OneDriveCommercial%/RunbookStudio` e successivamente confermato di vedere la stessa cartella tramite il client OneDrive in Explorer su PC2/RDP: è visibilità riferita, **non ancora prova di propagazione o lettura del catalogo**. Il parent ha chiesto disponibilità offline/segno di spunta verde su entrambi i PC; nessuna disconnessione di rete richiesta o eseguita.

### Archivio posseduto e pubblicazione conservata

- Nuovo figlio esclusivo: `%OneDriveCommercial%/RunbookStudio/collaudo-sintetico-20261030-7e640c9a`.
- Guida unica: `guida-18e347818b621bb4-0`; titolo/marker pubblico **COLLAUDO ONEDRIVE V1**; revisione 2, versione pubblicata **r2-v1**.
- Catalogo da aprire su PC2, nella sua cartella sincronizzata: `RunbookStudio/collaudo-sintetico-20261030-7e640c9a/pubblicato/catalogo/index.html`. Selezionare la guida V1: PNG blu e pattern H.264 di 2 secondi, 640×360, **senza traccia audio**.
- API pubbliche realmente eseguite **dentro il figlio OneDrive**, non pubblicazione copiata da un archivio locale: `Archive::open → create → save → open_project → readiness → confirm_and_publish`, poi nuova apertura/processo e `publication_status`. Creazione/salvataggio/riapertura, verifica sintetica e pubblicazione riusciti; `verified=true`, `published=true`, `error=null`, catalogo corrente `r2-v1`.
- Attribuzioni esclusivamente sintetiche: autore/responsabile/verificatore tecnico fittizi distinti. Non è una verifica indipendente di produzione o di una procedura aziendale.
- Copiati soltanto i due asset pubblici generati di `fixtures/sample/risorse`, nel progetto nuovo posseduto; nessun archivio umano, registrazione reale, AppData/sessione o screenshot del desktop letto/coperto da questa prova. `inspect` conferma H.264, 2000 ms, `has_audio=false`. Nessuna acquisizione audio/video né accesso ai pixel utente.

### Assert e fingerprint locali

| Controllo | Risultato |
| --- | --- |
| Progetto riaperto vs modello salvato, JSON persistito e stato catalogo | PASS |
| Sorgente, inclusi snapshot/attestazione | 7 file, **367.318 byte** |
| Catalogo pubblico completo | 10 file, **187.680 byte** |
| Manifest versione | ID/revisione corretti; tutti i 5 file elencati presenti e non vuoti; MP4 pubblico identico al sorgente sintetico |
| Edge headless separato, contesto `offline=true`, solo file locali | catalogo → link stabile → `r2-v1`, titolo, PNG caricato, playback fino a fine 640×360/2 s; 0 errori pagina |
| Nuovo processo helper, `status`, con controlli cloud prima/dopo | exit 0; V1 sempre pubblicata |

SHA-256 del `progetto.json` verificato:
`b83ff09507ecd900f3ae5fc2c98ea2978764e71ae8df29e39e60f89a47229720`.
Fingerprint SHA-256 dell'elenco ordinato `{path,bytes,sha256}` dei 10 file pubblici, serializzato JSON compatto e conservato in `metadata.json`:
`d26df2d8eacd9dcbf525c636df812960e2d8755f24c2bcf610935df8bd5cced4`.

### Cloud Files effettivi, senza modificare policy o attributi

`Get-Item` riportava sul parent `ReadOnly,Directory,Archive,ReparsePoint`; non rimossi attributi né modificati ACL. Il primo probe metadata-only con `FileAttributeTagInfo` riportava tag 0/attributi ordinari anche quando Explorer/PowerShell indicavano reparse: **quel risultato non è stato usato come prova Cloud Files**. Controllo aggiuntivo read-only tramite `fsutil reparsepoint query` e `CfGetPlaceholderStateFromAttributeTag`, per ogni directory/file del solo figlio posseduto:

- Directory: attributi `0x431`, tag effettivo **`0x9000e01a`**, stato **`0xd`**.
- Tutti i file sorgente/snapshot/catalogo: attributi `0x420`, tag effettivo **`0x9000601a`**, stato **`0x9`**; nessun flag `PARTIAL`/`PARTIALLY_ON_DISK`.
- Check ripetuto prima/dopo il processo finale di riapertura/stato, riuscito. Nessuna registrazione di provider fittizio, conversione placeholder, idratazione forzata o modifica del pin. Il dump grezzo dei reparse, contenente identificatori del provider, non è conservato; i log riportano soltanto path relativi, attributi, tag e stato.

Lo stato locale include `IN_SYNC`, ma **non certifica lo stato complessivo del client, il segno verde, il pin Always available o la propagazione su PC2**. Questi richiedono riscontro umano. Nessuna promessa di lock distribuiti, atomicità cloud o revoca di copie offline.

### Ripresa controllata, senza nuova authoring manuale

Diagnostica locale esclusiva fuori da repository/cloud: `%TEMP%/runbook-onedrive-7e640c9a/`. Conservati helper compilato e sorgente sintetico, `lifecycle.ps1`, `cloud-state.ps1`, verifica Edge `verify.ts`, log build/prepare/cloud/status/verify, `metadata.json` con root/percorso/URL esatti e manifest hash, collegamento locale **`catalog.url`**. Nessun collegamento o metadato diagnostico aggiunto al catalogo OneDrive. Il nome helper è `onedrive_probe.exe`, senza profilo dell'app; l'app ordinaria già in esecuzione non è stata chiusa, modificata o sostituita.

Comandi PowerShell dalla stessa macchina, **solo il primo già eseguito**; gli altri richiedono autorizzazione del parent dopo il rispettivo riscontro PC2:

```powershell
$probe = Join-Path $env:TEMP 'runbook-onedrive-7e640c9a/lifecycle.ps1'
& $probe status
# Dopo prima lettura V1 confermata su PC2 e consenso:
& $probe v2
# Dopo lettura V2 confermata e consenso:
& $probe withdraw
# Dopo osservazione del ritiro e consenso; pulisce SOLO versioni precedenti:
& $probe cleanup
```

`v2` usa `save → reopen → confirm_and_publish` con gli stessi ruoli sintetici, marker **COLLAUDO ONEDRIVE V2**, conservando la vecchia versione. `withdraw` usa `withdraw(true)`; `cleanup` usa `Archive::cleanup_previous(id,true)`, non cancella il progetto né l'intero figlio. Helper limitato al nome del figlio posseduto e, per mutazioni successive, all'ID sintetico; wrapper usa il root esatto e controlla i tag/stati reali prima/dopo. Stop al primo errore, senza retry cieco. **V2/ritiro/pulizia non eseguiti né dichiarati testati qui**; V1 resta disponibile per la prima lettura umana PC2.

Helper Rust temporaneo creato soltanto per compilare l'esempio/lib, poi rimosso dal repository; nessuna modifica a prodotto, UI, harness permanente, dipendenze o configurazione Cargo. Build offline/locked con `CACHE` già documentato; nessun proxy/TLS/Graph/login o servizio nuovo. Prima compilazione del probe fallita per un `Debug` non implementato, corretto soltanto il logging del probe e build finale riuscita. Nessun commit/branch/push/PR/GitHub write, nessuna delega. Non rieseguita la regressione completa per questa preparazione dati/report; restano i pass precedenti. Prossimo checkpoint: **utente apre V1 su PC2 dal client sincronizzato, conferma marker/PNG/video e disponibilità locale completa**; solo dopo proporre V2 e propagazione/ritiro/pulizia.

### Aggiornamento effettivo V2 / ritiro / offline / errore pulizia — #23

Questo aggiornamento supera gli stati intermedi precedenti. Dopo il consenso esplicito «procedi», V2 pubblicata con API pubbliche e confermata dall'utente sul secondo PC; successivo ritiro locale riuscito (`published=false`, `withdrawn=true`, `verified=true`), quindi guida assente dal catalogo confermata su PC2. Prima della pulizia l'utente ha copiato il catalogo in `%TEMP%/RunbookStudio-offline-7e640c9a` sul secondo PC, aperto `guides/guida-18e347818b621bb4-0/versions/r3-v2/index.html` in Edge, impostato Network Offline in F12 e ricaricato: immagini/video «funziona». Sono conferme umane, non osservazioni dell'agente; la copia offline non è revocata dal ritiro/pulizia.

**Pulizia reale FALLITA**, non ritentata:

```sh
powershell.exe -NoProfile -File '<TEMP>/runbook-onedrive-7e640c9a/lifecycle.ps1' -Action cleanup
# ACTUAL_CLOUD_RESIDENCY_CHECK=PASS
# onedrive_probe.exe : Error: "Accesso negato. (os error 5)"
# PowerShell: NativeCommandError, lifecycle.ps1:8
```

Il wrapper PowerShell 5 con `ErrorActionPreference=Stop` e redirezione `*>` si arresta sullo stderr nativo prima della gestione esplicita dell'exit code. Questo limita il log, **non spiega né corregge l'errore I/O del prodotto**. Log originale: `%TEMP%/runbook23-cleanup.log`; log figlio `cleanup-20261030T104447749.log` nella directory diagnostica già indicata.

Ispezione successiva esclusivamente read-only del figlio autorizzato (`inspect-cleanup-readonly.ps1`, relativo `.log` nei temporanei):

- `r2-v1`: tutti i cinque file del manifest già rimossi; restano **directory `risorse` vuota e `manifest.json` originale**. `r3-v2` conserva tutti i sei file pubblici. Nessun journal/pending presente nell'inventario del catalogo.
- Stato catalogo ancora con `versions=[r2-v1,r3-v2]`, corrente `r3-v2`, `withdrawn=true`; nessuna cancellazione dell'intero archivio o del progetto.
- Ordine nel codice `cleanup_inner`: rimozioni dei file → `fs::remove_dir(resources)` → rimozione manifest → rimozione revisione → aggiornamento stato. L'artefatto localizza il punto d'arresto alla rimozione di `r2-v1/risorse` (deduzione dall'ordine, **non ancora trace del syscall Windows**).
- Directory ancora `attrs=0x431`, tag reale `0x9000e01a`; file superstiti `0x420`, tag `0x9000601a`. Il probe Rust iniziale riportava invece root `0x31`, tag 0: non prova di un ramo Cloud Files realmente percorso dal codice Rust.
- SHA-256 del `progetto.json` **invariato** rispetto a V2/ritiro: `f0e8fe8df2fa2674ab0f93e7ac2580a6c6dbab3c763aaa2990200e8d707a35a0`. Hash di tutti i file sorgente/snapshot e pubblici superstiti registrati nell'inventario; non esiste ancora un confronto pre/post completo di tutti i sorgenti che autorizzi una dichiarazione più ampia.

Checkpoint prima dei probe, ipotesi ordinate e falsificabili:

1. Semantica della cancellazione della directory con attributi Cloud/readonly: una directory sintetica nuova con gli stessi attributi riproduce errore 5 anche senza handle applicativi. Da distinguere readonly cosmetico della directory da protezione reale; **nessuna rimozione attributi autorizzata o eseguita**.
2. Handle aperto/share-delete/delete-pending: su un target sintetico equivalente il verdetto cambia soltanto trattenendo/rilasciando un handle con sharing noto, senza cambiare attributi. Nessun processo utente terminato.
3. Vincolo specifico del provider sul target Cloud: il medesimo ciclo pubblico su scratch locale e figlio OneDrive diverge a parità di attributi/sharing, con syscall/path/errore rilevati. Non equivale a prova di policy o ACL globali.

Nessun probe causale o nuovo test eseguito dopo questo checkpoint; nessuna modifica prodotto. Seam concordato per la futura regressione: `Archive::cleanup_previous(id, true)` su dati sintetici freschi, con preservazione della versione corrente e dei sorgenti. Il comando originario è rosso ma distruttivo/parziale: **non** costituisce ancora il loop minimo deterministico richiesto. Attesa approvazione prima di costruire il loop/probe mirato; niente retry, clear-readonly, force-delete, cambio ACL/policy o aggiramento delle protezioni reparse. Non richiesto di ripetere le prove umane già superate.

### Prova causale autorizzata, prima del fix

Regressione pubblica `cleanup_of_readonly_publication_directories_preserves_current_and_sources`, due pubblicazioni sintetiche, ritiro e attributo readonly sulle sole directory precedenti: **rossa** in 2,39 s, `Err("Accesso negato. (os error 5)")`; rossa anche eseguendo lo stesso test con TMP/TEMP in un figlio OneDrive nuovo esclusivo. Nessun retry della pubblicazione originale parzialmente rimossa.

Probe separato su directory fresche locali e nel figlio OneDrive (`directory-disposition-confirmed.log`): apertura con diritto `DELETE` riuscita; chiamata diretta `SetFileInformationByHandle(FileDispositionInfoEx, FILE_DISPOSITION_FLAG_DELETE)` fallisce **errore 5** sulla directory readonly; stessa directory, stesso diritto e attributi invariati, con `DELETE | IGNORE_READONLY_ATTRIBUTE` riesce. La directory readonly consenteva già creazione e cancellazione di un figlio: non protegge dalla modifica dei contenuti. Directory non vuota con gli stessi flag: **errore 145**, contenuto intatto. Handle lettore con share-delete negato: **errore 32**; rilasciandolo la cancellazione riesce. Le directory fresche nel percorso OneDrive riportavano `0x10/0x11`, tag Cloud non attestato: questa matrice prova la semantica Windows, non una nuova materializzazione Cloud.

Il controllo precedente `RemoveDirectoryW` fallisce anch'esso su directory readonly, quindi non è un fix. Un primo controllo sharing con accesso 0 non impediva delete: corretto il probe usando accesso lettura directory; non usato quel risultato come prova di protezione. Nessun attributo readonly azzerato, nessun flag applicato a file, nessuna ACL cambiata. Fetch della documentazione Microsoft non riuscito in questo ambiente; prova locale dell'API e simboli SDK disponibili, non dichiarata consultazione web riuscita.

Scelta circoscritta: primitiva Windows di disposizione esclusivamente per directory di pubblicazione già riconosciute, validate anche tramite handle prima del flag directory-only. Restano cancellazioni file ordinarie e controlli ownership/reparse/nonempty/share-delete/ACL; non estendere a tutte le rimozioni del repository.

### Fix circoscritto e recupero effettivo della pulizia

**Ulteriore regressione di sicurezza:** su questa toolchain `std::fs::remove_file` elimina anche un file readonly. Il controllo pubblico aggiunto è inizialmente fallito su questa aspettativa. Probe diretto su file sintetico: `DeleteFileW` restituisce errore 5 e conserva i byte; `std::fs::remove_file` sullo stesso file riesce. Perciò, diversamente dalla scelta preliminare sopra, solo le cancellazioni dei file delle vecchie pubblicazioni in `cleanup_inner` usano ora `DeleteFileW` su Windows, senza ignore-readonly; le altre cancellazioni del repository restano invariate.

Directory: `remove_publication_directory` apre con `DELETE | FILE_READ_ATTRIBUTES`, `OPEN_REPARSE_POINT | BACKUP_SEMANTICS`, verifica sull'handle che sia directory e che un eventuale tag reparse appartenga alla famiglia Cloud ammessa, poi usa `FileDispositionInfoEx` con `DELETE | IGNORE_READONLY_ATTRIBUTE`. Nessun azzeramento attributi, POSIX-delete, remove-before-rename, fallback, retry o privilegio aggiunto. Il kernel continua a rifiutare directory non vuote, sharing incompatibile e ACL insufficienti. Nessuna ACL modificata; il caso DACL-deny non è stato costruito separatamente.

Seam pubblico permanente: `Archive::cleanup_previous(id,true)`, due pubblicazioni reali di fixture sintetica e ritiro. Copre directory precedenti readonly, contenuto estraneo conservato senza cancellazioni, **file** readonly conservato senza cancellazioni, handle directory che nega delete, pulizia parziale ancora riconoscibile tramite manifest, ripresa dopo rilascio, idempotenza, versione corrente e tutti i sorgenti preservati. Verde locale in 2,67 s e nello scratch OneDrive in 3,11 s. La suite catalogo conserva anche le regressioni junction/symlink/path ostili/interruzione/file bloccato. Nessun nuovo test interno o API di test nel prodotto.

Ricompilato `onedrive_probe.exe` dal sorgente sintetico già conservato, collegandolo alla libreria corretta, offline/locked. Eseguito **una sola volta** il recupero autorizzato originale con `lifecycle.ps1 -Action cleanup`: **exit 0**. Il manifest originale ancora presente ha permesso la normale ripresa tramite API, senza cancellazioni manuali del vecchio artefatto:

- `r2-v1` rimossa; **`r3-v2` conservata**, anche se ritirata: cleanup mantiene sempre la versione corrente, non promette di cancellare tutte le versioni.
- Catalogo valido con `versions=[r3-v2]`, `current=r3-v2`, `withdrawn=true`; stato pubblico `verified=true`, `published=false`, `previous_versions=false`, `error=null`.
- Confronto degli inventari SHA-256 prima della diagnosi/dopo il recupero: **tutti i 10 file sorgente/snapshot invariati e tutti i 6 file della V2 invariati**. `progetto.json` sempre `f0e8fe8df2fa2674ab0f93e7ac2580a6c6dbab3c763aaa2990200e8d707a35a0`.
- Controlli PowerShell indipendenti dei tag/stati reali prima/dopo riusciti; non usati i tag 0 del probe Rust come prova Cloud. Nessuna promessa di atomicità distribuita o disponibilità su PC2.

Evidenze in `%TEMP%/runbook-onedrive-7e640c9a/`: `cleanup-regression-red.log`, `cleanup-cloud-red.log`, `directory-delete.log`, `directory-disposition-confirmed.log`, `file-delete.log`, `cleanup-protections-green.log`, `cleanup-cloud-green.log`, `cleanup-recovery.log`, inventari `inspect-before-recovery.log`/`inspect-after-recovery.log`, `verify-recovery.log`. Scratch esclusivi del task rimossi dopo averne verificato tipo e vuotezza; nessun altro figlio della cartella aziendale toccato. Helper originale pre-fix conservato separatamente per tracciabilità. App normale non avviata, nessuna cattura/audio/clipboard o accesso a sessioni umane in questa fase.

**Residuo umano unico di questo ciclo:** osservare sul secondo PC la scomparsa di `versions/r2-v1` dopo sincronizzazione, con `r3-v2` ancora presente e catalogo ancora ritirato. Non ripetere V2, ritiro, offline, microfono o prove RDP già superate.

### Controlli finali del delta cleanup e deployment

| Controllo | Esito |
| --- | --- |
| Cargo workspace offline/locked con `CACHE` | **114 test distinti pass**, 0 fail, 4 ignorati di default; escluse le due esecuzioni figlie del catalogo (`rust-final.log`) |
| Bun annotazioni/selezione | **8 pass**, 20 assert (`bun-final.log`) |
| Build web / svelte-check | riuscita, 0 errori/0 warning Svelte; invariato warning chunk >500 KiB (`web-final.log`) |
| Edge completo, preview produzione | **50 pass**, 2,9 min, timeout 60 s invariato, nessun retry (`edge-final.log`) |
| Esempi Cargo | build offline/locked riuscita prima di Edge, incluso helper effimero (`examples-final.log`) |
| Self-review | chiamanti Archive/IPC/sample invariati, conferma esplicita e guardie sul progetto conservate; validazione completa dei target prima delle rimozioni, manifest/ripresa, tipo/tag sull'handle, file readonly e sharing, nessuna modifica globale alle primitive; whitespace controllato |
| Build Tauri ordinaria | riuscita offline/locked, debug no-bundle, solo dopo controllo app chiusa; nessun avvio (`normal-build.log`) |

Eseguibile ordinario aggiornato `target/debug/runbook-studio.exe`: **18.576.896 byte**, LastWriteTime UTC **2026-10-30T11:00:30Z**, SHA-256 **`5ab88c4270267fb90e145dc6ea527b7b7c351179ced0239d5232f795a8955081`**. App ancora chiusa dopo la build. Non dichiarato un nuovo lifecycle nativo/hardware: nessuna variazione a recorder, UI o factory; il percorso cleanup reale è stato esercitato dall'helper sul vero archivio autorizzato. Restano valide le prove native precedenti, non ricontate qui.

Helper post-fix nei temporanei: sorgente SHA-256 `1a3623f4040723329693a355a93f2d392b15cd8c954573b24d483e18a21627a4`, eseguibile `ab951a068d75620888b8a3ed87b6abc7f6d6ed99a1967d869dc8f67e58a07b38`. Conservati sorgenti/probe/log tecnici nei temporanei per la review; nessun contenuto umano. Rimossi esempio effimero dal repository e suoi artefatti diretti in `target/debug/examples`, configurazione Cargo temporanea marcata e relativa directory. Nessuna modifica a dipendenze/config permanenti, `PERIMETRO.md`, `PROGETTAZIONE-TECNICA.md` o altri file estranei al delta: solo `publisher/src/lib.rs`, `publisher/tests/projects.rs` e questo rapporto. Nessuna delega, GitHub write, commit, branch, push o PR. Review indipendente del nuovo delta e unica osservazione PC2 della pulizia ancora da eseguire; non dichiarate completate.
