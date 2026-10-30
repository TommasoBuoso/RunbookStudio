# Coerenza dei tagli video (#19)

Importazione e taglio nativi associano alla selezione una SHA-256 versione 1 dei byte dell'originale, dell'intervallo e dei byte selezionati. Il binding è nel progetto privato, indipendente dai nomi dei file: recupero e rinomina non lo invalidano. Anteprima, riproduzione e preparazione della pubblicazione rifiutano una selezione non associata o cambiata; la pubblicazione contiene soltanto il video selezionato, non originale o binding. È un controllo di coerenza della cache, non autenticazione contro modifiche intenzionali del progetto e dei suoi dati.

I vecchi tagli senza binding restano apribili e non sono riscritti automaticamente: aprire Modifica video e riapplicare il taglio per rigenerare esplicitamente la selezione. Gli originali rimangono nel progetto. La validazione video riutilizza al massimo 16 impronte SHA-256 di byte precedentemente validati, mai soltanto nomi o date dei file.
