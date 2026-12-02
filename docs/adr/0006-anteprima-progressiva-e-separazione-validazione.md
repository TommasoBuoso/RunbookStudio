# Anteprima progressiva e separazione della validazione media

L’**Anteprima** del Progetto della guida mostra subito la struttura e i testi della Bozza senza attendere l’elaborazione dei media, caricando immagini e video progressivamente on-demand (lazy allo scroll con priorità all’area visibile) tramite trasporto binario separato anziché `data:` URI inlinati in `srcdoc`, con cache in RAM condivisa a livello di sessione applicativa ed errori localizzati sul singolo blocco. In Anteprima si eseguono soltanto i controlli veloci (struttura file, binding SHA-256 dei tagli video e dei livelli di annotazione, composizione solo per immagini effettivamente modificate), mentre la validazione profonda e la ricostruzione completa degli artefatti (transcodifica MP4 via Windows Media Foundation e ricodifica RGB pulita di tutte le immagini) restano responsabilità esclusiva di importazione/taglio, **Verifica** e **Pubblicazione** (come stabilito in ADR 0004).

## Conseguenze

- L’Anteprima dichiara esplicitamente di non essere una Verifica: un media corrotto o non ricodificabile oltre i controlli strutturali e di binding verrà comunque bloccato prima della Pubblicazione, senza penalizzare con secondi di transcodifica ogni apertura del Progetto della guida.
- Un errore su un singolo media (es. binding di taglio video o livello annotazioni obsoleto) viene segnalato sul blocco interessato nell’Anteprima senza nascondere il resto della guida.
- Gli aggiornamenti del testo nell’editor preservano i media già risolti nell’Anteprima per evitare ricaricamenti e sfarfallii; nessuna cache derivata viene persistita su disco.
