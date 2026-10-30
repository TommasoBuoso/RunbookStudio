"use strict";
window.addEventListener("pageshow", () => {
  for (const checkbox of document.querySelectorAll('input[type="checkbox"]')) checkbox.checked = false;
});
for (const button of document.querySelectorAll("button[data-copy]")) {
  button.addEventListener("click", async () => {
    const command = document.getElementById(button.dataset.copy);
    const status = button.parentElement.querySelector("[role=status]");
    try {
      await navigator.clipboard.writeText(command.textContent);
      status.textContent = "Copiato. Nessun comando eseguito.";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(command);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = "Copia non disponibile: seleziona il testo e premi Ctrl+C.";
    }
  });
}
