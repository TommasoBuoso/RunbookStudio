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

const search = document.getElementById("search");
const guides = document.querySelectorAll("#guides li");
search.addEventListener("input", () => {
  const query = search.value.trim().toLocaleLowerCase();
  for (const guide of guides) {
    guide.hidden = !(`${guide.dataset.title} ${guide.dataset.tags}`).toLocaleLowerCase().includes(query);
  }
});
