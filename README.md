# RunbookStudio

Editor desktop Windows per creare guide operative con testo, immagini annotate e video, e pubblicarle come HTML offline su cartelle sincronizzate SharePoint/OneDrive. Progetto modificabile e pubblicazione restano separati; la pubblicazione richiede verifica indipendente.

## Download (rilascio Windows)

Gli Autori possono scaricare l’ultima build portabile direttamente dalla pagina [GitHub Releases](https://github.com/TommasoBuoso/RunbookStudio/releases/latest), **senza account GitHub**:

1. Scaricare `runbook-studio-<versione>-windows-x64.zip`.
2. Estrarre il contenuto in una cartella locale e avviare `runbook-studio.exe` (richiede Microsoft Edge WebView2 già presente su Windows 10/11).
3. Opzionale: verificare l’impronta SHA-256 con `SHA256SUMS.txt` (`Get-FileHash .\runbook-studio-<versione>-windows-x64.zip -Algorithm SHA256`).

Il pacchetto include `LICENSE` ([MIT](LICENSE)) e `THIRD-PARTY-NOTICES.txt` generato dai lockfile. Il rilascio corrente non è firmato digitalmente: Windows SmartScreen può mostrare un avviso al primo avvio; seguire sempre le policy aziendali e non aggirare controlli di sicurezza.

## Documentazione

- [Guida all’autore](docs/guida-creazione/index.html): aprire nel browser; per trasferirla copiare tutta `docs/guida-creazione/`.
- [Architettura, formati e limiti attuali](docs/ARCHITETTURA.md).
- [Perimetro approvato](docs/PERIMETRO.md), [glossario](GLOSSARY.md), decisioni [desktop/HTML](docs/adr/0001-desktop-e-pubblicazione-html-locale.md) e [Rust/Tauri](docs/adr/0002-rust-tauri-ui-web.md).
- [Dipendenze e licenze del registratore](docs/LICENZE-REGISTRATORE.md): non sostituisce un audit completo prima della distribuzione.

Le attività e le specifiche operative sono nelle issue GitHub. La prima milestone e il collaudo reale #23 sono stati completati; i risultati valgono per gli ambienti provati, non certificano ogni configurazione Windows/RDP.

## Sviluppo

Tooling di riferimento: Bun 1.4.4, Rust 1.99.1 MSVC su Windows, strumenti di compilazione C++ e WebView2 già presente. Il registratore richiede Windows 11 e Media Foundation H.264/AAC; le cartelle OneDrive usano Cloud Files. I lockfile sono versionati; Bun è solo tooling e non viene distribuito. Su Linux servono GTK3 e WebKitGTK 4.1, senza equivalenza con un collaudo Windows.

```sh
bun install --frozen-lockfile
bun run tauri dev -- --locked
```

Lasciare aperto il terminale: Vite aggiorna il frontend e le modifiche Rust ricompilano l’app. Questa modalità richiede il server di sviluppo.

### Build portabile

Terminare la sessione dev e chiudere le altre istanze prima di aggiornare l’eseguibile:

```sh
bun run tauri build --no-bundle -- --locked
```

Risultato Windows: `target/release/runbook-studio.exe`, avviabile senza Bun, Cargo, server Vite, finestra terminale o fixture adiacenti. Richiede WebView2 esistente; nessuna installazione automatica. È una build release non firmata, non un installer né un rilascio certificato. Non aggirare policy aziendali o SmartScreen.

Conservare `target/`: Cargo riusa gli artefatti. Non eseguire `cargo clean` tra le prove, né `bun run build` prima di Tauri: la build desktop lo richiama già.

### Controlli

```sh
bun run test
bun run test:ui --timeout 60000
```

`test` esegue test Bun e workspace Rust; `test:ui` compila frontend ed esempi Cargo e usa Edge headless installato (`msedge`), con porta 1420 libera. Se Edge manca: `./node_modules/.bin/playwright install msedge`. Per il solo frontend: `bun run build`.

I test UI dell’editor simulano IPC Tauri; quelli del lettore aprono pubblicazioni offline create dagli esempi su filesystem reale. I test Rust verificano persistenza, compatibilità, errori e conservazione dei dati. Nessuna suite automatica sostituisce le prove hardware/RDP/OneDrive.

### CI Windows

Da GitHub: **Actions → Windows sample → Run workflow**. Il workflow manuale esegue controlli Bun/Rust/UI e build release MSVC con verifica del sottosistema grafico Windows. Scaricare `runbook-studio-windows-x64` ed estrarre lo ZIP; l’app non richiede più la cartella `fixtures/`. Gli artefatti durano 7 giorni. Il runner non esegue la cattura desktop interattiva.

### Campioni per sviluppo

Le fixture restano nel repository per test ed esempi, non nell’app distribuita. Smoke del publisher senza desktop:

```sh
cargo run --locked -p runbook-publisher --example publish_sample
```

Stampa il percorso di un catalogo in una nuova cartella temporanea conservata. Attribuzioni fittizie: [prima fixture](fixtures/sample/README.md), [seconda fixture](fixtures/linked-sample/README.md). I vecchi cataloghi campione nei dati locali dell’app non vengono eliminati.

## Documenti storici

- [Progettazione iniziale](docs/PROGETTAZIONE-TECNICA.md) e [ricerca di fattibilità](docs/FATTIBILITA.md): ipotesi e domande dell’epoca, non stato corrente.
- [Rapporto di validazione #22–#23](docs/VALIDAZIONE-AUTONOMA-22.md): esiti, diagnosi ed evidenze conservate; non una nuova esecuzione dei test sulla revisione corrente.

RunbookStudio è un nome di lavoro, non una verifica di disponibilità commerciale.
