# Registrazione Windows con doppio percorso H.264 e overlay fail-closed

Su Windows la registrazione video-only usa un `VideoSink` Media Foundation dedicato (free-threaded, serializzato tramite mutex di codifica, profilo H.264 30 fps / 4 Mbit/s) perché l'encoder con audio disabilitato di `windows-capture 2.0.1` non termina la finalizzazione; la registrazione con microfono usa l'encoder di `windows-capture` configurato sullo stesso profilo H.264 30 fps / 4 Mbit/s invece del default HEVC dell'SDK. La barra controlli durante la cattura viene mostrata in modalità fail-closed solo dopo che Windows conferma `WDA_EXCLUDEFROMCAPTURE`.

## Conseguenze

- La selezione dell'area riduce le dimensioni fisiche di al più 1 pixel per garantire dimensioni pari richieste da H.264; tutte le coordinate di cattura, annotazione e posizionamento dell'overlay sono espresse in pixel fisici del monitor selezionato, identificato dalla geometria del backend di cattura (`DISPLAYn` via `index()`, non l'ordine di enumerazione di Tauri o `from_index()`).
- I frame catturati top-down vengono convertiti in BGRA bottom-up per il raw-buffer encoder; la timeline senza pause mappa gli intervalli sul clock condiviso WGC/QPC; i percorsi passati a `StorageFile` rimuovono il prefisso verbatim `\\?\` di Rust; la promozione dello staging usa `hard_link` per non sovrascrivere destinazioni concorrenti; le sessioni fallite tentano comunque la finalizzazione prima del riavvio.
- Il tracciamento del focus installa un hook WinEvent a vita dell'app sul message loop principale ignorando tutte le finestre del processo; il click-through dell'overlay è gestito dalla finestra nativa (non da un DOM trasparente) e il focus dell'overlay non porta mai la sua superficie sopra la barra controlli.
- Il selettore cartelle/file nativo gira su un proprio thread STA senza permessi webview, e gli errori fatali all'avvio usano `MessageBoxW` nativo così da funzionare anche senza webview o console.
