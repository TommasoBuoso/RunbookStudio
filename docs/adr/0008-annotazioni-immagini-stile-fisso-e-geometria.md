# Annotazioni immagini con stile fisso proporzionale e geometria estesa

Per offrire all'Autore un editor di immagini fluido in stile ShareX senza introdurre incoerenza visiva tra Guide o rompere la compatibilità dei Progetti della guida esistenti, lo stile grafico delle Annotazioni resta intenzionalmente fisso e derivato automaticamente dalla risoluzione dell'immagine (rosso aziendale `#e02020` con contorno bianco/ombra leggera per frecce e rettangoli smussati, etichetta bianca con bordo rosso e testo scuro per il testo, cerchio rosso con numero bianco per i badge numerati), senza persistere metadati di stile per singolo elemento nel modello. Lo schema delle Annotazioni viene esteso in modo retrocompatibile aggiungendo i punti liberi opzionali per le frecce (mantenendo leggibili senza migrazione le frecce esistenti basate su `direction`) e il tipo `badge` con numero esplicito non rinumerato automaticamente alla cancellazione; tutte le Annotazioni restano vincolate ai bordi dell'immagine originale e gli Oscuramenti restano separati e applicati irreversibilmente da Rust dopo il livello annotazioni alla Pubblicazione.

## Conseguenze

- I Progetti della guida e i livelli annotazioni esistenti restano leggibili senza conversioni silenziose; le frecce legacy a 8 direzioni continuano a disegnarsi e si convertono in punti liberi solo se modificate esplicitamente.
- La scelta di non salvare colore, spessore o dimensione font per singola Annotazione mantiene semplice il contratto di binding PNG `iTXt` e garantisce leggibilità uniforme su screenshot a risoluzioni diverse (da finestre piccole a 4K).
- L'assenza di rinumerazione automatica dei badge numerati evita disallineamenti silenziosi con i numeri richiamati nel testo dei Passaggi della Guida.
