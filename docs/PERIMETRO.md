# Perimetro della prima versione

Stato: confermato dall'utente nell'intervista iniziale. Questo documento registra il perimetro approvato, non una proposta di funzionalità aggiuntive. Il testo conserva il perimetro e le questioni dell’intervista iniziale; implementazione e limiti correnti sono in [ARCHITETTURA.md](ARCHITETTURA.md), la [progettazione iniziale](PROGETTAZIONE-TECNICA.md) è storica.

## Obiettivo e destinatari

Ridurre la perdita di conoscenza quando cambia il collaboratore che conosce le procedure manuali aziendali. Un collega con competenze di base deve poter completare una procedura senza assistenza dell'autore. Autori e lettori complessivamente meno di 10; nessun vincolo particolare di tempo per documentare.

Interfaccia semplice e intuitiva, senza funzionalità o dipendenze non necessarie. Nessun costo monetario aggiuntivo, abbonamento o server da gestire. È ammesso usare le licenze Microsoft già disponibili; la disponibilità effettiva dei servizi nel tenant resta da verificare. Nessun ulteriore vincolo aziendale specifico dichiarato; non implica che le guide possano esporre credenziali o dati riservati.

## Casi rappresentativi

1. **Nuova assunzione**: inserire la persona nell'anagrafica e assegnare i permessi richiesti dal responsabile. La guida chiarisce dove operare e cosa inserire; non decide quali permessi concedere.
2. **IP21 non legge dati da OPC**: accesso RDP a macchina dedicata, script da CMD con comandi specifici, attesa di una condizione, svuotamento di determinate cartelle, riavvio di una macchina e prosecuzione dello script fino alla verifica del ripristino. In caso di problemi si passa a una seconda procedura. Comandi, cartelle e condizioni reali non sono stati forniti e non vanno inventati.

## Applicazione di creazione

- App desktop proprietaria per Windows, installabile; tecnologia da scegliere.
- Creazione manuale mediante blocchi ordinabili, non impaginazione libera.
- Blocchi: testo, screenshot/immagine, video, comando, avviso, scelta condizionale.
- Passaggi con azione, risultato atteso e percorso in caso di errore, dove pertinente.
- Immagini incollabili e cattura schermo intero o area scelta dall'utente.
- Editor immagini integrato con forme, testi e frecce; screenshot originali e annotazioni separatamente modificabili conservati nel progetto.
- Registrazione video integrata, non delegata a un'app esterna: schermo intero o area scelta, anche contenuti di applicazioni native e sessioni RDP.
- Barra flottante per interagire, annotare, cancellare annotazioni, mettere in pausa e terminare.
- La modalità annotazione intercetta temporaneamente mouse/tastiera; la registrazione continua mentre si aggiungono forme, testi e frecce, poi si torna a interagire con l'applicazione registrata.
- Microfono opzionale; niente audio di sistema o webcam nella prima versione.
- Solo taglio iniziale/finale; nessun montaggio video completo.
- Annotazioni video incorporate nel filmato finale, non riapribili come oggetti modificabili.

## Progetto e guida pubblicata

Il progetto sorgente modificabile è distinto dalla guida pubblicata. Entrambi sono conservati nell'archivio aziendale. Il lettore non deve installare l'app di creazione.

Una guida pubblicata è una cartella contenente `index.html` e risorse immagini/video locali. Non incorpora tutti i video in un enorme HTML e non richiede risorse Internet. Per spostarla o condividerla si mantiene insieme tutta la cartella. Il formato sorgente e l'organizzazione del catalogo restano da progettare.

Il contenuto operativo essenziale è sempre leggibile nel testo: comandi, percorsi, condizioni di arresto e risultati attesi. I video integrano la spiegazione, non sono l'unica fonte di un dettaglio critico.

## Consultazione interattiva

- Indice navigabile della guida.
- Immagini ingrandibili e riproduzione video.
- Comandi copiabili mediante pulsante; nessuna esecuzione dei comandi dall'app o dalla guida.
- Collegamenti espliciti: esito OK → continua; errore → altro passaggio o guida.
- Checklist temporanea della consultazione corrente, senza storico delle esecuzioni.
- Nessun motore che nasconde automaticamente parti della procedura.
- Catalogo HTML con elenco e ricerca per titolo e tag, non ricerca nei video.

