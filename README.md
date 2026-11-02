# RunbookStudio

Editor desktop Windows per creare guide operative interattive e pubblicarle come HTML consultabile localmente, con archiviazione e sincronizzazione SharePoint/OneDrive.

## Documentazione

- [Guida HTML: creare una guida con testo, immagini e video](docs/guida-creazione/index.html): aprire nel browser; per trasferirla, copiare tutta `docs/guida-creazione/`. Include esempi locali e distingue le funzioni disponibili dai limiti attuali dell’editor.

- [Perimetro approvato e criteri di accettazione](docs/PERIMETRO.md): fonte di riferimento per la prima versione.
- [Glossario](GLOSSARY.md): termini condivisi.
- [Decisione architetturale](docs/adr/0001-desktop-e-pubblicazione-html-locale.md): motivi e compromessi delle scelte già confermate.
- [Scelta Rust + Tauri + UI web](docs/adr/0002-rust-tauri-ui-web.md): motivazione e priorità.
- [Progettazione tecnica aperta](docs/PROGETTAZIONE-TECNICA.md): decisioni e verifiche ancora necessarie.
- [Ricerca di fattibilità](docs/FATTIBILITA.md): fonti primarie, pipeline proposta e limiti da testare.

- [Dipendenze e licenze del registratore](docs/LICENZE-REGISTRATORE.md): inventario e limiti prima della distribuzione.

## Stato

