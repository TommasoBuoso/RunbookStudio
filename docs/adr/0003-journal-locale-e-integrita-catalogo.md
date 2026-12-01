# Journal locale, sostituzione atomica e pulizia sicura del Catalogo

Per pubblicare e ritirare una Guida su un Catalogo sincronizzato con OneDrive/SharePoint senza corrompere lo stato operativo in caso di interruzione, il journal di ripresa risiede nei dati locali del sistema operativo (`runbook-publisher/<hash>.json`), mai dentro la cartella sincronizzata, indicizzato con hash FNV-1a stabile tra versioni così che un rilascio successivo possa completare un journal precedente. Il journal salva i byte esatti attesi dei file di controllo per non confondere una scrittura troncata con un aggiornamento completo; la preparazione avviene in staging locale copiando `index.html` per ultimo e conservando le directory incomplete in caso di errore I/O.

## Conseguenze

- Spostare il Catalogo abbandona il journal locale precedente; la ripresa richiede la stessa cartella dati locale e non sovrascrive mai file di controllo modificati esternamente dopo l'interruzione.
- Un ritiro interrotto non ha mai restituito successo e ripristina quindi l'ultimo stato operativo.
- Su Windows la sostituzione atomica usa `FILE_RENAME_INFO` allineato (consentendo lettori con `FILE_SHARE_DELETE`), la rimozione usa `DeleteFileW` invece di `std::fs::remove_file` per rispettare la protezione `readonly` sui file (mentre `readonly` su directory è trattato come metadato di personalizzazione Windows), i prefissi drive/UNC non sono radici complete finché non compare `RootDir`, e il controllo placeholder Cloud Files accetta solo la famiglia `CLOUD..CLOUD_F` ignorando directory antenate parziali.
- La pulizia di vecchie versioni pubblicate richiede consenso esplicito e convalida l'intera directory target (inclusi reparse point/junction, file sconosciuti e coppie `reader.js`/`reader.css` riconosciute anche di versioni precedenti, normalizzando i fine riga dei checkout Git), perché OneDrive può propagare le eliminazioni prima dei nuovi file.
