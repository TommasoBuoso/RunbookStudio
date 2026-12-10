"use strict";
const search = document.getElementById("search");
const guides = document.querySelectorAll("#guides li");
search.addEventListener("input", () => {
  const query = search.value.trim().toLocaleLowerCase();
  for (const guide of guides) {
    guide.hidden = !(`${guide.dataset.title} ${guide.dataset.tags}`).toLocaleLowerCase().includes(query);
  }
});
