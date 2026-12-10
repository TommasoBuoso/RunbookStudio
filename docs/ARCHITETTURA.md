# Architettura, formati e limiti attuali

Questo documento descrive l’implementazione corrente. Il [perimetro](PERIMETRO.md) registra i requisiti; gli [ADR](adr/0001-desktop-e-pubblicazione-html-locale.md) e la [scelta Rust/Tauri](adr/0002-rust-tauri-ui-web.md) conservano le motivazioni. Ricerca e rapporti di collaudo sono documenti storici, non specifiche aggiornate automaticamente.

## Moduli e responsabilità

- `src/`: editor Svelte/TypeScript, testo formattato Tiptap OSS, immagini, controlli di registrazione e finestre overlay/barra/selezione area. Vite e Bun sono tooling.
- `src-tauri/`: comandi IPC espliciti, finestre native, dialoghi Windows, coordinamento dell’archivio e recupero delle registrazioni. Nessun accesso generico a shell o filesystem dalla UI.
- `publisher/`: modello JSON, archivio e salvataggio, composizione immagini, verifica e pubblicazione, catalogo e recupero transazionale locale. `Archive` e `OpenProject` sono l’interfaccia usata dall’app.
- `recorder/`: cattura monitor/area, audio facoltativo, codifica e taglio sullo stack multimediale Windows.
- `fixtures/` ed esempi Cargo: dati fittizi per test e smoke, esclusi dalla distribuzione desktop. L’app non espone più la schermata campione.

Il lettore pubblicato è HTML/CSS/JavaScript statico, non l’app Svelte esportata. Non richiede server, login proprietario, fetch JSON o Internet. Catalogo e ricerca incorporano titolo e tag; checklist effimera, nessuna esecuzione di comandi. Clipboard API con selezione del testo come fallback.

## Archivio e compatibilità

L’utente sceglie una cartella con `progetti/<id>/progetto.json` e `pubblicato/catalogo/`. ID di guide, passaggi e blocchi sono indipendenti dai titoli. Il progetto è privato e modificabile; la pubblicazione contiene soltanto i materiali destinati ai lettori.

Schemi leggibili:

- **1:** progetti legacy verificati;
- **2:** bozze anche incomplete;
- **3:** aggiunge immagini modificabili (`editedimage`, composizione versione 1) e video con originale privato (`editedvideo`).

Aprire un vecchio schema non lo riscrive. Il successivo salvataggio modificato usa schema 3, incrementa la revisione e rimuove la verifica. Versioni sconosciute, campi e blocchi non supportati vengono rifiutati senza sovrascrittura. I riferimenti legacy e i risultati attesi esistenti restano conservati; dettagli in [compatibilità dei percorsi](PERCORSI-COMPATIBILITA.md).

Il salvataggio usa staging sincronizzato sullo stesso volume e sostituzione atomica. Uno staging interrotto non sostituisce l’ultima copia valida. Modifiche esterne bloccano la sovrascrittura e producono una copia locale JSON recuperabile nel percorso segnalato: niente fusione automatica. Non cancellare copie di recupero prima di recuperare il lavoro.

Autosave, anteprima e annulla/ripristina non pubblicano. La cronologia di sessione conserva i contenuti, non ripristina revisioni, schemi o verifiche precedenti; digitazione raggruppata entro 500 ms, massimo 100 punti. Un errore di salvataggio conserva il lavoro e permette la riprova; la scomparsa dell’avviso temporaneo non rimuove le protezioni.

## Testo e anteprima

Tiptap OSS conserva grassetto, corsivo, sottotitoli 2/3, elenchi, link e tabelle rettangolari semplici. Niente celle unite/ridimensionate, impaginazione libera o servizi a pagamento; testo e codice inline legacy restano leggibili.

Rust valida gli alberi di testo e genera sia anteprima sia pubblicazione. Rifiuta contenuti attivi e attributi estranei; link espliciti soltanto `http://`, `https://`, `mailto:`, senza spazi, controlli o percorsi locali. L’anteprima è un iframe senza script o risorse esterne, con immagini composte incorporate. Licenze Tiptap e dipendenze editor in `public/licenses/`.

## Immagini private e pubbliche

Importazione, incolla e cattura producono PNG statici. Limiti: 64 MiB compressi e RGBA decodificati, 16384 pixel per lato; niente JPEG, SVG o APNG, anche con controlli di animazione tardivi. Il backend rifiuta geometrie invalide e livelli di dimensioni diverse.

