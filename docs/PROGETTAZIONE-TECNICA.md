# Progettazione tecnica iniziale — documento storico

Documento conservato come traccia delle decisioni e delle domande iniziali. I riferimenti a scelte o prove «ancora aperte» descrivono quella fase, non lo stato corrente: vedere [architettura e limiti attuali](ARCHITETTURA.md) e [rapporto di validazione](VALIDAZIONE-AUTONOMA-22.md).

Stato all’epoca: progettazione in corso. Stack approvato: Rust + Tauri + Svelte + TypeScript + Vite, con Bun come tooling di sviluppo; persistenza approvata in file JSON e allegati, schema dettagliato ancora aperto. Il [perimetro](PERIMETRO.md) è confermato e non viene ampliato da questo elenco.

## Decisioni confermate nella progettazione

- Stack Rust + Tauri + UI web, mantenuto dall'utente con assistenza AI; motivazione e compromessi in [ADR 0002](adr/0002-rust-tauri-ui-web.md).
- Frontend approvato: Svelte + TypeScript; Vite per sviluppo e build; Bun per gestione dipendenze e script. Bun non viene distribuito come runtime dell'app e non sostituisce WebView2. Compatibilità delle dipendenze ancora da verificare.
- Semplicità per l'utilizzatore prioritaria.
- Tiptap nella sola parte open source approvato per il testo formattato; nessuna estensione o servizio a pagamento. Blocchi operativi e interfaccia restano propri dell'app.
- Uso del runtime WebView2 presente sui PC, con verifica della disponibilità e messaggio esplicativo se manca; niente installazione silenziosa o runtime incorporato previsto.
- Performance: prima registrazione fluida e affidabile e minimo impatto sulle applicazioni registrate, poi avvio e memoria.
- Target proposto e confermato: Windows 11 x64, browser Edge; inventario effettivo dei PC non verificato.
- Preferenza confermata: distribuzione portabile senza privilegi amministrativi, se consentita dalle policy; restrizioni sugli eseguibili e prerequisiti runtime ancora da verificare.
- Cattura di una schermata o area alla volta, non più monitor simultaneamente.
- Video brevi: durata media inferiore a 30 secondi; nessun limite massimo concordato.
- Confermato supporto RDP sia in finestra sia a schermo intero, con selezione di monitor o area. Configurazioni hardware, risoluzioni e DPI effettivi restano da rilevare: la conferma del supporto non equivale a un inventario.

## Persistenza e pubblicazione confermate

- Un archivio di lavoro in una cartella aziendale scelta dall'utente, con `progetti/` per sorgenti modificabili e `pubblicato/` per catalogo e guide.
- Progetti in file JSON e allegati, senza database; schema e migrazioni ancora da definire.
- Salvataggio automatico con stato visibile: salvato, salvataggio, errore. Un errore non deve sovrascrivere l'ultima copia valida. Meccanismo di scrittura sicura e recupero ancora da validare.
- Pubblicazione sempre esplicita, distinta dal salvataggio del progetto: l'azione «Conferma verifica e pubblica» registra la verifica e avvia direttamente la pubblicazione, senza un secondo comando.
- Il responsabile della pubblicazione registra la verifica del collega e conferma l'azione combinata. Verificatore e autore devono essere diversi; responsabile e verificatore possono coincidere. Le identità restano dichiarative.
- Se la pubblicazione fallisce, la verifica resta valida per la revisione invariata: mostrare «verificata, pubblicazione non completata», errore e azione «Riprova pubblicazione». La precedente pubblicazione resta intatta.
- Durante la pubblicazione la modifica del progetto è temporaneamente bloccata: vengono pubblicati esattamente i contenuti verificati, incluse immagini e video. Modifiche successive producono una nuova bozza.
- Guide identificate stabilmente, indipendentemente dal titolo. Un collegamento ad altra guida risolve all'ultima versione pubblicata della destinazione.
- Controllo dei riferimenti prima della pubblicazione, bloccata in presenza di destinazioni mancanti. La validità del collegamento non certifica la coerenza delle istruzioni tra guide.
- Identità degli operatori dichiarative e registrate nell'app, senza login proprietario. Accessi alle cartelle gestiti tramite Microsoft; verifica indipendente e pubblicatore unico sono regole organizzative, non garanzie di sicurezza applicative.
- Quando viene pubblicata una nuova versione di B, l'app segnala le guide che rimandano a B perché il responsabile ne valuti la coerenza; nessuna invalidazione automatica.
- Il catalogo completo è l'unità di trasferimento. Una guida isolata con i suoi allegati resta leggibile, ma i collegamenti tra guide richiedono la struttura del catalogo. Nessuna esportazione automatica delle dipendenze nella prima versione.

