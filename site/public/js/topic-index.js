// All topics remain fragment links without JavaScript. Preview text is build-time metadata.
(() => {
  const panel = document.querySelector("[data-topic-index]");
  if (!panel) return;
  const jump = panel.querySelector("[data-jump]");
  const fields = panel.querySelectorAll("[data-value]");
  const links = Array.from(panel.querySelectorAll("[data-preview]"));
  function preview(link) {
    if (!link) return;
    const values = JSON.parse(link.dataset.preview);
    fields.forEach((field, i) => { field.textContent = values[i]; });
    links.forEach(item => item.toggleAttribute("data-current", item === link));
    jump.setAttribute("href", link.hash);
  }
  for (const link of links) {
    link.addEventListener("focus", () => preview(link));
    link.addEventListener("pointerenter", event => {
      if (event.pointerType === "mouse" && !panel.contains(document.activeElement)) preview(link);
    });
  }
  function selectAnchor() {
    preview(links.find(link => link.hash === location.hash));
  }
  preview(links.find(link => link.hash === jump.hash));
  selectAnchor();
  window.addEventListener("hashchange", selectAnchor);
})();
