# Verifica milestone 1 — solo ticket #2

Stato: **ticket #2 chiuso su richiesta dell’utente, con prove residue dichiarate completate con successo dall’utente**. Build/test Windows CI e avvio/pubblicazione sul PC Windows 11 verificati dall’agente come descritto sotto; esiti delle prove manuali riferiti dall’utente, senza nuovi log o dettagli per singola prova. Commit/push autorizzati per workflow CI, istruzioni, correzione del test Windows e resoconto finale. Issue #2 chiusa come completata con commento che distingue evidenze dell’agente e conferma dell’utente. Rimossa la dipendenza bloccante di #3/#5 da #2; nessun lavoro avviato sui dipendenti. Review indipendente eseguita sui due assi: Standards, due rilievi P2 corretti e ricontrollati senza rilievi residui; Spec, nessuna violazione del ticket #2, con accettazione Windows/Edge allora pendente, successivamente confermata dall’utente come sotto. Il coordinatore ha rieseguito 9/9 test, fmt check, clippy e build desktop Linux dopo le correzioni.

## Implementato

- Rust: `runbook_publisher::publish(progetto, destinazione)` → HTML, JS/CSS classici locali, PNG, MP4 e manifesto; destinazione nuova e separata, nessuna sostituzione o cancellazione.
- Fixture JSON formato 1/revisione 1: ID stabili, autori/manutentore/verificatore dichiarativi, verifica indipendente sulla revisione esatta. Attribuzioni fittizie, **non** una prova reale di un collega. Test respingono dati incompleti/incoerenti, HTML/mark non ammessi, percorsi estranei e symlink.
- Testo strutturato Tiptap minimo, non HTML arbitrario. Istruzioni/risultati attesi testuali, indice, percorso alternativo, checklist effimera, immagine apribile a dimensione naturale, video locale, copia e selezione manuale. Nessuna esecuzione dei comandi.
- Desktop Tauri/Svelte/TS/Vite: unico comando `publish_sample`, senza parametri filesystem/shell; pubblica la fixture inclusa nei dati locali dell’app. UI distingue errore/successo. Bun solo tooling. WebView2 esistente, modalità installer `skip`, controllo e messaggio nativo Windows prima della finestra.

Non implementati: editor, registrazione, seconda guida/catalogo, destinazioni stabili, aggiornamento/pulizia/recupero delle pubblicazioni. Sono lavoro successivo, non capacità dimostrate dal campione.

## Ambiente e comandi effettivamente eseguiti

Linux, GTK 3.24.52, WebKitGTK 2.52.6; Bun 1.4.4; Rust 1.99.1 stable. Tool installati esternamente tramite mise, non nel PATH ordinario. Dipendenze dirette esatte; `bun.lock` e `Cargo.lock` inclusi. Nei comandi seguenti `mise exec bun@1.4.4 rust@stable --` abilita entrambi i tool; per i comandi Cargo è stato usato anche `mise exec rust@stable --`.

