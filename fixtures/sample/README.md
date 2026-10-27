# Fixture didattica · formato 1, revisione 1

Identità e attribuzioni sono dichiarative e fittizie. La verifica indipendente è un dato di esempio riferito alla revisione 1: non attesta prove Windows, una verifica di un collega reale o una procedura aziendale. Non contiene comandi IP21 o dati aziendali.

`progetto.json` dimostra il sottoinsieme Tiptap ammesso: `doc` → `paragraph` → `text`, con soli mark `bold`, `italic`, `code`. Nessun HTML, URL, link o attributo Tiptap arbitrario. I campi sconosciuti vengono rifiutati. Autori, verificatore, manutentore, guida e passaggi usano ID dichiarativi minuscoli stabili.

Gli allegati e l'icona sono generati localmente, senza contenuti di terzi. Il video è un pattern di due secondi senza audio: il testo descrive tutto il contenuto operativo. FFmpeg serve soltanto a generare queste fixture, non è una dipendenza dell'app distribuita.

Comandi usati dalla radice del repository (file già presenti: non sovrascriverli per una prova):

```sh
ffmpeg -hide_banner -loglevel error -f lavfi -i color=c=royalblue:s=640x360 -frames:v 1 -threads 1 fixtures/sample/risorse/schermata.png
ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc2=size=640x360:rate=24 -t 2 -c:v libx264 -pix_fmt yuv420p -movflags +faststart fixtures/sample/risorse/esempio.mp4
ffmpeg -hide_banner -loglevel error -f lavfi -i color=c=royalblue:s=32x32 -frames:v 1 -vf format=rgba -threads 1 src-tauri/icons/icon.png
ffmpeg -hide_banner -loglevel error -i src-tauri/icons/icon.png -c:v bmp src-tauri/icons/icon.ico
```

Limiti deliberati del ticket #2: schema 1 senza migrazione; sono ammessi solo i byte esatti dei due media campione inclusi, incorporati nella build tramite `include_bytes!` e confrontati integralmente secondo il tipo del blocco. Intestazioni corrette, file troncati e altri PNG/MP4 anche validi non bastano: gli allegati non corrispondenti sono rifiutati. Non è supporto media generale, importazione o un decoder di playback; quest’ultimo resta nel browser e va collaudato su Edge. Cambiare questi asset richiede revisione del campione e ricompilazione, non abilita un importatore. JSON massimo 1 MiB e singolo allegato massimo 64 MiB sono limiti della prova campione e non limiti di durata del prodotto. Una modifica richiede incremento della revisione e nuova verifica dichiarata: questo publisher non è un editor e non modifica mai i sorgenti. Il confronto della revisione non autentica persone o impedisce a chi può modificare il JSON di falsificare dichiarazioni.
