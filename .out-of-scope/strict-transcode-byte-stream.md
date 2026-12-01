# Limite rigido in byte tramite `IRandomAccessStream` custom nella transcodifica video

La transcodifica video in `runbook-recorder` non implementa uno stream WinRT custom (`IRandomAccessStream`) per imporre un cap rigido in byte durante la scrittura del file di staging.

## Perché è fuori ambito

La transcodifica usa `MediaTranscoder::PrepareFileTranscodeAsync` su un file di staging temporaneo, con monitoraggio asincrono via `SetProgress` (che cancella l'operazione al superamento di `max_bytes`) e verifica esatta della dimensione del file prima di `promote`. Un file che supera il limite non viene mai promosso all'output finale.

Sostituire questo meccanismo con `PrepareStreamTranscodeAsync` e uno stream custom limitato in byte richiederebbe di abilitare `Storage_Streams` e implementare in Rust via `#[implement]` un wrapper COM/WinRT completo (`IRandomAccessStream`, `IOutputStream`, `IInputStream`, `IClosable` e relative operazioni asincrone). La complessità di manutenzione non è giustificata rispetto al solo rischio di uno sforamento temporaneo del file di staging locale prima della cancellazione e dello scarto.

## Richieste precedenti

- #35: "Applicare un limite rigido in byte alla transcodifica video tramite stream limitato"