## Archiviazione e collaborazione

- SharePoint/OneDrive come archivio aziendale; sincronizzazione locale tramite OneDrive.
- Apertura degli HTML locali nel browser dopo sincronizzazione completa, non hosting web HTML garantito da SharePoint.
- Nessun server, backend o servizio di sincronizzazione proprietario.
- Un autore alla volta per guida; niente editing simultaneo della stessa guida.
- Più autori possono lavorare su guide diverse.
- Un solo responsabile pubblica tramite l'app e aggiorna l'indice condiviso.
- OneDrive non coordina l'editing e non garantisce che tutti i file di una pubblicazione arrivino insieme. Le protezioni e il recupero da sincronizzazioni incomplete restano da progettare.

## Verifica e pubblicazione

- Stati: bozza e verificata.
- Una verifica indipendente registra collega verificatore e data; autore e ultima verifica sono identificabili.
- Modificare una guida verificata riporta la nuova versione di lavoro in bozza.
- L'azione esplicita «Conferma verifica e pubblica» registra la verifica e avvia la pubblicazione, senza richiedere un secondo comando. Il salvataggio della bozza non pubblica. L'ultima versione pubblicata resta disponibile finché la nuova non è pronta.
- Per procedure delicate, verifica in ambiente sicuro o revisione guidata senza azioni distruttive.
- Il responsabile della manutenzione della guida deve essere identificabile; la rappresentazione nell'app è da definire.
- Ritiro: conservare il sorgente, rimuovere la guida dal catalogo operativo e mostrare un avviso sulla destinazione precedente. Bloccare il ritiro se altre guide pubblicate la richiamano, finché i riferimenti non vengono corretti. Nessuna revoca delle copie offline già distribuite.
- Dopo una nuova pubblicazione completata e validata localmente, chiedere conferma per eliminare le precedenti pubblicazioni. Se confermato, eliminarle; altrimenti conservarle fuori dal catalogo operativo. Non cancellare sorgenti, risorse ancora utilizzate o ultima versione valida prima che la nuova sia pronta. La pulizia sincronizzata può precedere l'arrivo dei nuovi file sugli altri PC: informare l'utente.

## Esclusioni esplicite

- App web ospitata, server o costi aggiuntivi.
- Registratore esterno come soluzione finale (la decisione iniziale di ammetterlo è stata superata).
- Cattura automatica delle azioni per generare guide.
- Editor grafico generico, impaginazione libera, montaggio video avanzato.
- Webcam, audio di sistema, annotazioni video modificabili dopo il salvataggio.
- Automazione operativa, esecuzione script, assegnazione automatica di permessi.
- Audit delle esecuzioni, campi compilabili persistenti, collaborazione simultanea.
- Motori decisionali che nascondono istruzioni, ricerca nel contenuto video.

## Criteri di accettazione del perimetro

1. Un autore crea una guida nuova assunzione con testo, screenshot annotato e video senza ricorrere a editor o registratori esterni.
2. Può riaprire il progetto e modificare separatamente frecce, forme e testi dello screenshot.
3. Registra una sessione RDP con annotazioni in diretta, microfono opzionale, pausa e taglio iniziale/finale.
4. Un collega esegue una procedura senza assistenza dell'autore, usando anche solo il contenuto testuale e le immagini.
5. La guida pubblicata funziona nel browser da una cartella locale interamente sincronizzata, senza app di creazione né connessione Internet.
6. Copia comandi, immagini ingrandibili, video, percorsi alternativi e checklist temporanea funzionano; il catalogo trova le guide per titolo e tag.
7. Una modifica richiede nuova verifica e non sostituisce prematuramente l'ultima versione pubblicata verificata.
8. Il caso IP21 rappresenta condizioni di arresto, controlli intermedi e passaggio a una seconda guida senza automatizzare operazioni rischiose.

Questi criteri sono stati concordati nell’intervista iniziale. Gli esiti successivi sono nel [rapporto di validazione #22–#23](VALIDAZIONE-AUTONOMA-22.md); limiti implementati e confini del supporto sono in [ARCHITETTURA.md](ARCHITETTURA.md). Il collaudo degli ambienti provati non certifica ogni configurazione.
