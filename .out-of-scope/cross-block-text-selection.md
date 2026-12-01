# Selezione testuale continua tra Blocchi adiacenti di un Passaggio

L'editor di un Passaggio non unifica i Blocchi in un unico documento ProseMirror/Tiptap per consentire la selezione testuale continua attraverso i confini tra Blocchi distinti.

## Perché è fuori ambito

Nel modello di dominio un Passaggio è composto da una sequenza di Blocchi indipendenti (testo, immagini con `ImageEditor`, video con `VideoEditor`, ecc.), ciascuno riordinabile e gestibile autonomamente. Ogni singolo Blocco testuale (`RichText`) supporta già al suo interno più paragrafi, liste, tabelle e formattazione ricca in un'unica istanza Tiptap.

Unificare l'intero Passaggio in un solo documento Tiptap/ProseMirror con NodeView custom per i Blocchi media e i relativi controlli introdurrebbe una riscrittura architetturale rilevante dell'editor e dei test UI, senza un beneficio proporzionato rispetto al modello a Blocchi discreti.

## Richieste precedenti

- #37: "Valutare la selezione testuale tra Blocchi adiacenti in un Passaggio"
