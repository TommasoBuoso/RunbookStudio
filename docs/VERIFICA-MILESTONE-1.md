# Verifica milestone 1 — solo ticket #2

Stato: **implementazione parzialmente verificata; ticket non chiuso**. Nessun commit/push/merge o modifica delle issue. #3 e #5 restano bloccati fino al completamento delle AC hardware di #2; nessun lavoro sui dipendenti. Review indipendente eseguita sui due assi: Standards, due rilievi P2 corretti e ricontrollati senza rilievi residui; Spec, nessuna violazione del ticket #2, con accettazione Windows/Edge ancora pendente. Il coordinatore ha rieseguito 9/9 test, fmt check, clippy e build desktop Linux dopo le correzioni.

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

## Checklist Windows 11 x64 / Edge — TUTTO NON ESEGUITO

- [ ] Rilevare Windows, Edge, WebView2, policy aziendali e architettura reali. Build nativa MSVC `bun install --frozen-lockfile`, `cargo test --locked -p runbook-publisher`, `bun run tauri build --debug --no-bundle`.
- [ ] Distribuire eseguibile con `fixtures/` adiacente; avviare senza Bun. Verificare finestra, clic di pubblicazione, percorso di successo e errore visibile senza falso successo. Confrontare hash dei sorgenti prima/dopo.
- [ ] Su ambiente sicuro senza WebView2 verificare messaggio nativo esplicativo, uscita non riuscita e assenza di installazione/download automatici. Non rimuovere runtime aziendali per questa prova senza autorizzazione IT.
- [ ] Verificare controlli percorsi Windows reali (drive/UNC, junction/reparse point, symlink se consentiti), preservando sorgenti e file estranei. I test symlink Linux non sono prove Windows.
- [ ] Aprire `guida/index.html` in Edge tramite `file://` con rete disattivata e app chiusa. Leggere istruzioni/risultati attesi, indice/percorso alternativo e immagine ingrandita; riprodurre tutto il video locale.
- [ ] Copiare il comando in un editor di testo, senza eseguirlo; negare la Clipboard API o provarne l’indisponibilità e verificare selezione/Ctrl+C, tastiera e messaggio di fallback. Verificare checklist non persistente.
- [ ] Ripetere da cartella OneDrive interamente disponibile offline, dopo sincronizzazione completa e senza errori. Successo locale non equivale a disponibilità remota. Nessuna garanzia su secondo PC o ordine di sincronizzazione.

Finché queste prove mancano, AC avvio Windows/WebView2 e lettura Edge offline restano **parziali/non dimostrate**. Nessuna verifica della milestone video o dei ticket dipendenti è autorizzata da questo esito.

## Limiti noti

Niente aggiornamento di destinazioni esistenti: l’ultima pubblicazione non viene toccata. JSON massimo 1 MiB, allegato massimo 64 MiB; solo i due media campione esatti sono ammessi mediante confronto integrale dei byte incorporati nella build, non controllo delle sole intestazioni, importazione media generale o decoder di playback. Staging temporaneo di sistema da mantenere locale/non sincronizzato. Un errore I/O tardivo può lasciare una nuova cartella incompleta, mai dichiarata riuscita. Accesso esclusivo richiesto: niente protezione contro sostituzioni ostili concorrenti da altri processi dello stesso utente. Reparse point rifiutati conservativamente, anche se una configurazione OneDrive li usa. Licenze transitive, codec, distribuzione e policy non certificate.

File aggiunti/modificati: `README.md`, questo documento, `.gitignore`, workspace e lock Cargo/Bun, configurazioni TS/Vite, `index.html`, `src/`, `src-tauri/` (config, entrypoint, build e icone), `publisher/` (API, reader, esempio e test), `fixtures/sample/` (JSON, documentazione e media). Nessuna modifica agli altri documenti.
