# RunbookStudio

Editor desktop Windows per creare guide operative interattive e pubblicarle come HTML consultabile localmente, con archiviazione e sincronizzazione SharePoint/OneDrive.

## Documentazione

- [Perimetro approvato e criteri di accettazione](docs/PERIMETRO.md): fonte di riferimento per la prima versione.
- [Glossario](GLOSSARY.md): termini condivisi.
- [Decisione architetturale](docs/adr/0001-desktop-e-pubblicazione-html-locale.md): motivi e compromessi delle scelte già confermate.
- [Scelta Rust + Tauri + UI web](docs/adr/0002-rust-tauri-ui-web.md): motivazione e priorità.
- [Progettazione tecnica aperta](docs/PROGETTAZIONE-TECNICA.md): decisioni e verifiche ancora necessarie.
- [Ricerca di fattibilità](docs/FATTIBILITA.md): fonti primarie, pipeline proposta e limiti da testare.

- [Prossimi passi](docs/NEXT-STEPS.md): sequenza di progettazione e verifiche prima dell'implementazione.

## Stato

Implementato il solo [ticket #2](https://github.com/TommasoBuoso/RunbookStudio/issues/2): base Rust/Tauri/Svelte/TypeScript/Vite e pubblicazione di una fixture JSON in HTML indipendente dall’app. Nessun editor, catalogo, aggiornamento delle pubblicazioni o registratore. **#2 chiuso su richiesta dell’utente**: build/test Windows CI e avvio/pubblicazione su Windows 11 verificati dall’agente; prove manuali residue, inclusa lettura Edge offline, dichiarate superate dall’utente. #3/#5 non più bloccati da #2, non ancora implementati. [Comandi eseguiti, limiti e checklist Windows](docs/VERIFICA-MILESTONE-1.md).

Il nome RunbookStudio è un nome di lavoro, non una verifica di disponibilità commerciale.

Vincoli principali: meno di 10 utenti, nessun costo aggiuntivo o server da gestire, cattura e annotazioni integrate, progetto modificabile separato dalla pubblicazione, verifica indipendente prima della pubblicazione.

## Sviluppo del campione

Tooling usato: Bun 1.4.4, Rust stable 1.99.1; dipendenze dirette esatte e risoluzioni in `bun.lock`/`Cargo.lock`. Bun è solo tooling, non viene distribuito. Prerequisiti Linux: GTK3 e WebKitGTK 4.1; Windows: toolchain Rust MSVC e strumenti di compilazione C++, runtime WebView2 già presente per avviare l’app.

```sh
bun install --frozen-lockfile
cargo test --locked -p runbook-publisher
bun run build
bun run tauri dev
bun run tauri build --debug --no-bundle
```

Nell’ambiente Linux originario i tool richiedevano il prefisso `mise exec bun@1.4.4 rust@stable --`; sul PC Windows sono ora nel PATH. Per il solo smoke Linux nell’ambiente originario: `GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1` (Wayland nativo ha fallito; non è una verifica Windows).

Il pulsante **Pubblica guida campione** non accetta percorsi o comandi: usa solo la fixture inclusa e crea una cartella distinta sotto la directory dati locali dell’app, `pubblicazioni/campione-*/guida/`. Mostra il percorso soltanto dopo il successo; aprire `index.html` nel browser e trasferire sempre tutta `guida/`. Attribuzioni della fixture fittizie e dichiarative: [schema e generazione degli allegati](fixtures/sample/README.md).

Smoke del solo publisher, senza desktop (stampa il file in una nuova cartella temporanea conservata):

```sh
cargo run --locked -p runbook-publisher --example publish_sample
```

### Build Windows senza toolchain locale

Il workflow manuale GitHub Actions **Windows sample** (`.github/workflows/windows-sample.yml`) esegue i test publisher e la build debug MSVC su Windows Server 2022, con Bun 1.4.4, Rust 1.99.1 e lockfile congelati. Non richiede segreti; usa il runner GitHub e consuma la quota Actions del repository.

Da GitHub: **Actions → Windows sample → Run workflow**. Al termine scaricare l’artefatto `runbook-studio-windows-x64-debug` ed estrarre tutto lo ZIP in una nuova cartella locale: `runbook-studio.exe` deve restare accanto a `fixtures/`. Avviare senza Bun/Cargo, con WebView2 già presente. È una build debug non firmata, non un installer o un rilascio certificato; non aggirare eventuali blocchi aziendali o SmartScreen.

Il runner non dimostra l’avvio su Windows 11 né la lettura della guida in Edge offline: completare la [checklist Windows](docs/VERIFICA-MILESTONE-1.md) sul PC reale. Gli artefatti vengono conservati per 7 giorni.

### Limiti di sicurezza e distribuzione di #2

- Il publisher rifiuta destinazioni esistenti, sorgenti sovrapposti, traversal, symlink e reparse point; niente sovrascritture o cancellazioni. Richiede accesso esclusivo alle cartelle: non protegge da sostituzioni ostili concorrenti del filesystem da altri processi dello stesso utente.
- Valida prima di creare la destinazione, prepara in una directory temporanea locale e confronta byte per byte la copia finale; `index.html` è copiato per ultimo. Usare una directory temporanea di sistema non sincronizzata. Un errore I/O successivo alla creazione può lasciare una cartella incompleta, ma non viene dichiarato successo. Nessun recupero transazionale o pulizia automatica in questo ticket.
- Media limitati ai due allegati campione inclusi: confronto completo dei byte con PNG/MP4 incorporati nella build, non solo delle intestazioni. Altri media, anche PNG/MP4 validi, sono rifiutati esplicitamente: nessuna importazione generale o decoder di playback implementato. Script/CSS locali, nessun fetch JSON, dipendenza Internet, esecuzione di comandi o accesso filesystem/shell generico dall’interfaccia. Copia negli appunti con testo selezionabile e Ctrl+C come fallback; immagine ingrandibile con collegamento al file originale.
- La build portabile comprende **eseguibile e cartella `fixtures/` adiacente**, non soltanto l’eseguibile. Nessun installer generato; configurazione WebView2 `skip`, con controllo e messaggio nativo prima della creazione della finestra su Windows. Non è stato eseguito alcun installer/runtime download dell’app. Distribuzione Windows, policy, licenze transitive e codec restano da verificare prima del rilascio.
