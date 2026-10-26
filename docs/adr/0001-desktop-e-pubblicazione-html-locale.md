# Editor proprietario desktop e pubblicazione HTML locale

Per trasferire conoscenza operativa senza server da mantenere né costi aggiuntivi, realizziamo un editor proprietario Windows con output HTML autonomo, conservato su SharePoint/OneDrive e consultato nel browser dalla cartella sincronizzata. L'utente ha preferito il controllo sull'esperienza di creazione alla soluzione esistente SharePoint più strumenti di cattura; ha inoltre richiesto la registrazione integrata, accettandone il maggiore costo di sviluppo. Separiamo progetto modificabile e pubblicazione per mantenere originali e annotazioni modificabili senza imporre l'editor ai lettori.

## Conseguenze

- SharePoint è un archivio, non un hosting di JavaScript/HTML su cui fare affidamento.
- La consultazione richiede sincronizzazione completa delle risorse locali.
- Un autore alla volta per guida e un unico responsabile della pubblicazione riducono i conflitti, ma non sostituiscono le protezioni contro salvataggi interrotti e sincronizzazioni incomplete.
- Le nuove bozze non sostituiscono la precedente versione pubblicata verificata.
- Framework, formati, codec, versioni Windows e protocollo di pubblicazione sono ancora da scegliere.