Prima milestone [#1](https://github.com/TommasoBuoso/RunbookStudio/issues/1) completata e chiusa su richiesta dell’utente, dopo la sua conferma del buon esito delle prove video e la chiusura di #5–#8. Conferma dell’utente, non nuovo collaudo indipendente dell’agente; commenti e stato delle attività restano nelle issue GitHub.

Disponibili: base desktop Windows, due guide HTML con catalogo e ricerca offline, collegamenti stabili, ripubblicazione recuperabile e pulizia confermata. Registrazione nativa di monitor/area con barra esclusa, annotazioni, microfono facoltativo, pausa/ripresa e taglio conservativo. Editor #10–#21: archivio, metadati, passaggi e sei tipi di blocco (testo formattato, immagine, video, comando, avviso, scelta), autosalvataggio e recupero, tre pannelli, anteprima, annotazioni immagini, importazione/taglio e registrazione dal blocco, verifica/pubblicazione combinata, riprova e ritiro recuperabile. Validazione autonoma in #22; #9 non è dichiarata completa prima delle prove residue #23.

Il nome RunbookStudio è un nome di lavoro, non una verifica di disponibilità commerciale.

Vincoli principali: meno di 10 utenti, nessun costo aggiuntivo o server da gestire, cattura e annotazioni integrate, progetto modificabile separato dalla pubblicazione, verifica indipendente prima della pubblicazione.

## Sviluppo del campione

Tooling usato: Bun 1.4.4, Rust stable 1.99.1; dipendenze dirette esatte e risoluzioni in `bun.lock`/`Cargo.lock`. Bun è solo tooling, non viene distribuito. Prerequisiti Linux: GTK3 e WebKitGTK 4.1; Windows: Windows 11 con Media Foundation H.264/AAC e API Cloud Files, toolchain Rust MSVC e strumenti di compilazione C++, runtime WebView2 già presente per avviare l’app.

### Ciclo rapido locale

Installare le dipendenze una volta con `bun install --frozen-lockfile` (ripetere se cambia `bun.lock`). Durante le modifiche avviare dalla radice:

```sh
bun run tauri dev -- --locked
```

Lasciare il terminale aperto: Vite aggiorna il frontend senza ricompilare Rust; le modifiche Rust causano ricompilazione e riavvio dell’app. Questa modalità richiede il server di sviluppo: il suo eseguibile non è una copia autonoma da distribuire.

A fine serie, terminare la sessione dev con Ctrl+C e chiudere eventuali altre istanze dell’app prima di generare l’eseguibile con frontend incorporato:

```sh
bun run tauri build --debug --no-bundle -- --locked
```

Su Windows il risultato è `target/debug/runbook-studio.exe`, con `target/debug/fixtures/` adiacente. Avviarlo direttamente; per trasferirlo copiare entrambi. Non serve il server Vite, ma resta necessario WebView2. Build debug per prove, non rilascio ottimizzato o firmato.

Conservare `target/`: Cargo riusa gli artefatti e la compilazione incrementale. Non eseguire `cargo clean` tra le prove. La prima compilazione, i cambi di toolchain/dipendenze e il passaggio fra dev e build autonoma possono richiedere più lavoro; le due modalità non riusano necessariamente tutti gli artefatti. La build autonoma mantiene `svelte-check` e il bundle Vite; non eseguire prima anche `bun run build`, perché Tauri lo richiama già.

### Controlli completi

Il ciclo rapido non sostituisce i test; eseguirli per validare la serie di modifiche, senza ripeterli solo per riaprire l’app:

```sh
bun run test
bun run test:ui --timeout 60000
```

`test:ui` include già la build frontend. Per controllare e compilare soltanto il frontend: `bun run build`.

Nell’ambiente Linux originario i tool richiedevano il prefisso `mise exec bun@1.4.4 rust@stable --`; sul PC Windows sono ora nel PATH. Per il solo smoke Linux nell’ambiente originario: `GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1` (Wayland nativo ha fallito; non è una verifica Windows).

### Bozze ed editor testuale · #10–#13

Nella finestra principale scegliere l’archivio con il dialogo Windows: `progetti/<id>/progetto.json` contiene i sorgenti, `pubblicato/` è riservato alle pubblicazioni. **Nuova guida** crea una bozza incompleta con ID indipendenti dal titolo; modificare metadati, passaggi e blocchi testuali, attendere che **Elenco progetti** sia abilitato, quindi tornare all’elenco e riaprire. Gli avvisi di salvataggio in corso ed errore compaiono per un massimo di cinque secondi, senza uno stato «Salvato» fisso; le protezioni e la possibilità di riprovare restano attive anche dopo la scomparsa dell’avviso. In caso di errore il lavoro resta nell’editor: correggere la causa e usare **Riprova salvataggio**. **Registra video** avvia la cattura dal punto scelto e, dopo finalizzazione riuscita, associa automaticamente il filmato alla destinazione originaria.

Il confine applicativo `runbook_publisher::Archive` espone scelta/apertura archivio, elenco, creazione e apertura; `OpenProject::save` salva la bozza su filesystem reale. Schema **1**: fixture legacy verificate; schema **2**: bozze anche incomplete; schema **3**: aggiunge immagini modificabili (`editedimage`, composizione versione 1) e video con originale privato (`editedvideo`). Gli schemi precedenti restano leggibili senza riscrittura all’apertura; il successivo salvataggio modificato usa schema 3, incrementa la revisione e rimuove la verifica, senza migrazione manuale del JSON. Versioni sconosciute e campi/blocchi non supportati sono rifiutati senza sovrascrittura. Il publisher accetta tutti e tre gli schemi, ma richiede contenuti completi e verifica indipendente della revisione esatta.

Scrittura tramite staging sincronizzato sullo stesso volume e sostituzione atomica: staging interrotto ignorato, ultima copia valida conservata fino alla sostituzione. Cambiamenti esterni rilevati bloccano la sovrascrittura e salvano una copia locale JSON recuperabile nel percorso mostrato nell’errore; niente fusione automatica. Un autore alla volta: non è un coordinatore OneDrive né un confronto-e-sostituzione atomico contro processi concorrenti ostili. Salvare/riaprire non pubblica e non modifica `pubblicato/`. Non cancellare la copia di recupero prima di aver recuperato il lavoro.

Passaggi e blocchi testuali si aggiungono, eliminano e riordinano con pulsanti accessibili; è possibile inserire testo anche tra i blocchi. Titoli e risultati attesi possono restare incompleti. I blocchi testuali hanno ID persistenti facoltativi per compatibilità con i sorgenti precedenti; l’editor li assegna in memoria ai blocchi legacy e li conserva al successivo salvataggio. L’editor Tiptap OSS 3.32.1 conserva grassetto, corsivo, sottotitoli (livelli 2/3), elenchi puntati/numerati, link e tabelle rettangolari semplici, con controlli visuali accessibili; niente font/colori/dimensioni liberi o servizi a pagamento. I testi e il codice inline legacy restano leggibili. Anteprima e pubblicazione usano lo stesso renderer Rust: al confine si rifiutano alberi/attributi estranei, celle unite/ridimensionate e contenuti attivi. Link espliciti soltanto `http://`, `https://` e `mailto:`, senza spazi, controlli o percorsi locali. La licenza MIT Tiptap è inclusa negli asset dell’app in `licenses/tiptap.txt`.

I tre pannelli si ridimensionano con i cursori **Larghezza** (anche da tastiera); passaggi e anteprima si nascondono indipendentemente. L’anteprima automatica usa `OpenProject::preview`, con lo stesso renderer e compositore immagini Rust del publisher, in un iframe senza script né risorse esterne: selezionare un passaggio scorre al punto corrispondente. Non verifica né pubblica; le immagini composte sono incorporate come PNG. **Annulla/Ripristina** conserva solo i contenuti della sessione, inclusi formattazione e metadati: non ripristina revisioni/schema/verifiche precedenti dopo l’autosalvataggio o la pubblicazione. Digitazione adiacente raggruppata entro 500 ms, al massimo 100 punti di annullamento; Ctrl+Z/Ctrl+Shift+Z nell’editor usano la stessa cronologia. Video importabili/tagliabili e registrazione dal blocco disponibili (#19–#20). #9 non è dichiarata completata.

`bun run test:ui --timeout 60000` precompila frontend ed esempi Cargo, avvia **preview di produzione** (porta 1420 libera) ed esegue Svelte in Edge headless installato (`msedge`): niente server dev/HMR o registry Cargo locale nel repository. Installazione Edge per CI: `./node_modules/.bin/playwright install msedge`. I test UI ordinari simulano solo IPC Tauri; gli esempi pubblicano su filesystem reale e il lettore apre gli artefatti offline. I test Rust usano cartelle temporanee reali per ciclo autore, compatibilità, errori e preservazione. Prova nativa controllata separata, prerequisiti, comandi ed esiti: [validazione #22](docs/VALIDAZIONE-AUTONOMA-22.md).

### Immagini private e composizione · #18

**Modifica immagine** apre oggetti indipendenti freccia/rettangolo/testo, selezionabili nell’elenco e modificabili da tastiera con coordinate dell’originale. Click sulla superficie scalata o frecce della tastiera posizionano l’oggetto selezionato. **Direzione freccia** sceglie su/giù/sinistra/destra o una delle quattro diagonali; larghezza e altezza regolano la pendenza delle diagonali. La direzione persiste con l’oggetto; le frecce precedenti senza direzione restano orientate in basso a destra. Stile fisso rosso, tratto 3px e testo 20px con font della piattaforma; niente impaginazione libera. Ritaglio e oscuramenti rettangolari usano gli stessi pixel originali, senza riscrivere le coordinate. **Applica immagine** salva le modifiche nell’editor e nella cronologia Annulla/Ripristina; **Annulla modifica immagine** scarta soltanto le modifiche non applicate. Riaprendo il progetto gli oggetti restano separati. Sostituire una cattura modificata richiede conferma e rimuove gli edit dal blocco, senza cancellare il vecchio materiale.

`editedimage` conserva percorso originale, descrizione e `edit`: `version: 1`, oggetti con ID/tipo/coordinate intere/testo e direzione facoltativa solo per le frecce, percorso del livello PNG privato, ritaglio facoltativo e oscuramenti. La UI rasterizza soltanto le annotazioni su Canvas trasparente; i nomi dei livelli sono generati dal backend e append-only. Originali, oggetti e livelli **restano privati nel progetto**: condividere il progetto, inclusi recuperi e verifiche, espone gli originali sensibili. Non condividerlo come pubblicazione oscurata.

Rust decodifica originale e livello con limiti (64 MiB compressi e RGBA decodificati, 16384 pixel per lato), rifiuta APNG anche con controlli tardivi, geometrie non valide e livelli di dimensioni diverse. Compone, ritaglia e applica coperture nere opache per ultime, senza antialias. Anteprima e pubblicazione usano gli stessi byte PNG RGB ricodificati: niente alpha nascosto, metadati, payload finale, originali o livelli reversibili. Anche le immagini legacy non modificate vengono ripubblicate pulite; i sorgenti non cambiano. Ogni blocco ha un nome pubblico distinto (`immagine-<passaggio>-<blocco>.png`), anche condividendo l’originale. Verifica/riprova confrontano **tutti gli input privati grezzi**, non gli output; recupero e remapping includono anche i livelli. Gli artefatti sono rigenerati dagli input catturati e validati, mai da HTML o raster precalcolati dello snapshot.

### Video importati e taglio non distruttivo · #19

**Importa video** apre il selettore file nel punto scelto del passaggio. Supporto esplicito: contenitore MP4 (brand `isom`, `iso2`, `mp41`, `mp42`, `avc1`), video H.264, audio AAC facoltativo, decodificabili dallo stack Windows installato; non AVI, MOV, WebM o codec universali. Massimo **64 MiB per file codificato**, anche per l’output normalizzato; **nessun limite di durata** aggiunto. Il file esterno può essere rimosso dopo l’importazione riuscita.

Il backend legge i byte una volta, controlla contenitore e codec e usa `runbook_recorder::inspect/trim` (Windows MediaClip/MediaTranscoder) su una copia privata dei byte catturati. Il filmato selezionato è una nuova copia MP4 normalizzata, non un file arbitrario rinominato. Originale byte per byte e risultati precedenti restano append-only nel progetto per annulla/ripristina e recupero. La validazione completa richiede transcodifica e spazio temporaneo: importazione, anteprima e verifica possono essere lente su filmati lunghi. Accettazione/recupero dei flussi danneggiati dipendono anche dal decoder Windows; il lettore segnala gli errori di riproduzione.

Compilare **Descrizione video**, riprodurre coi controlli standard e impostare **Inizio/Fine video (secondi)**, riferiti sempre all’originale, quindi **Applica taglio**. Intervalli invalidi non sostituiscono materiali. Ogni contenuto applicato entra in Annulla/Ripristina e invalida la verifica; riapertura conserva descrizione, originale e intervallo. `editedvideo` contiene `path` selezionato, `original` privato, `alt`, `start_ms`, `end_ms`. Snapshot di verifica/riprova e recupero includono entrambi i percorsi; soltanto il selezionato entra nella pubblicazione locale. Non condividere i sorgenti come se fossero un video tagliato: originali privati e tagli inutilizzati possono contenere dati sensibili. Player e anteprima ricevono solo media posseduti e validati via IPC/data URL, senza protocollo filesystem generico. Le istruzioni essenziali devono restare anche nel testo; la descrizione non sostituisce sottotitoli del parlato.

Test: `publisher/tests/videos.rs` usa MP4 reali, filesystem temporaneo, rimozione dell’esterno, durata del taglio, preservazione byte per byte, errori, verifica/riprova, annulla e recupero. Edge testa importazione/player/intervalli/riordino/riapertura con solo IPC simulato; `video_sample` esercita il ciclo autore reale e la riproduzione del taglio pubblicato offline. La cattura dal blocco (#20), altri formati, sottotitoli automatici e prove hardware/RDP non fanno parte di #19.

### Registrazione dal blocco e recupero · #20

**Registra video prima/dopo…** conserva destinazione e revisione originarie: selezione UI successiva non può deviare il filmato. Barra, pausa/ripresa e annotazioni usano il registratore nativo; senza microfono il video-only usa Media Foundation Sink Writer (l’encoder upstream con audio disabilitato non finalizzava). Non viene registrato audio fittizio o ambientale. Il percorso con microfono resta separato.

**Termina e salva** attende encoder, ricevuta durevole e associazione. Un errore nella ricevuta mantiene la conferma nativa in memoria e permette di riprovare Stop senza ricatturare; la chiusura resta protetta finché la ricevuta non è salvata. Dopo riavvio un file senza conferma non viene promosso solo perché decodificabile. Associazione fallita/annullamento conservano i file nei dati locali dell’app, `registrazioni/sessione-*`; **Recupero registrazioni** riprova soltanto la destinazione immutabile.

La cattura non ha un limite arbitrario di durata/dimensione. Se supera il limite d’importazione di 64 MiB, scegliere esplicitamente inizio/fine nel registratore o nel recupero e usare **Taglia e associa**: il taglio nativo limitato diventa la sorgente del progetto, associata automaticamente. La registrazione integrale rimane **privata fuori dal progetto nel percorso mostrato**, mai sovrascritta o eliminata. Un intervallo ancora troppo grande fallisce conservando il filmato; nessun taglio silenzioso.

### Verifica e pubblicazione del progetto · #21

Sotto l’editor sono disponibili **Pubblica** e **Pulisci versioni precedenti**. **Pubblica** apre la finestra di verifica, pubblicazione e ritiro. Dopo la prova indipendente, compilare **Verificatore** e **Data verifica** e premere **Conferma verifica e pubblica**: il clic attesta la prova, senza checkbox separata. La finestra contiene solo i due campi e i pulsanti **Conferma verifica e pubblica** e **Ritira guida**; si chiude con Esc o clic all’esterno, salvo durante un’operazione. Gli impedimenti sono disponibili nel tooltip del pulsante di conferma; gli errori operativi compaiono nell’editor dopo la chiusura della finestra. **Conferma verifica e pubblica** registra la verifica e pubblica direttamente in `pubblicato/catalogo/`, inizialmente assente, attraverso la transazione del publisher esistente. Il verificatore deve differire da **tutti** gli autori; può coincidere con il responsabile della manutenzione. Identità dichiarative, nessun login.

`OpenProject::readiness`, `confirm_and_publish`, `publication_status` e `retry_publication` sono il confine applicativo. Una copia privata persistente del JSON esatto e delle risorse referenziate viene conservata prima di registrare la verifica. La riprova richiede corrispondenza byte per byte con sorgenti e risorse correnti, rifiuta collegamenti filesystem pericolosi e rigenera gli artefatti con il renderer canonico: non pubblica HTML/script letti da sidecar. Le verifiche legacy senza copia vincolata richiedono una nuova conferma. Le copie private non sono una cronologia né materiale da condividere; possono contenere originali sensibili.

Durante la pubblicazione editor, annulla/ripristina e navigazione sono bloccati; anche il backend rifiuta operazioni sovrapposte sull’archivio. Un errore di destinazione conserva la verifica valida e l’ultima pubblicazione: riaprire **Pubblica** e usare **Conferma verifica e pubblica**, mantenendo verificatore e data, per riprovare anche dopo riapertura del progetto. Qualunque modifica successiva è subito una bozza, invalida la verifica al salvataggio e non cambia la pubblicazione precedente. La conferma non cancella la cronologia dei contenuti della sessione. **Pulisci versioni precedenti** richiede conferma e riusa le protezioni esistenti della corrente.

Il successo locale **non** attesta la sincronizzazione OneDrive: trasferire il catalogo completo. Accesso esclusivo locale, non coordinamento tra processi o protezione da sostituzioni ostili simultanee del filesystem. Le immagini PNG statiche sono importabili, incollabili, catturabili e modificabili; i video MP4 H.264 sono importabili e tagliabili (#19); registrazione dal blocco disponibile (#20). **Ritira guida** richiede conferma esplicita: rimuove la guida dal catalogo operativo e dalla ricerca, sostituisce la destinazione stabile con un avviso e conserva sorgenti, verifica e tutte le versioni/risorse. Riferimenti entranti da altre guide ancora pubblicate bloccano il ritiro, indicando gli ID coinvolti; i riferimenti a destinazioni ritirate o incomplete bloccano una nuova conferma. Dopo riapertura, **Conferma verifica e pubblica** ripubblica la revisione ancora verificata mantenendo verificatore e data; una bozza modificata richiede una nuova prova e conferma. Nessuna revoca delle copie offline.

Il ritiro riusa journal locale, sostituzione dei controlli e rollback del publisher. Un ritiro interrotto viene annullato alla riapertura dell’archivio, ripristinando l’ultimo catalogo operativo valido; controlli modificati esternamente sospendono il recupero senza sovrascrittura. Cataloghi/journal precedenti restano leggibili; il flag facoltativo di ritiro non compare nelle guide attive. La ripubblicazione riusa il recupero esistente. Non è l’UX di recupero dei conflitti sorgente del ticket #12.

### Catalogo campione

Il pulsante **Pubblica catalogo campione**, disponibile negli strumenti campione (`?view=sample`), non accetta percorsi o comandi: pubblica prima `fixtures/sample`, poi `fixtures/linked-sample` nello stesso catalogo nei dati locali dell’app, `pubblicazioni/catalogo/`, recuperando prima eventuali aggiornamenti interrotti. Mostra il percorso soltanto dopo il successo di entrambe; le due pubblicazioni non sono una transazione unica. Solo dopo il successo propone di conservare o eliminare esplicitamente le precedenti versioni. Senza conferma non cancella nulla; i vecchi cataloghi `campione-*` restano intatti. Aprire `catalogo/index.html` nel browser e trasferire sempre tutta `catalogo/`. Una guida isolata con i propri allegati resta leggibile, ma i riferimenti interguida richiedono il catalogo completo. Attribuzioni delle fixture fittizie e dichiarative: [media e schema](fixtures/sample/README.md), [seconda guida e riferimenti](fixtures/linked-sample/README.md).

I test Rust del catalogo richiedono Bun nel PATH per eseguire gli script degli artefatti generati; Bun non serve ai lettori distribuiti.

Smoke del solo publisher, senza desktop (stampa il file in una nuova cartella temporanea conservata):

```sh
cargo run --locked -p runbook-publisher --example publish_sample
```

### Build Windows senza toolchain locale

Il workflow manuale GitHub Actions **Windows sample** (`.github/workflows/windows-sample.yml`) installa Edge, controlla Media Foundation e Cloud Files (`cldapi.dll`), esegue test Bun/Rust/UI con artefatti diagnostici e build debug MSVC su Windows Server 2022, con Bun 1.4.4, Rust 1.99.1 e lockfile congelati. Se necessario abilita il ruolo Server Media Foundation; un riavvio richiesto o un runtime assente blocca esplicitamente il job. Il runner non esegue i test di cattura desktop ignorati. Non richiede segreti; usa il runner GitHub e consuma la quota Actions del repository.

Da GitHub: **Actions → Windows sample → Run workflow**. Al termine scaricare l’artefatto `runbook-studio-windows-x64-debug` ed estrarre tutto lo ZIP in una nuova cartella locale: `runbook-studio.exe` deve restare accanto a `fixtures/`. Avviare senza Bun/Cargo, con WebView2 già presente. È una build debug non firmata, non un installer o un rilascio certificato; non aggirare eventuali blocchi aziendali o SmartScreen.

Il runner non sostituisce il collaudo sul PC reale di avvio, lettura Edge offline e cattura Windows/RDP. Gli artefatti vengono conservati per 7 giorni.

### Provare la registrazione · #5–#7

1. Avviare `bun run tauri dev` oppure la build portabile Windows con `fixtures/` adiacente. WebView2 deve già essere disponibile; nessun download automatico.
2. Preparare un’applicazione con dati non riservati. Selezionare il monitor e, facoltativamente, un’area in **pixel fisici relativi al monitor**; larghezza/altezza pari per H.264. Il monitor registra anche notifiche e finestre sovrapposte.
3. Attivare il microfono solo se necessario; premere **Avvia registrazione**. La finestra principale si nasconde e rimane la barra flottante. Usare **Rettangolo**, **Freccia**, **Posiziona testo**, cancellazione; **Esc** restituisce l’input all’applicazione.
4. Provare **Pausa**, **Riprendi**, quindi **Termina e salva** (non la X). Aprire manualmente il percorso MP4 mostrato nell’app con Edge o un lettore compatibile; verificare area, annotazioni, assenza della barra, durata e audio.
5. Indicare l’intervallo da conservare in secondi e premere **Salva taglio**. L’originale resta sul disco; il nuovo percorso compare soltanto dopo il successo. Registrazioni nei dati locali dell’app, `registrazioni/sessione-*`; gli errori conservano gli eventuali file `.incomplete.mp4`, **non** li certificano come riusciti.

La conferma delle prove vale per il PC collaudato, non certifica altre configurazioni monitor/DPI o client RDP. Nessun audio di sistema, webcam, montaggio avanzato o importazione dei filmati nelle fixture del publisher.

### Catalogo e destinazioni stabili · #3

`runbook_publisher::publish_to_catalog(progetto, catalogo)` aggiorna un catalogo riconosciuto dal publisher oppure ne crea uno nuovo. I collegamenti pubblici usano `guides/<id>/index.html`, che porta all’inizio della versione corrente in `versions/`. Pubblicare nuovamente la destinazione aggiorna il percorso senza riscrivere la guida chiamante; i titoli non cambiano gli ID. Le versioni precedenti restano conservate, ma non compaiono come guide operative nel catalogo.

Il catalogo incorpora titolo/tag in HTML, con ricerca JavaScript classica locale: nessun server, fetch JSON o caricamento modulare. I blocchi `stepref` e `guideref` ammettono soltanto ID validi, non URL arbitrari. Indice, percorsi alternativi e checklist non nascondono istruzioni; la checklist è temporanea, senza storico salvato. La validità dei riferimenti non certifica la coerenza delle istruzioni tra guide.

L’API `publish` resta disponibile per la pubblicazione singola in una cartella nuova; i riferimenti interguida richiedono `publish_to_catalog`. Non modificare manualmente i file del catalogo gestito. Accesso esclusivo richiesto, nessuna garanzia di atomicità multi-file/OneDrive. Per #4, `recover_catalog(catalogo)` recupera gli aggiornamenti interrotti tramite informazioni locali e `cleanup_previous(catalogo, id_guida, confirmed)` richiede consenso esplicito per eliminare le precedenti pubblicazioni riconosciute. Il rifiuto le conserva fuori dall’elenco operativo. Un errore di pulizia viene segnalato senza invalidare la corrente. Ritiro soltanto manuale dal progetto aperto; nessun ritiro automatico o cancellazione dei sorgenti. La pulizia delle versioni richiede sempre conferma. Il recupero richiede lo stesso profilo locale e percorso del catalogo: non spostarlo durante un aggiornamento interrotto e non cancellare i dati locali di recupero.

### Limiti di sicurezza e distribuzione della pubblicazione singola · #2

- Il publisher rifiuta destinazioni esistenti, sorgenti sovrapposti, traversal, symlink/junction e reparse tag sconosciuti. Accetta soltanto la famiglia Microsoft CLOUD conosciuta e file pronti secondo Cloud Files; directory antenate parziali non bloccano figli residenti. File parziali/non pronti restano rifiutati; nessuna idratazione automatica. Niente sovrascritture o cancellazioni. Richiede accesso esclusivo alle cartelle: non protegge da sostituzioni ostili concorrenti del filesystem da altri processi dello stesso utente.
- Valida prima di creare la destinazione, prepara in una directory temporanea locale e confronta byte per byte la copia finale; `index.html` è copiato per ultimo. Usare una directory temporanea di sistema non sincronizzata. Un errore I/O successivo alla creazione può lasciare una cartella incompleta, ma non viene dichiarato successo. Nessun recupero transazionale o pulizia automatica in questo ticket.
- Immagini PNG statiche validate e ricodificate con decoder reale; JPEG, SVG e APNG non supportati. Video MP4 H.264/AAC validati dal media stack Windows e normalizzati all’importazione (#19), non mediante confronto con la fixture. Script/CSS locali, nessun fetch JSON, dipendenza Internet, esecuzione di comandi o accesso filesystem/shell generico dall’interfaccia. Copia negli appunti con testo selezionabile e Ctrl+C come fallback; immagine ingrandibile con collegamento soltanto al risultato composto.
- La build portabile comprende **eseguibile e cartella `fixtures/` adiacente**, non soltanto l’eseguibile. Nessun installer generato; configurazione WebView2 `skip`, con controllo e messaggio nativo prima della creazione della finestra su Windows. Non è stato eseguito alcun installer/runtime download dell’app. Distribuzione Windows, policy, licenze transitive e codec restano da verificare prima del rilascio.
