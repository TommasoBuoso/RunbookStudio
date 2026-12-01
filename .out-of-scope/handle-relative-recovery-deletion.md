# Eliminazione relativa ad handle nella pulizia del recupero registrazioni

La pulizia delle cartelle di recupero registrazioni in `runbook-studio` non implementa un'eliminazione ricorsiva manuale relativa ad handle OS (`CreateFileW`/`SetFileInformationByHandle` su Windows, `openat`/`unlinkat` su Unix) né introduce dipendenze `cap-std`.

## Perché è fuori ambito

`delete_recovery` opera esclusivamente nella directory locale privata dell'applicazione (`%LOCALAPPDATA%\...\registrazioni\sessione-<id>`), verifica tutti i componenti del percorso e l'intero albero escludendo symlink e reparse point, controlla la presenza di `destinazione.json` e l'assenza di `associata`, e infine chiama `std::fs::remove_dir_all`.

In Rust `std::fs::remove_dir_all` già non segue symlink o junction durante la rimozione. La finestra TOCTOU residua riguarda soltanto una modifica concorrente dentro `%LOCALAPPDATA%` da parte di un altro processo con gli stessi privilegi dell'utente locale, scenario già fuori dal perimetro difendibile da un'app desktop. Introdurre codice `unsafe` platform-specific o nuovi crate non è proporzionato al threat model.

## Richieste precedenti

- #36: "Usare eliminazione relativa ad handle nella pulizia del recupero registrazioni"
