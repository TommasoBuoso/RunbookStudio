# Rust, Tauri e interfaccia web

Scegliamo Rust + Tauri + UI web per l'app Windows: l'utente vuole esplorare queste tecnologie e manterrà il prodotto personalmente con assistenza AI. La semplicità per l'utilizzatore è prioritaria; per le performance privilegiamo registrazione fluida e affidabile con impatto minimo sulle applicazioni registrate, poi avvio e memoria. Sono state considerate .NET/WPF, Electron e C++/Qt; accettiamo la complessità di due ambienti di sviluppo senza assumere che Rust risolva automaticamente performance o cattura.

## Conseguenze

- Framework UI web, API di cattura, overlay, codec e packaging non sono ancora scelti.
- La cattura e le annotazioni durante una sessione RDP richiedono una verifica di fattibilità prima dell'implementazione completa.
- L'obiettivo di distribuzione portabile senza privilegi amministrativi resta subordinato alle policy aziendali e ai prerequisiti effettivi del runtime web.
- Nessuna prestazione o compatibilità hardware è stata ancora misurata.