## Ritiro e conservazione confermati

- Azione «Ritira dal catalogo»: conserva il sorgente, rimuove la guida dall'elenco operativo e mantiene un avviso sulla destinazione precedente. Ritiro bloccato finché esistono riferimenti da altre guide pubblicate da correggere.
- Le copie offline già distribuite non sono revocabili.
- Alla pubblicazione di una nuova versione, l'app chiede esplicitamente se eliminare le versioni precedenti. Se l'utente conferma, le elimina; altrimenti le conserva fuori dal catalogo operativo.
- La pulizia riguarda le precedenti pubblicazioni, non il progetto sorgente o le risorse ancora utilizzate. Non avviene prima che la nuova pubblicazione sia stata completata e validata localmente; un errore non deve eliminare l'ultima versione valida.
- La conferma della pulizia deve spiegare che le eliminazioni vengono sincronizzate e riducono le possibilità di recupero; nessuna garanzia di backup viene attribuita a OneDrive.

## Frontiera aperta dell'intervista

1. Hardware reale di cattura da rilevare per i test: monitor multipli, DPI e risoluzioni. Durata massima dei video non fissata; media confermata inferiore a 30 secondi.
2. Vincoli aziendali effettivi su distribuzione, firma, eseguibili e installazione dei prerequisiti.
3. Nessun'altra decisione di prodotto richiesta per avviare la ricerca di fattibilità; schema e protocollo dettagliati restano da definire sulla base dei risultati.

## Decisioni tecniche successive

- API di cattura e overlay, encoding e taglio; verifica licenze e distribuzione delle dipendenze.
- Formato del progetto, risorse e annotazioni immagini, salvataggio sicuro, recupero dopo interruzione e compatibilità futura.
- Identità stabili delle guide e dei passaggi; riferimenti tra guide e comportamento con collegamenti mancanti o guide spostate.
- Pubblicazione coerente di guida, risorse e catalogo; conservazione della precedente versione verificata, spazio occupato e recupero da errori.
- Stato della verifica, attribuzione di autore/verificatore/responsabile manutenzione e confine tra convenzione organizzativa e controllo applicativo.
- Generazione HTML offline: niente dipendenze remote, comportamento sotto file://, copia comandi con fallback, gestione media e accessibilità.
- Sicurezza di testo, HTML, percorsi, importazioni e collegamenti; protezione da contenuti attivi non autorizzati e da sovrascritture/perdita di dati.
- Cattura di RDP, scorciatoie, selezione area, DPI, visibilità della barra e comportamento durante interazioni con finestre elevate.
- Checklist effimera, ricerca locale titolo/tag e browser supportati.
- Verifica delle licenze Microsoft effettivamente disponibili, cartelle sincronizzate e comportamento Files On-Demand.

## Validazioni prioritarie

L'utente ha richiesto di svolgere autonomamente la verifica tramite ricerca. La ricerca documentale è autorizzata; non equivale all'esecuzione delle prove hardware elencate sotto:

1. Registrare e annotare un'app nativa e una sessione RDP sui PC destinazione, con pausa, microfono opzionale e taglio.
2. Aprire una guida HTML locale con video, copia comandi e collegamento a un'altra guida, offline e dal percorso OneDrive sincronizzato.
3. Simulare interruzioni di salvataggio/pubblicazione e arrivo parziale dei file senza perdere sorgenti o ultima pubblicazione valida.

Ricerca documentale completata: [fattibilità, fonti e limiti](FATTIBILITA.md). Raccomandati Windows Graphics Capture con windows-capture, media stack Windows e HTML statico senza fetch locale. Nessuna libreria multimediale ancora bloccata a una versione; nessun test hardware o benchmark eseguito. La sincronizzazione multi-file OneDrive non offre una garanzia di pubblicazione atomica verificata.
