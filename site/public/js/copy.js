// Without JavaScript the text stays visible and selectable.
(function () {
  function fallbackCopy(el) {
    try {
      const selection = window.getSelection();
      if (!selection) return false;
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      // Leave the text selected if the browser requires a manual copy.
      return document.execCommand("copy");
    } catch {
      return false;
    }
  }

  // Both homepage controls share one selectable prompt and clipboard attempt.
  function effortPreview() {
    const panel = document.getElementById("effort-prompt");
    if (!panel) return;
    const top = document.querySelector("[data-effort-trigger]");
    const button = document.querySelector('button[data-copy-target="join-line"]');
    if (!top || !button) return;
    const caption = panel.querySelector("[data-effort-caption]");
    const triggers = [button,top];
    let anchor, timer;
    function close() {
      clearTimeout(timer);
      if (anchor) anchor.setAttribute("aria-expanded","false");
      panel.hidden = true;
      anchor = undefined;
    }
    function render() {
      const state = button.dataset.copyState;
      top.toggleAttribute("data-copied", state === "copied");
      panel.dataset.result = state || "";
      caption.textContent = state === "copied" ? "Copied to your clipboard" :
        state === "failed" ? "Select the line and copy it manually" : "Click to copy this line";
    }
    function open(trigger) {
      clearTimeout(timer);
      if (anchor === trigger) return;
      close();
      anchor = trigger;
      trigger.parentElement.append(panel);
      trigger.setAttribute("aria-expanded","true");
      panel.hidden = false;
      panel.classList.toggle("below", trigger === top || trigger.getBoundingClientRect().top < panel.offsetHeight + 86);
      render();
    }
    function leave() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!panel.matches(":hover") && !anchor?.matches(":hover,:focus-visible") &&
            !window.getSelection()?.containsNode(panel,true)) close();
      },200);
    }
    panel.hidden = true;
    top.hidden = false;
    for (const trigger of triggers) {
      trigger.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") open(trigger); });
      trigger.addEventListener("focus", () => { if (trigger.matches(":focus-visible")) open(trigger); });
      trigger.addEventListener("pointerleave",leave);
      trigger.addEventListener("blur",leave);
      trigger.addEventListener("click", e => {
        if (trigger === button && !e.isTrusted && anchor === top) return;
        open(trigger);
        if (trigger === top) button.click();
      });
    }
    panel.addEventListener("pointerleave",leave);
    panel.addEventListener("click", () => {
      if (window.getSelection()?.isCollapsed && panel.dataset.result !== "failed") button.click();
    });
    document.addEventListener("pointerdown", e => {
      if (anchor && !panel.contains(e.target) && !anchor.contains(e.target)) close();
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    new MutationObserver(render).observe(button,{ attributes:true, attributeFilter:["data-copy-state"] });
  }

  function init() {
    effortPreview();
    // All buttons share one clipboard. A late denial for an earlier click
    // must never trigger a second copy over a newer prompt or command.
    let latest;
    for (const btn of document.querySelectorAll("button[data-copy-target]")) {
      const target = document.getElementById(btn.getAttribute("data-copy-target"));
      const status = document.getElementById(btn.getAttribute("data-copy-status"));
      if (!target) continue;
      btn.hidden = false;
      btn.addEventListener("click", async function () {
        if (latest) {
          clearTimeout(latest.timer);
          latest.btn.removeAttribute("aria-busy");
          latest.btn.removeAttribute("data-copy-state");
          if (latest.status) latest.status.textContent = "";
        }
        const attempt = { btn, status, timer: undefined };
        latest = attempt;
        const focus = document.activeElement;
        const text = target.textContent.trim();
        btn.setAttribute("aria-busy", "true");
        let ok = false;
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            ok = true;
          } else {
            ok = fallbackCopy(target);
          }
        } catch {
          if (attempt !== latest) return;
          // Don't take the selection away from another control after a delay.
          if (!document.hidden && document.activeElement === focus) ok = fallbackCopy(target);
        }
        if (attempt !== latest) return;
        btn.removeAttribute("aria-busy");
        if (status) status.textContent = ok ? "Copied to clipboard." : "Copy failed: select the text and copy it by hand.";
        btn.setAttribute("data-copy-state", ok ? "copied" : "failed");
        // Keep failures visible until the next attempt.
        if (ok) attempt.timer = setTimeout(() => {
          btn.removeAttribute("data-copy-state");
          if (status) status.textContent = "";
        }, 2000);
      });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