`editedimage` conserva originale, descrizione e `edit`: versione, oggetti con identità/tipo/coordinate intere/testo, direzione facoltativa delle frecce, livello PNG privato, ritaglio e oscuramenti. Le frecce senza direzione restano orientate in basso a destra. La UI rasterizza le annotazioni su un livello trasparente append-only; ritaglio e oscuramenti usano coordinate originali.

Il renderer Rust compone originale e livello, ritaglia e applica coperture nere opache per ultime. Ricodifica PNG RGB senza alpha nascosto, metadati o originali reversibili; pulisce anche le immagini legacy non modificate. Ogni blocco ha un nome pubblico distinto. Anteprima e pubblicazione usano gli stessi byte composti. Verifica, riprova e recupero includono tutti gli input privati, non soltanto il risultato. [Dettagli di coerenza](ANNOTAZIONI-IMMAGINI.md).

**Condividere il progetto, snapshot o recuperi può esporre gli originali sensibili.** Distribuire soltanto la pubblicazione oscurata.

## Video e registrazione

Importazione: MP4 con brand `isom`, `iso2`, `mp41`, `mp42`, `avc1`, H.264 e AAC facoltativo, decodificabile dallo stack Windows installato. Massimo 64 MiB codificati per file e output normalizzato; nessun limite di durata aggiunto. Non sono supportati formati o codec universali.

L’importazione cattura i byte, controlla contenitore/codec e normalizza una copia privata mediante `inspect/trim` del recorder; non rinomina semplicemente un file arbitrario. Conserva originale e tagli precedenti append-only per annulla e recupero. `editedvideo` registra selezionato, originale, descrizione e intervallo in millisecondi; solo il selezionato entra nella pubblicazione. Il file esterno è eliminabile dopo l’importazione riuscita. [Dettagli di coerenza](COERENZA-VIDEO.md).

Normalizzazione, anteprima e verifica possono richiedere transcodifica e spazio temporaneo; filmati lunghi possono essere lenti. Media validati arrivano alla UI via IPC/data URL, senza protocollo filesystem generico. Il testo deve contenere le istruzioni essenziali; descrizioni e video non sostituiscono sottotitoli del parlato.

La registrazione cattura un monitor o un’area in pixel fisici relativi al monitor, con dimensioni pari per H.264. Include notifiche e finestre sovrapposte. Barra esclusa dalla cattura, annotazioni incorporate, pausa/ripresa, microfono facoltativo; niente audio di sistema o webcam. Il percorso senza microfono usa Media Foundation Sink Writer, separato dall’encoder con audio per un difetto upstream documentato nelle [licenze/limitazioni del registratore](LICENZE-REGISTRATORE.md).

La registrazione dal blocco conserva destinazione e revisione iniziali. Stop attende encoder, ricevuta durevole e associazione. Se la ricevuta fallisce, la conferma nativa resta in memoria e Stop può essere riprovato senza ricatturare; dopo riavvio un file privo di conferma non diventa valido soltanto perché decodificabile. Chiusura protetta durante le fasi critiche; file incompleti non certificati come riusciti.

Registrazioni non associate restano nei dati locali dell’app, `registrazioni/sessione-*`; il recupero riprova la destinazione immutabile. La cattura non impone un limite arbitrario di durata/dimensione: oltre 64 MiB serve scegliere esplicitamente un intervallo e usare **Taglia e associa**. L’integrale resta privato fuori dal progetto nel percorso mostrato, senza sovrascrittura o cancellazione. Un taglio ancora troppo grande fallisce conservando il materiale.

## Verifica, pubblicazione e ritiro

**Pubblica** apre il dialogo con verificatore e data. **Conferma verifica e pubblica** attesta la prova indipendente e avvia l’azione combinata. Il verificatore deve differire da tutti gli autori; può coincidere con il responsabile. Identità dichiarative, nessuna autenticazione.

Prima della conferma viene conservata una copia privata persistente del JSON esatto e di tutte le risorse referenziate. La riprova richiede corrispondenza byte per byte con i sorgenti correnti e rigenera gli artefatti dal renderer canonico, non da HTML o raster precalcolati dello snapshot. Verifiche legacy senza copia vincolata richiedono nuova conferma. Gli snapshot non sono una cronologia o materiale da condividere.

