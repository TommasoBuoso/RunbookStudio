# Compatibilità dei percorsi (#15)

Estensione additiva dello schema 2 delle bozze, senza riscrittura all'apertura:

- Blocco `choice`: lista ordinata `alternatives`, ciascuna con `label` e `target` facoltativa (`null` durante la composizione).
- Destinazione: `{ "type": "step" | "guide", "id": "identità-stabile" }`. L'ID vuoto è una destinazione ancora da scegliere, non un percorso filesystem.
- `Step.error_path`: destinazione distinta e facoltativa; assenza e `null` significano nessun percorso di errore. Non richiede un'etichetta: il lettore vede «In caso di errore».

Gli schemi 1 e 2 restano leggibili. `Step.alternative` legacy continua a indicare un passaggio; `stepref` e `guideref` restano renderizzati, validati e modificabili. Nessuna conversione automatica all'apertura: le attestazioni e gli snapshot esistenti conservano i byte verificati. L'interfaccia converte un riferimento legacy in scelta quando se ne modifica la destinazione; modificare il percorso legacy lo converte in `error_path`, chiedendo consenso prima di sostituirne uno già presente. Se entrambi esistono, entrambi restano visibili fino alla scelta esplicita dell'autore. Nessuna modifica JSON manuale richiesta.

Salvataggio e recupero usano il modello completo, conservando anche scelte incomplete e riferimenti interrotti. Gli snapshot della verifica contengono la stessa revisione del sorgente attestato; modifiche o recuperi invalidano la verifica come gli altri contenuti. Versioni di schema sconosciute restano rifiutate senza sovrascrittura. Le versioni precedenti dell'app possono rifiutare i nuovi blocchi/campi: non usarle per modificare progetti contenenti scelte.

Salvare non richiede destinazioni esistenti né etichette complete; confermare/pubblicare sì. ID non sicuri restano rifiutati anche nelle bozze. Eliminare un passaggio non elimina i riferimenti: l'autore vede l'elenco prima del consenso e gli avvisi dopo; annulla ripristina l'identità originale.

Il catalogo offre solo altre guide pubblicate e non ritirate. Una selezione mancante/ritirata resta visibile nell'editor. «Aggiorna guide destinazione» rilegge il catalogo; readiness e conferma lo ricontrollano sul confine Rust, senza fidarsi dell'elenco UI. Manifest, controlli del catalogo, ritiro e notifiche di coerenza usano la stessa raccolta dei riferimenti, inclusi quelli nelle alternative e nel percorso d'errore.

I link alle guide puntano all'indirizzo stabile del catalogo, che risolve l'ultima versione pubblicata; ripubblicare la destinazione non riscrive la guida chiamante. Tutte le alternative restano leggibili. Il lettore sceglie un collegamento esplicito: nessun motore di condizioni né esecuzione di comandi.