| Comando / prova | Esito reale |
| --- | --- |
| `cargo test -p runbook-publisher` — slice 1 | RED: `Publication not implemented`; GREEN: 1 test. Log `/tmp/runbook-{red,green}1.log`. |
| stesso comando — slice 2 | RED: manca `href="#leggi"`; GREEN: 2 test (media e reader locali). Log `/tmp/runbook-{red,green}2.log`. |
| stesso comando — slice 3 | RED: accettato `schema_version=2`; GREEN: 3 test, incluso elenco di input incoerenti/ostili. Log `/tmp/runbook-{red,green}3.log`. |
| stesso comando — slice 4 | RED: media mancanti lasciano destinazione, symlink accettato e output nei sorgenti accettato; GREEN: 7 test. Log `/tmp/runbook-{red,green}4.log`. |
| `cargo test --locked -p runbook-publisher` | **PASS prima della review: 7 test**, nessun mock. Confronto byte prima/dopo di JSON e allegati; output precedente e file estranei preservati. `/tmp/runbook-final-tests.log`. |
| `bun install --frozen-lockfile` | PASS: 49 installazioni controllate, nessuna modifica. |
| `bun run build` | PASS: svelte-check 0 errori/0 warning, Vite 112 moduli. `/tmp/runbook-frontend.log`. |
| `bun run tauri build --debug --no-bundle` | Primo tentativo fallito per icona mancante; aggiunte icone PNG/ICO. Build Linux successive PASS; eseguibile `target/debug/runbook-studio` e `target/debug/fixtures/sample/`. Ultimo log `/tmp/runbook-final-build.log`. |
| `cargo clippy --locked --workspace --all-targets -- -D warnings` | PASS Linux, `/tmp/runbook-clippy.log`. Eseguito prima dell’ultima piccola correzione del controllo dei prefissi Windows; la suite publisher finale è successiva a tale correzione. |
| `cargo fmt --all` | Eseguito; nessuna formattazione dei documenti utente. |
| `cargo run --locked -p runbook-publisher --example publish_sample` | PASS: `/tmp/runbook-sample-eLAnEQ/guida/index.html`. `/tmp/runbook-sample-{path,build}.log`. |
| `ffprobe -v error -show_entries stream=codec_name,width,height,pix_fmt -show_entries format=duration -of json fixtures/sample/risorse/esempio.mp4` | PASS: H.264, 640×360, yuv420p, 2.000000 s, senza audio. Non prova la riproduzione in Edge. |
| `timeout 25s chromium --headless --no-sandbox --disable-gpu --dump-dom file:///tmp/runbook-sample-eLAnEQ/guida/index.html` | Exit 0; DOM della guida presente, stderr vuoto. `/tmp/runbook-chromium-dom.html`, `/tmp/runbook-chromium.log`. Solo smoke file locale: non prova offline di rete, interazioni, playback o Edge. |
| `timeout 12s target/debug/runbook-studio` | FAIL: GDK Wayland protocol error, exit 1. `/tmp/runbook-launch.log`. |
| `timeout 12s env GDK_BACKEND=x11 target/debug/runbook-studio` | Processo rimasto attivo fino al timeout (124), ma warning GBM. `/tmp/runbook-launch-x11.log`. |
| `timeout 10s env GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 target/debug/runbook-studio` | Processo rimasto attivo fino al timeout (124), stderr vuoto. `/tmp/runbook-launch-software.log`. Non verificati visivamente rendering o clic nell’app. |
| confronto `git diff` dei tre documenti protetti con `/tmp/runbook-existing-docs.patch` tramite `cmp` | PASS (0): modifiche preesistenti in `GLOSSARY.md`, `docs/NEXT-STEPS.md`, `docs/PROGETTAZIONE-TECNICA.md` preservate esattamente. |

I log `/tmp` sono evidenze locali non versionate, non una CI o un collaudo hardware. L’ultima correzione statica dei prefissi drive/UNC Windows è compilata dalla suite Linux ma il ramo Windows non è stato compilato/eseguito.

## Correzioni dopo review indipendente — solo #2

1. **P2, media troncati accettati:** il controllo delle sole intestazioni poteva dichiarare riuscita la pubblicazione di un PNG di 8 byte o MP4 `ftyp` di 12 byte non riproducibili. Regressione al seam pubblico inizialmente RED per entrambi (`[false, false]` contro `[true, true]`), poi GREEN con confronto completo contro `include_bytes!` dei due asset campione secondo il tipo del blocco. Errore esplicito per ogni altro contenuto. Nessun decoder, parser di formato, importazione generale o nuova dipendenza. Si accettano **solo i media campione esatti**, non PNG/MP4 arbitrari; la riproduzione resta responsabilità del browser e non è ancora provata su Edge.
2. **P2, mancava prova di errore filesystem tardivo:** aggiunto test reale Linux al medesimo seam, senza mock, shell, fault injection o API di prodotto aggiuntive. Prepara sorgenti e precedente pubblicazione in percorsi brevi; un nuovo percorso assoluto di 4090 byte consente di riservare la destinazione ma supera `PATH_MAX=4096` creando `risorse/`, causando `ENAMETOOLONG` (36). Verificati `Err`, destinazione incompleta conservata senza indice, e byte invariati di tutti i sorgenti e artefatti della pubblicazione precedente. Questo test passava già con la gestione errori esistente: la correzione è la copertura mancante, senza modificare il flusso produttivo. Non simula ogni possibile errore di copia o crash.

