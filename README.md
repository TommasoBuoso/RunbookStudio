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

Disponibili: base desktop Windows, due guide HTML con catalogo e ricerca offline, collegamenti stabili, ripubblicazione recuperabile e pulizia confermata. Registrazione nativa di monitor/area con barra esclusa, annotazioni, microfono facoltativo, pausa/ripresa e taglio conservativo. Nessun editor completo; le milestone successive richiedono nuova autorizzazione.

Il nome RunbookStudio è un nome di lavoro, non una verifica di disponibilità commerciale.

Vincoli principali: meno di 10 utenti, nessun costo aggiuntivo o server da gestire, cattura e annotazioni integrate, progetto modificabile separato dalla pubblicazione, verifica indipendente prima della pubblicazione.

## Sviluppo del campione

Tooling usato: Bun 1.4.4, Rust stable 1.99.1; dipendenze dirette esatte e risoluzioni in `bun.lock`/`Cargo.lock`. Bun è solo tooling, non viene distribuito. Prerequisiti Linux: GTK3 e WebKitGTK 4.1; Windows: toolchain Rust MSVC e strumenti di compilazione C++, runtime WebView2 già presente per avviare l’app.

```sh
bun install --frozen-lockfile
bun run test
bun run build
bun run tauri dev
bun run tauri build --debug --no-bundle
```

Nell’ambiente Linux originario i tool richiedevano il prefisso `mise exec bun@1.4.4 rust@stable --`; sul PC Windows sono ora nel PATH. Per il solo smoke Linux nell’ambiente originario: `GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1` (Wayland nativo ha fallito; non è una verifica Windows).

Il pulsante **Pubblica catalogo campione** non accetta percorsi o comandi: pubblica prima `fixtures/sample`, poi `fixtures/linked-sample` nello stesso catalogo nei dati locali dell’app, `pubblicazioni/catalogo/`, recuperando prima eventuali aggiornamenti interrotti. Mostra il percorso soltanto dopo il successo di entrambe; le due pubblicazioni non sono una transazione unica. Solo dopo il successo propone di conservare o eliminare esplicitamente le precedenti versioni. Senza conferma non cancella nulla; i vecchi cataloghi `campione-*` restano intatti. Aprire `catalogo/index.html` nel browser e trasferire sempre tutta `catalogo/`. Una guida isolata con i propri allegati resta leggibile, ma i riferimenti interguida richiedono il catalogo completo. Attribuzioni delle fixture fittizie e dichiarative: [media e schema](fixtures/sample/README.md), [seconda guida e riferimenti](fixtures/linked-sample/README.md).

I test Rust del catalogo richiedono Bun nel PATH per eseguire gli script degli artefatti generati; Bun non serve ai lettori distribuiti.

Smoke del solo publisher, senza desktop (stampa il file in una nuova cartella temporanea conservata):

```sh
cargo run --locked -p runbook-publisher --example publish_sample
```

### Build Windows senza toolchain locale

Il workflow manuale GitHub Actions **Windows sample** (`.github/workflows/windows-sample.yml`) esegue i test publisher e la build debug MSVC su Windows Server 2022, con Bun 1.4.4, Rust 1.99.1 e lockfile congelati. Non richiede segreti; usa il runner GitHub e consuma la quota Actions del repository.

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

L’API `publish` resta disponibile per la pubblicazione singola in una cartella nuova; i riferimenti interguida richiedono `publish_to_catalog`. Non modificare manualmente i file del catalogo gestito. Accesso esclusivo richiesto, nessuna garanzia di atomicità multi-file/OneDrive. Per #4, `recover_catalog(catalogo)` recupera gli aggiornamenti interrotti tramite informazioni locali e `cleanup_previous(catalogo, id_guida, confirmed)` richiede consenso esplicito per eliminare le precedenti pubblicazioni riconosciute. Il rifiuto le conserva fuori dall’elenco operativo. Un errore di pulizia viene segnalato senza invalidare la corrente. Nessun ritiro o eliminazione automatica delle versioni. Il recupero richiede lo stesso profilo locale e percorso del catalogo: non spostarlo durante un aggiornamento interrotto e non cancellare i dati locali di recupero.

### Limiti di sicurezza e distribuzione della pubblicazione singola · #2

- Il publisher rifiuta destinazioni esistenti, sorgenti sovrapposti, traversal, symlink e reparse point; niente sovrascritture o cancellazioni. Richiede accesso esclusivo alle cartelle: non protegge da sostituzioni ostili concorrenti del filesystem da altri processi dello stesso utente.
- Valida prima di creare la destinazione, prepara in una directory temporanea locale e confronta byte per byte la copia finale; `index.html` è copiato per ultimo. Usare una directory temporanea di sistema non sincronizzata. Un errore I/O successivo alla creazione può lasciare una cartella incompleta, ma non viene dichiarato successo. Nessun recupero transazionale o pulizia automatica in questo ticket.
- Media limitati ai due allegati campione inclusi: confronto completo dei byte con PNG/MP4 incorporati nella build, non solo delle intestazioni. Altri media, anche PNG/MP4 validi, sono rifiutati esplicitamente: nessuna importazione generale o decoder di playback implementato. Script/CSS locali, nessun fetch JSON, dipendenza Internet, esecuzione di comandi o accesso filesystem/shell generico dall’interfaccia. Copia negli appunti con testo selezionabile e Ctrl+C come fallback; immagine ingrandibile con collegamento al file originale.
- La build portabile comprende **eseguibile e cartella `fixtures/` adiacente**, non soltanto l’eseguibile. Nessun installer generato; configurazione WebView2 `skip`, con controllo e messaggio nativo prima della creazione della finestra su Windows. Non è stato eseguito alcun installer/runtime download dell’app. Distribuzione Windows, policy, licenze transitive e codec restano da verificare prima del rilascio.
