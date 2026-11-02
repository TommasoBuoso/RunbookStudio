"use strict";
const themeKey = "runbook-reader-theme";
let theme = "light";
try {
  if (localStorage.getItem(themeKey) === "dark") theme = "dark";
} catch {}
const themeToggle = document.createElement("button");
themeToggle.type = "button";
themeToggle.className = "theme-toggle";
themeToggle.setAttribute("aria-label", "Modalità scura");
themeToggle.title = "Cambia tema";
const setTheme = value => {
  document.documentElement.dataset.theme = value;
  themeToggle.setAttribute("aria-pressed", String(value === "dark"));
  themeToggle.textContent = value === "dark" ? "☀" : "☾";
};
setTheme(theme);
themeToggle.addEventListener("click", () => {
  theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  setTheme(theme);
  try { localStorage.setItem(themeKey, theme); } catch {}
});
document.body.prepend(themeToggle);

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