Comandi rieseguiti dopo le correzioni (stessi prefissi mise indicati sopra):

| Comando | Esito |
| --- | --- |
| `cargo test --locked -p runbook-publisher`, prima della correzione | RED: regressione media fallisce per entrambi i tipi; test filesystem già PASS. `/tmp/runbook-review-red.log`. |
| `cargo fmt --all` | Eseguito. |
| `cargo test --locked -p runbook-publisher`, dopo la correzione | **PASS finale: 9 test**, inclusi entrambi i nuovi test. `/tmp/runbook-review-green.log`. |
| `cargo clippy --locked --workspace --all-targets -- -D warnings` | PASS sulla versione corretta. `/tmp/runbook-review-clippy.log`. |
| `bun run tauri build --debug --no-bundle` | PASS Linux, incluso svelte-check (0 errori/0 warning) e Vite. `/tmp/runbook-review-build.log`. |

Nessun comando shell aggiunto al prodotto, nessuna modifica a lockfile o documenti utente protetti. Nessuna nuova prova Windows/Edge o verifica dei ticket dipendenti.

## Tentativo Windows — 2026-10-27

**BLOCCATO dai prerequisiti di build, non da un errore del prodotto.** Nessuna prova funzionale Windows/Edge completata. Modificato solo questo resoconto; nessun commit/push/merge o intervento sulle issue.

| Verifica / comando | Esito reale |
| --- | --- |
| Sistema e architettura, PowerShell `Get-CimInstance Win32_OperatingSystem` e `PROCESSOR_ARCHITECTURE` | Windows 11 Enterprise, 10.0.22631, 64 bit; processo AMD64. |
| Versioni dei file eseguibili installati | Edge **156.0.4314.42**; WebView2 **155.0.4283.62**. Presenza su disco, non prova di avvio del runtime nell’app. |
| Policy Edge HKLM/HKCU, sola lettura | Policy aziendali presenti: fra le altre SmartScreen abilitato, override degli avvisi impedito, restrizioni download ed estensione forzata. Nessuna chiave EdgeUpdate nei due percorsi esaminati. Non verificati `edge://policy`, policy effettive complete o compatibilità applicativa. |
| Disponibilità tool | `bun`, `cargo`, `rustup`, `cl` non risolti nel PATH; assenti le directory utente standard `.bun/bin`, `.cargo/bin` e gli shim mise locali. `vswhere.exe` assente nel percorso standard: toolchain MSVC non verificata, non dichiarata assente dal sistema. |
| `bun install --frozen-lockfile` | **BLOCCATO**, exit 127: `bun: command not found`. Nessuna dipendenza installata. |
| `cargo test --locked -p runbook-publisher` | **BLOCCATO**, exit 127: `cargo: command not found`. Nessun test Rust eseguito su Windows. |
| `bun run tauri build --debug --no-bundle` | **BLOCCATO**, exit 127: `bun: command not found`. Nessuna compilazione Windows eseguita. |
| Artefatti locali | Assenti `target/debug/runbook-studio.exe` e `dist/index.html`; impossibile distribuire/avviare il campione o aprire la guida pubblicata. |
| SHA-256 fixture | Rilevati gli hash di JSON, README e media nel log degli artefatti; nessuna pubblicazione eseguita, quindi non costituiscono un confronto prima/dopo pubblicazione. |
| Rete / OneDrive | Wi-Fi attivo; cartella OneDrive presente. Rete non disattivata, nessuna copia o modifica in OneDrive; sincronizzazione e disponibilità offline non verificate. |

Evidenze locali non versionate in `%LOCALAPPDATA%/Temp/`: `runbook-windows-environment.log` (inventario e policy), `runbook-windows-build.log` (tre comandi ed exit code), `runbook-windows-artifacts.log` (versioni, hash e assenza artefatti). L’inventario completo delle policy resta locale, senza riportare nel repository gli indirizzi aziendali.

