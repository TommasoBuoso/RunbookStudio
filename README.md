# RunbookStudio

Editor desktop Windows per creare guide operative interattive e pubblicarle come HTML consultabile localmente, con archiviazione e sincronizzazione SharePoint/OneDrive.

## Documentazione

- [Perimetro approvato e criteri di accettazione](docs/PERIMETRO.md): fonte di riferimento per la prima versione.
- [Glossario](GLOSSARY.md): termini condivisi.
- [Decisione architetturale](docs/adr/0001-desktop-e-pubblicazione-html-locale.md): motivi e compromessi delle scelte già confermate.
- [Scelta Rust + Tauri + UI web](docs/adr/0002-rust-tauri-ui-web.md): motivazione e priorità.
- [Progettazione tecnica aperta](docs/PROGETTAZIONE-TECNICA.md): decisioni e verifiche ancora necessarie.
- [Ricerca di fattibilità](docs/FATTIBILITA.md): fonti primarie, pipeline proposta e limiti da testare.

- [Prossimi passi](docs/NEXT-STEPS.md): sequenza di progettazione e verifiche prima dell'implementazione.

## Stato

Perimetro confermato tramite intervista; documentazione inizializzata. Stack scelto: Rust + Tauri + UI web. Ricerca documentale di fattibilità completata. Nessun codice applicativo o test empirico eseguito. Il nome RunbookStudio è un nome di lavoro, non una verifica di disponibilità commerciale.

Vincoli principali: meno di 10 utenti, nessun costo aggiuntivo o server da gestire, cattura e annotazioni integrate, progetto modificabile separato dalla pubblicazione, verifica indipendente prima della pubblicazione.
