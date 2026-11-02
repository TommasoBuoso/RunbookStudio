# Seconda fixture didattica · formato 1, revisione 1

Attribuzioni e verifica fittizie/dichiarative, non prove di un collega reale. Nessun dato aziendale o operazione su sistemi reali.

Pubblicare prima `fixtures/sample`, poi questa guida nello stesso catalogo. Il blocco `stepref` collega un passaggio locale tramite ID; `guideref` collega soltanto l’inizio della destinazione stabile `offline-sample`, mai un suo passaggio o una versione specifica. Non sono ammessi URL arbitrari. Una destinazione non ancora pubblicata blocca la pubblicazione.

Il titolo non determina il percorso. Per trasferire i collegamenti interguida serve l’intero catalogo. La singola versione HTML con le sue risorse resta leggibile isolatamente; non include le altre guide.

L’esempio `cargo run --locked -p runbook-publisher --example publish_sample` pubblica entrambe le fixture, senza editor o pulizia automatica delle versioni. Le fixture sono strumenti di sviluppo e test, non risorse dell’app distribuita.
