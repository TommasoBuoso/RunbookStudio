# Fattibilità tecnica — ricerca documentale storica

Ricerca precedente all’implementazione, conservata con le fonti originali. Proposte e prove mancanti riportate sotto valgono per quella fase; per l’implementazione vedere [architettura e limiti attuali](ARCHITETTURA.md), per gli esiti successivi il [rapporto di validazione](VALIDAZIONE-AUTONOMA-22.md).

## Esito e confini della verifica

L'architettura è plausibile con API e librerie disponibili senza SDK commerciali obbligatori. Non sono stati eseguiti build, test Windows/RDP, benchmark, audit delle dipendenze o verifiche legali dei codec. Le scelte seguenti sono raccomandazioni tecniche, non capacità già dimostrate dal prodotto.

La ricerca assume che il registratore giri sul PC locale sul quale viene visualizzato il client RDP. Non richiede installazione sulla macchina remota.

## Cattura, annotazioni e video

Proposta minima: Rust gestisce Windows Graphics Capture, audio e codifica; Svelte gestisce editor, controlli e selezione del taglio.

- `windows-capture` (MIT) è il candidato iniziale per acquisire un monitor e ritagliare l'area selezionata. Windows Graphics Capture supporta display e finestre; la selezione rettangolare resta parte dell'app. [1][2]
- La cattura del monitor comprende ciò che appare nell'area, incluse finestre sovrapposte e notifiche. Non promette isolamento della finestra RDP, che non è richiesto dal perimetro schermo/area. Catturare esclusivamente una finestra e aggiungere overlay esterni richiederebbe composizione esplicita dei frame.
- Overlay annotazioni e barra controlli devono essere finestre distinte. `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` supporta l'esclusione di una finestra top-level del proprio processo, non di un singolo elemento HTML. Il risultato con Tauri, focus, click-through, DPI misti e RDP fullscreen va provato. [3]
- Registrazione proposta in MP4 con H.264 e AAC quando il microfono è attivo. Media Foundation/WinRT offre encoding e transcoding; evitare FFmpeg distribuito finché non emerge un bisogno concreto. [4][5]
- Il microfono necessita di acquisizione separata, per esempio tramite API Windows/WASAPI; l'encoder non acquisisce automaticamente i campioni. [6]
- Pausa e sincronizzazione sono lavoro reale: il sorgente di `windows-capture` usa timestamp video e un clock audio basato sui campioni; `send_audio_buffer` ignora il timestamp ricevuto. Saltare frame senza gestire la timeline non implementa una pausa corretta. Bloccare la versione della crate e validare clock audio/video. [2]
- `MediaTranscoder` espone inizio/fine del taglio. Consentire ricodifica, senza promettere tagli arbitrari lossless; preservare l'originale fino a esportazione riuscita. [5]
- Configurazioni remote protette possono impedire la cattura: Microsoft documenta Screen Capture Protection per Azure Virtual Desktop. Non va generalizzato a ogni RDP e non va aggirato. [7]

Le licenze MIT/Apache dei wrapper non dimostrano assenza di obblighi relativi ai codec. Prima di distribuire controllare versioni, dipendenze transitive, notice e condizioni applicabili: nessuna certificazione legale di costo zero è stata ottenuta.

## HTML offline

Mantenere il perimetro approvato: catalogo più una cartella con `index.html` e allegati per ogni guida. Non esportare automaticamente l'app Svelte come sito lettore: generare HTML statico con un piccolo script di consultazione.

- Nessun `fetch()`/XHR per caricare JSON locali; evitare moduli esterni, import dinamici e chunk che richiedono il caricamento tramite CORS. Dati di ricerca incorporati nel catalogo, JS classico e risorse relative. [8][9]
- Immagini e video caricati con elementi HTML nativi e percorsi relativi. MP4 da solo non identifica il codec: riproduzione H.264/AAC da collaudare su Edge aziendale.
- Pulsante copia: tentare Clipboard API sul clic e gestire errore/assenza; offrire testo selezionabile e Ctrl+C. Non promettere disponibilità uniforme sotto `file://` o policy restrittive. [10]
- Checklist in memoria della pagina; nessun backend o storage persistente necessario.
- Escape rigoroso dei dati inline, inclusa la sequenza di chiusura script; rendering testuale sicuro e sanitizzazione del testo formattato. Validare identificativi, riferimenti e percorsi, impedendo traversal e inserimento arbitrario di contenuto attivo.

L'identità stabile della guida non rende immutabile un URL assoluto `file://`: spostamenti del catalogo e rimozione delle vecchie pubblicazioni possono rompere bookmark. Lo schema di instradamento verso la versione corrente resta da definire.

## OneDrive e pubblicazione sicura

