# Risorse append-only, media privati e snapshot immutabile di Pubblicazione

Nel Progetto della guida le risorse in `risorse/` sono append-only e gli originali di immagini, livelli di annotazione e video restano input privati di modifica che non entrano mai direttamente nella Pubblicazione. La Pubblicazione cattura uno snapshot immutabile transitorio di `progetto.json` e delle risorse di input e ricostruisce gli artefatti esclusivamente da tali input catturati senza mai fidarsi di HTML o raster già generati; il recupero da conflitto conserva entrambe le versioni (locale e Archivio) senza unioni automatiche né sovrascritture in-place.

## Conseguenze

- Il formato del Progetto della guida supporta lo schema 1 (legacy), 2 (Bozze) e 3 (composizioni immagine modificabili private), ignorando eventuali campi `verification` residui dei progetti legacy, con un sottoinsieme esplicito di Tiptap che mantiene leggibile il codice inline legacy, link limitati a schemi espliciti web/mail (`https://`, `mailto:`) e identificativi dei Passaggi usati solo come ancore HTML e mai come percorsi filesystem.
- La composizione delle immagini considera immutabili le coordinate originali, applica il ritaglio come viewport, appiattisce prima l'alfa su bianco per evitare che RGB nascosto raggiunga gli artefatti, applica le maschere dopo ogni livello, verifica l'intero stream PNG per bloccare chunk APNG tardivi e azzera qualsiasi annotazione quando gli oggetti sono vuoti.
- La validazione strutturale MP4 è solo un rifiuto precoce: prima di consultare lo stack media di Windows il file viene copiato in un input immutabile.
- Nell'editor la cronologia annulla/ripeti (massimo 100 checkpoint con raggruppamento della digitazione adiacente) e il tracciamento dell'anteprima trasportano solo il contenuto, mantenendo separati i metadati autorevoli del server (`revision`, `schema_version`) così che i salvataggi automatici non riattivino l'anteprima.