Per riprendere: rendere disponibili Bun 1.4.4, Rust con target `x86_64-pc-windows-msvc` e tool di compilazione MSVC/Windows SDK autorizzati; poi rieseguire i tre comandi. Nessuna installazione di toolchain, modifica di policy o rimozione di WebView2 effettuata. La prova senza WebView2 richiede un ambiente separato sicuro; le prove interattive/offline e OneDrive restano pendenti.

### Prerequisiti installati dopo il blocco — 2026-10-27

Su autorizzazione dell’utente, installati tramite WinGet (hash degli installer verificati, tutti exit 0): Bun **1.4.4**, Rustup **1.29.1** con Rust/Cargo **1.99.1 stable**, Visual Studio Build Tools 2022 **17.14.42** con workload C++ e componenti raccomandati. Verificati `bun --version`, `cargo --version`, `rustc -vV` (host `x86_64-pc-windows-msvc`) e toolchain attiva. `vswhere` conferma installazione completa e avviabile con strumenti VC x86/x64, senza riavvio richiesto; presente Windows SDK **10.0.26100.0**. PATH persistente aggiornato dagli installer; verifica eseguita ricaricando PATH macchina/utente nel processo PowerShell.

Log locali in `%LOCALAPPDATA%/Temp/runbook-install-{bun,rust,msvc}.log` e `runbook-install-verification.log`. Nessuna modifica alle policy o a WebView2. Il blocco iniziale di disponibilità dei tool è rimosso; installazione dipendenze di progetto, test, build e prove funzionali della checklist **non ancora rieseguiti**. Le evidenze del tentativo precedente restano storiche.

### Riesecuzione dopo riavvio terminale — 2026-10-27

PATH ordinario funzionante: Bun 1.4.4 e Cargo 1.99.1 risolti senza modifiche di ambiente nel comando.

| Comando / verifica | Esito reale |
| --- | --- |
| `bun install --frozen-lockfile` | **PASS**, 49 pacchetti installati, nessuna modifica versionata ai lockfile. |
| `cargo test --locked -p runbook-publisher` | **BLOCCATO**, exit 101, prima della compilazione: impossibile scaricare `config.json` del registro crates.io, dipendenza `serde`. Schannel restituisce `CRYPT_E_NO_REVOCATION_CHECK (0x80092012)`: impossibile verificare la revoca del certificato. Nessun test eseguito. |
| `bun run tauri build --debug --no-bundle` | **FAIL**, exit 1: frontend PASS (svelte-check 0 errori/0 warning, Vite 112 moduli); fase Cargo bloccata dallo stesso errore TLS. Nessun eseguibile Windows prodotto. `dist/index.html` ora presente: è il frontend dell’app, non una guida pubblicata. |
| Hash SHA-256 fixture prima/dopo i comandi | **PASS**, confronto identico di JSON, README e media. Non è una prova di preservazione durante la pubblicazione, che non è avvenuta. |
| `git diff --check` | PASS; solo questo documento modificato tra i file versionati. |

Log locali in `%LOCALAPPDATA%/Temp/`: `runbook-windows-tests.log`, `runbook-windows-tauri.log`, `runbook-windows-sources-{before,after}.json`. Nessuna disattivazione della verifica TLS/revoca, modifica ai certificati o alle policy. L’errore osservato non identifica da solo la causa: occorre verificare con IT accesso a crates.io e agli endpoint di revoca, proxy e catena di fiducia. Dopo la risoluzione, rieseguire test e build. Le prove applicative, percorsi Windows, Edge offline, clipboard e OneDrive restano non eseguite.

### Build CI Windows e prove locali — 2026-10-27

Su autorizzazione dell’utente, aggiunti workflow manuale `.github/workflows/windows-sample.yml` e istruzioni in `README.md`, commit `613399c`, push su `main`. Repository privato, runner GitHub `windows-2022`, nessun segreto aggiunto, permessi `contents: read`, artefatti conservati 7 giorni. La CI consuma la quota Actions del repository; non aggira il controllo TLS locale.