Durante la pubblicazione modifica, cronologia e navigazione sono bloccate; il backend rifiuta operazioni sovrapposte sull’archivio. Un errore di destinazione conserva verifica valida e precedente pubblicazione. Per riprovare riaprire **Pubblica** e confermare mantenendo verificatore/data. Modifiche successive producono una bozza, invalidano la verifica al salvataggio e non cambiano la pubblicazione precedente.

`publish_to_catalog` aggiorna il catalogo con versioni separate e destinazioni stabili `guides/<id>/index.html`; ripubblicare una destinazione non riscrive le guide chiamanti. I media pubblicati di ciascuna guida risiedono nel pool deduplicato `guides/<id>/media/<sha256>.<ext>` (referenziato tramite percorsi relativi `../../media/...`) e vengono verificati byte per byte senza riscrittura se invariati, fallendo senza sovrascrittura in caso di corruzione. Le nuove versioni usano il manifest v2 (`published_at` UTC e riferimenti al pool) in coesistenza con le versioni legacy v1 (`risorse/`). Riferimenti a guide/passaggi mancanti o ritirati bloccano nuove conferme. La validità dei riferimenti non certifica la coerenza operativa delle istruzioni. `publish` resta disponibile per una guida singola in una cartella nuova, ma i riferimenti interguida richiedono il catalogo.

Il ritiro richiede conferma: rimuove la guida da catalogo e ricerca, lascia un avviso sulla destinazione stabile e conserva sorgenti, verifica, versioni e media. Riferimenti entranti da altre guide pubblicate bloccano il ritiro. Una revisione ancora verificata può essere ripubblicata senza nuova prova; una bozza modificata no. Le copie offline non sono revocabili.

Journal e rollback locali recuperano pubblicazioni e ritiri interrotti rimuovendo soltanto la versione in staging e i media creati dall'operazione interrotta (mai media condivisi preesistenti); controlli modificati esternamente sospendono il recupero senza sovrascrittura. Servono stesso profilo locale e percorso del catalogo: non spostarlo durante un aggiornamento interrotto né cancellare i dati di recupero. Le coppie `reader.legacy.*` e `reader.theme.*` riconoscono pubblicazioni esistenti e vanno conservate.

Dopo ogni pubblicazione riuscita una pulizia automatica best-effort rimuove solo le versioni precedenti v2 strettamente più vecchie di 24 ore e oltre corrente + 1 precedente (mai le versioni legacy v1) ed elimina dal pool `media/` i file non più referenziati da alcuna versione rimasta; eventuali errori producono un avviso non bloccante senza fallire né annullare la pubblicazione. **Pulisci versioni precedenti** richiede conferma, bypassa la finestra 24 ore / corrente + 1 e cancella tutte le precedenti pubblicazioni riconosciute (v1 e v2) e i relativi media orfani, mai sorgenti o corrente. Una pulizia parziale resta riprovabile; un errore non invalida la corrente. Non modificare manualmente il catalogo gestito.

## Sicurezza e limiti operativi

- Accesso esclusivo locale previsto; un autore alla volta e un responsabile della pubblicazione. Non è coordinamento tra processi o protezione contro sostituzioni ostili simultanee del filesystem.
- Percorsi, ID e risorse sono validati: niente traversal, symlink/junction o reparse tag sconosciuti. Accettata solo la famiglia Microsoft CLOUD conosciuta con file pronti; niente idratazione automatica. Directory antenate parziali non bloccano figli residenti.
- La pubblicazione singola valida prima di creare la destinazione, usa staging locale non sincronizzato, confronta byte per byte e copia `index.html` per ultimo. Un errore può lasciare una destinazione incompleta, mai dichiarata riuscita.
- Successo locale non significa sincronizzazione OneDrive completata o atomicità distribuita multi-file. Trasferire tutto il catalogo e renderlo disponibile localmente sul PC lettore. OneDrive non è un backup; le cancellazioni possono arrivare prima dei nuovi file.
- L’app richiede WebView2 esistente, con messaggio nativo se assente. La build portabile non installa runtime, non aggira policy e non certifica firma, licenze transitive o obblighi dei codec.
- Il [rapporto storico #22–#23](VALIDAZIONE-AUTONOMA-22.md) distingue test automatici da riscontri umani Windows/RDP/OneDrive. Non costituisce un nuovo collaudo dopo le modifiche né una certificazione di tutte le configurazioni hardware, DPI o prestazioni prolungate.
