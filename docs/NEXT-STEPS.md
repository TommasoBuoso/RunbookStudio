# Prossimi passi

## Punto di partenza

Il perimetro è approvato; lo stack è scelto; la ricerca documentale è completa. Non sono presenti codice applicativo, prototipi o test empirici. L'utente ha chiesto verifica autonoma tramite ricerca, non ha ancora autorizzato esplicitamente l'avvio dell'implementazione completa.

Leggere prima:

1. [Perimetro e criteri di accettazione](PERIMETRO.md).
2. [Glossario](../GLOSSARY.md).
3. [Decisioni architetturali](adr/0001-desktop-e-pubblicazione-html-locale.md) e [scelta dello stack](adr/0002-rust-tauri-ui-web.md).
4. [Decisioni tecniche confermate e questioni aperte](PROGETTAZIONE-TECNICA.md).
5. [Ricerca di fattibilità con fonti e limiti](FATTIBILITA.md).

Non riaprire le decisioni già confermate senza un impedimento concreto. Non scambiare raccomandazioni della ricerca per funzionalità testate.

## 1. Chiudere il disegno tecnico minimo

Proporre una soluzione concreta, mantenendo distinta la parte confermata dalle nuove scelte:

- Schema JSON del progetto: versione del formato, identità di guida/passaggi, blocchi, allegati, annotazioni immagini, verifica e attribuzioni.
- Layout di sorgenti, pubblicazioni versionate, destinazioni stabili e catalogo; riferimenti verso l'ultima guida pubblicata senza fetch locale.
- Protocollo di autosalvataggio e recupero; gestione di scritture interrotte e conflitti OneDrive senza promettere collaborazione simultanea.
- Pubblicazione, ritiro e pulizia confermata: identificare precisamente i file eliminabili e preservare sorgenti, risorse condivise e pubblicazione valida.
- Confine Rust/frontend: file, cattura ed encoding nativi; editor e controlli web. Le guide pubblicate restano indipendenti dall'app.

Documentare il progetto tecnico senza aggiungere funzionalità non richieste. Chiedere conferma solo per compromessi di prodotto nuovi, non per ogni dettaglio implementativo.

## 2. Identificare i blocchi ambientali

- Il workspace corrente è Linux; occorre un ambiente Windows 11 x64 per verificare cattura, overlay e RDP.
- Rilevare monitor/DPI, browser e client RDP effettivi; verificare policy su eseguibili e presenza WebView2.
- Controllare disponibilità del tenant/cartelle sincronizzate, senza richiedere credenziali in chat.
- Fissare versioni e controllare licenze/transitive delle dipendenze prima di distribuirle; non assumere che MIT sul wrapper risolva le condizioni dei codec.

## 3. Concordare l'avvio dell'implementazione

Presentare una sequenza breve e chiedere il via libera alla realizzazione. Non avviare un'app completa sulla sola base della ricerca approvata.

Prima milestone proposta: base Tauri/Svelte e due verifiche verticali minime, non tutto l'editor.

## 4. Verifiche verticali dopo autorizzazione

### A. HTML locale e pubblicazione

Generare una guida campione e una destinazione collegata, con immagine, video, comando e ricerca nel catalogo. Verificare apertura file:// in Edge, fallback clipboard, navigazione offline e risorse relative. Simulare errori di salvataggio/pubblicazione/pulizia; verificare che la cancellazione senza conferma non avvenga e che i sorgenti restino intatti.

### B. Cattura Windows

Schermo/area con overlay annotazioni e barra esclusa dalla cattura, RDP in finestra/fullscreen, microfono opzionale, pausa e taglio. Verificare durata/sincronizzazione, finalizzazione dopo errori e DPI reali. Misurare prima di dichiarare performance o scegliere definitivamente il percorso encoder.

### C. OneDrive reale

Su un secondo PC verificare download completo, funzionamento offline e sincronizzazione parziale. Non usare rename o file READY come prova di atomicità distribuita. Documentare chiaramente il rischio della pulizia delle precedenti versioni.

## 5. Implementazione per incrementi

Dopo i riscontri delle verifiche: editor e persistenza → immagini e annotazioni → video integrato → verifica/pubblicazione/catalogo → ritiro/pulizia. Ogni incremento include test piccoli delle logiche non banali e i criteri di accettazione pertinenti del perimetro.

Usare la guida nuova assunzione come prima prova indipendente. Il caso IP21 va verificato senza inventare comandi e senza eseguire operazioni distruttive su sistemi reali.

## Disciplina documentale

Aggiornare documenti esistenti, evitando nuove copie del perimetro. Registrare solo scelte architetturali significative negli ADR; mantenere il glossario privo di dettagli implementativi. Nessun requisito di CI, autenticazione proprietaria o server è stato approvato.