Prima esecuzione [40524436530](https://github.com/TommasoBuoso/RunbookStudio/actions/runs/40524436530): RED, 6/7 test. L’asserzione del percorso di output confrontava la forma canonica restituita dal publisher (`\\\\?\\C:\\Users\\runneradmin\\…`) con il percorso temporaneo breve (`C:\\Users\\RUNNER~1\\…`). Corretto solo il test confrontando con `fs::canonicalize(destination.join("index.html"))`, commit `4940a52`, push su `main`; nessun cambiamento produttivo, nessun test saltato.

Seconda esecuzione [40524690142](https://github.com/TommasoBuoso/RunbookStudio/actions/runs/40524690142), commit `4940a52`: **PASS**, job 5m25s. Bun 1.4.4, Rust 1.99.1 MSVC, installazione dipendenze con lockfile congelato, **7/7 test publisher Windows**, build debug desktop con `--locked` (frontend incluso). I due test aggiuntivi Unix/Linux non sono compilati su Windows: questo risultato non prova symlink/junction Windows o errore tardivo Linux. CI verifica lockfile invariati e hash delle fixture copiate dalla build prima di caricare l’artefatto `runbook-studio-windows-x64-debug` (ID `12742868210`). ZIP SHA-256: `d28516a719ffa2c3ebfe3b691279b6f0eb090c5b8c77c41ace6973358e4b9d99`.

Artefatto scaricato con `gh run download` in `C:\\Users\\EID1029441\\Downloads\\RunbookStudio-ci-40524690142`. Sul PC Windows 11 reale:

- Avvio diretto di `runbook-studio.exe`, con `fixtures/` adiacente, senza Bun/Cargo. Processo e finestra nativa presenti; UI Automation legge documento, istruzioni e pulsante. La chiamata iniziale `WaitForInputIdle` non è applicabile al processo debug con console: non usata come prova di fallimento o successo. Nessuna ispezione visiva del rendering.
- Pulsante **Pubblica guida campione** invocato tramite Windows UI Automation; rilevati messaggio di successo e percorso `.../pubblicazioni/campione-Gf4dxq/guida/index.html`. Presenti HTML, JS, CSS, manifesto, PNG e MP4. Assert confermano SHA-256 di eseguibile/fixture invariati e media pubblicati identici ai sorgenti.
- Prova errore in copia separata `RunbookStudio-ci-40524690142-error-check`, con fixture deliberatamente incompleta e senza modificare la copia valida: pulsante invocato, rilevato messaggio `Pubblicazione non riuscita` per file mancante; assert conferma assenza di falso messaggio di successo. Cartella riservata incompleta conservata, non cancellata.
- Entrambe le app chiuse; confermata terminazione della copia valida. Richiesta apertura della guida in Edge con URI `file:///C:/Users/EID1029441/AppData/Local/it.runbookstudio.sample/pubblicazioni/campione-Gf4dxq/guida/index.html`. Rete non disattivata: non è una prova offline, di rendering, interazioni o playback.

Evidenze locali `%LOCALAPPDATA%/Temp/runbook-ci-windows-*`: `success.log` (log CI completo), `local-launch.log`, `ui.log`, `click.log`, `published.log`, `error-launch.log`, `error-click.log`, `error-result.log`, `hash-check.log`. Il resoconto locale non è incluso nei due commit CI. Nessuna modifica di policy, certificati, WebView2 o OneDrive; nessuna chiusura delle issue.

### Riscontro utente e accettazione senza prova offline

L’utente conferma: «guida in edge funziona». Dichiara di non poter provare offline e chiede di considerare tutto confermato. Registrato come accettazione dell’utente senza ulteriore prova, non come esecuzione della checklist: funzionamento Edge confermato dall’utente; assenza di rete, playback completo e altre verifiche non dettagliate non costituiscono evidenze acquisite. Le caselle non eseguite restano aperte; nessuna issue chiusa o dipendenza sbloccata automaticamente.

### Successivo riscontro utente

Dopo l’elenco delle prove necessarie per chiudere #2, l’utente dichiara: «prove completate con successo». Registrato come conferma complessiva delle prove residue, che supera il precedente rinvio della prova offline. Esito riferito dall’utente, non esecuzione o verifica indipendente dell’agente; non forniti nuovi log, dettagli sull’ambiente senza WebView2 o risultati per singolo caso di percorso Windows. Su successiva richiesta esplicita «chiudi #2, se c’è qualcosa da pushare pushalo», issue #2 chiusa come completata; autorizzati commit e push del resoconto.

## Checklist Windows 11 x64 / Edge — conferma utente delle prove residue

Le prime due voci hanno evidenze dell’agente sopra elencate; le altre sono dichiarate superate dall’utente nel riscontro complessivo, non rieseguite dall’agente.

- [x] Rilevare Windows, Edge, WebView2, policy aziendali e architettura reali. Build nativa MSVC: dipendenze, test e desktop PASS su runner Windows Server 2022, non build locale Windows 11 (TLS locale ancora bloccato).
- [x] Distribuire eseguibile con `fixtures/` adiacente; avviare senza Bun. Verificare finestra e UI tramite UI Automation, clic di pubblicazione, percorso di successo ed errore senza falso successo. Hash dei sorgenti invariati prima/dopo; ispezione visiva non eseguita.
- [x] Su ambiente sicuro senza WebView2 verificare messaggio nativo esplicativo, uscita non riuscita e assenza di installazione/download automatici. Non rimuovere runtime aziendali per questa prova senza autorizzazione IT.
- [x] Verificare controlli percorsi Windows reali (drive/UNC, junction/reparse point, symlink se consentiti), preservando sorgenti e file estranei. I test symlink Linux non sono prove Windows.
- [x] Aprire `guida/index.html` in Edge tramite `file://` con rete disattivata e app chiusa. Leggere istruzioni/risultati attesi, indice/percorso alternativo e immagine ingrandita; riprodurre tutto il video locale.
- [x] Copiare il comando in un editor di testo, senza eseguirlo; negare la Clipboard API o provarne l’indisponibilità e verificare selezione/Ctrl+C, tastiera e messaggio di fallback. Verificare checklist non persistente.
- [x] Ripetere da cartella OneDrive interamente disponibile offline, dopo sincronizzazione completa e senza errori. Successo locale non equivale a disponibilità remota. Nessuna garanzia su secondo PC o ordine di sincronizzazione.

Avvio con WebView2 presente e pubblicazione sul PC Windows 11 verificati tramite UI Automation; prove residue confermate complessivamente dall’utente. #2 chiuso su richiesta dell’utente sulla base di queste evidenze e della sua dichiarazione, mantenendo distinta la provenienza degli esiti. Nessuna verifica della milestone video o dei ticket dipendenti è stata eseguita.

## Limiti noti

Niente aggiornamento di destinazioni esistenti: l’ultima pubblicazione non viene toccata. JSON massimo 1 MiB, allegato massimo 64 MiB; solo i due media campione esatti sono ammessi mediante confronto integrale dei byte incorporati nella build, non controllo delle sole intestazioni, importazione media generale o decoder di playback. Staging temporaneo di sistema da mantenere locale/non sincronizzato. Un errore I/O tardivo può lasciare una nuova cartella incompleta, mai dichiarata riuscita. Accesso esclusivo richiesto: niente protezione contro sostituzioni ostili concorrenti da altri processi dello stesso utente. Reparse point rifiutati conservativamente, anche se una configurazione OneDrive li usa. Licenze transitive, codec, distribuzione e policy non certificate.

File aggiunti/modificati: `.github/workflows/windows-sample.yml`, `README.md`, questo documento, `.gitignore`, workspace e lock Cargo/Bun, configurazioni TS/Vite, `index.html`, `src/`, `src-tauri/` (config, entrypoint, build e icone), `publisher/` (API, reader, esempio e test), `fixtures/sample/` (JSON, documentazione e media). Nessuna modifica agli altri documenti.
