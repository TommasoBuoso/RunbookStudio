# Dipendenze e licenze del registratore

Inventario conservato dai resoconti della prima milestone, non audit legale né inventario completo di Tauri/frontend. Le versioni risolte restano in `Cargo.lock`.

- `windows-capture 2.0.1`: MIT; [upstream](https://github.com/NiiightmareXD/windows-capture).
- `cpal 0.16.0`: Apache-2.0; [upstream](https://github.com/RustAudio/cpal).
- `windows 0.62.2` e `windows-sys 0.61.2`: MIT OR Apache-2.0; [upstream](https://github.com/microsoft/windows-rs).
- `serde 1.0.229`: MIT OR Apache-2.0; [upstream](https://github.com/serde-rs/serde).
- `unicode-ident 1.0.27`: `(MIT OR Apache-2.0) AND Unicode-3.0`; includere anche la condizione Unicode nelle notice.

Le altre dipendenze transitive Windows del solo registratore controllate dichiarano `MIT OR Apache-2.0`: `dasp_sample 0.11.0`; `serde_core/serde_derive 1.0.229`; `proc-macro2 1.0.107`; `quote 1.0.47`; `syn 2.0.119/3.0.9`; `windows 0.54.0`; `windows-core 0.54.0/0.62.2`; `windows-result 0.1.2/0.4.1`; `windows-targets/windows_x86_64_msvc 0.52.6`; `windows-collections 0.3.2`; `windows-implement 0.60.2`; `windows-interface 0.59.3`; `windows-link 0.2.1`; `windows-strings 0.5.1`; `windows-future 0.3.2`; `windows-threading 0.2.1`; `windows-numerics 0.3.1`; `parking_lot 0.12.5`; `lock_api 0.4.14`; `scopeguard 1.2.0`; `parking_lot_core 0.9.12`; `cfg-if 1.0.5`; `smallvec 1.16.4`; `rayon 1.12.0`; `either 1.19.0`; `rayon-core 1.13.0`; `crossbeam-deque 0.8.8`; `crossbeam-epoch 0.9.21`; `crossbeam-utils 0.8.23`; `thiserror/thiserror-impl 2.0.21`.

Prima della distribuzione ricavare l’inventario dell’intera app dal lock e verificare notice e condizioni effettive:

```sh
cargo metadata --locked --format-version 1
cargo tree --locked -p runbook-recorder --target x86_64-pc-windows-msvc
```

Encoding tramite stack multimediale Windows: [H.264 Media Foundation](https://learn.microsoft.com/en-us/windows/win32/medfound/h-264-video-encoder), [MPEG-4 sink](https://learn.microsoft.com/en-us/windows/win32/medfound/mpeg-4-file-sink), [MediaTranscoder](https://learn.microsoft.com/en-us/uwp/api/windows.media.transcoding.mediatranscoder). Le licenze dei wrapper non risolvono eventuali obblighi relativi a H.264/AAC e brevetti; nessuna certificazione legale fornita.

Il percorso video-only usa il Sink Writer Media Foundation di Windows: l’encoder upstream 2.0.1 con audio disabilitato si bloccava in finalizzazione anche con frame sintetici, senza cattura. Il percorso microfono continua a usare l’encoder upstream e le sue code non limitate: memoria e sincronizzazione sotto carico o per registrazioni lunghe non sono certificate. Il buon esito sul PC collaudato non garantisce prestazioni generali o durata massima.