Su ogni PC lettore la cartella completa deve essere impostata su **Conserva sempre su questo dispositivo**, attendendo download e sincronizzazione senza errori. La presenza del nome di un file online-only non dimostra disponibilità offline. [11]

Pipeline proposta:

1. Preparare la nuova pubblicazione in staging non sincronizzato.
2. Validare HTML, allegati, riferimenti e integrità delle copie.
3. Copiare la nuova versione in una cartella distinta e controllare la copia finale, senza sovrascrivere la precedente.
4. Aggiornare destinazione corrente e catalogo dopo il completamento locale.
5. Chiedere conferma esplicita per cancellare le precedenti pubblicazioni; eliminare soltanto le versioni individuate, mai sorgenti o risorse ancora referenziate. Se manca conferma, conservarle fuori dal catalogo operativo.

Questo non è un protocollo transazionale distribuito: dalle fonti consultate non emerge una garanzia OneDrive di pubblicazione atomica multi-file. Un indice scritto per ultimo, un rename o un file READY non provano che tutti i media siano arrivati sugli altri PC. Gli stati di sincronizzazione vanno rispettati sul lettore; la cancellazione dei precedenti può arrivare prima dei nuovi file. [11][12]

Il criterio di successo locale va quindi distinto dalla disponibilità sugli altri PC. La conferma di pulizia deve rendere visibile questo rischio. Le copie offline fuori sincronizzazione non sono revocabili.

## Distribuzione dell'editor

Tauri richiede WebView2 Runtime: incluso normalmente in Windows 11, ma da verificare; il browser Edge non ne è un sostituto. La preferenza approvata resta usare il runtime esistente e segnalare se manca, senza installazione silenziosa. App portabile non significa assenza di prerequisiti o esenzione dalle policy sugli eseguibili. [13][14]

## Verifiche empiriche ancora necessarie

- RDP finestra/fullscreen, focus, resize, overlay, esclusione barra, DPI e monitor reali.
- Audio opzionale, pausa/ripresa, perdita del microfono, finalizzazione del file dopo errori.
- Trim e sincronizzazione audio/video; prestazioni con e senza accelerazione disponibile.
- HTML locale in Edge: copia comando e fallback, video, riferimenti e ricerca offline.
- Interruzioni durante salvataggio, pubblicazione e pulizia; sincronizzazione incompleta su un secondo PC.
- Dipendenze Bun/Tauri/Tiptap e policy aziendali.

## Fonti primarie

1. [Microsoft — Screen capture](https://learn.microsoft.com/en-us/windows/uwp/audio-video-camera/screen-capture)
2. [windows-capture — repository](https://github.com/NiiightmareXD/windows-capture), [encoder](https://github.com/NiiightmareXD/windows-capture/blob/main/src/encoder.rs), [MIT](https://github.com/NiiightmareXD/windows-capture/blob/main/LICENCE). Riferimenti a main, non una versione bloccata.
3. [Microsoft — SetWindowDisplayAffinity](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)
4. [Microsoft — H.264 encoder](https://learn.microsoft.com/en-us/windows/win32/medfound/h-264-video-encoder), [MP4 sink](https://learn.microsoft.com/en-us/windows/win32/medfound/mpeg-4-file-sink)
5. [Microsoft — MediaTranscoder](https://learn.microsoft.com/en-us/uwp/api/windows.media.transcoding.mediatranscoder)
6. [Microsoft — Audio/video capture](https://learn.microsoft.com/en-us/windows/win32/medfound/audio-video-capture-in-media-foundation)
7. [Microsoft — Screen capture protection](https://learn.microsoft.com/en-us/azure/virtual-desktop/screen-capture-protection)
8. [Microsoft — Local content in WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/working-with-local-content)
9. [WHATWG — Scheme fetch](https://fetch.spec.whatwg.org/#scheme-fetch), [module scripts](https://html.spec.whatwg.org/multipage/webappapis.html#fetch-a-single-module-script)
10. [W3C — Clipboard API](https://www.w3.org/TR/clipboard-apis/), [Secure Contexts](https://www.w3.org/TR/secure-contexts/#is-origin-trustworthy)
11. [Microsoft — OneDrive Files On-Demand](https://support.microsoft.com/en-us/office/save-disk-space-with-onedrive-files-on-demand-for-windows-0e6860d3-d9f3-4971-b321-7092438fb38e)
12. [Microsoft — OneDrive sync icons](https://support.microsoft.com/en-us/office/what-do-the-onedrive-icons-mean-11143026-8000-44f8-aaa9-67c985aa49b3)
13. [Microsoft — WebView2 distribution](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)
14. [Tauri — WebView2 packaging](https://v2.tauri.app/distribute/windows-installer/#webview2-installation-options)
