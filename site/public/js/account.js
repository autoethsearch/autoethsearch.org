(() => {
  const find = selector => document.querySelector(selector);
  const menu = find("[data-user-menu]");
  const settings = find("[data-settings]");
  const signin = find("[data-sign-in]");
  const csrf = () => document.cookie.match(/(?:^|;\s*)__Host-sphincs_csrf=([a-zA-Z0-9_-]+)/)?.[1];
  // Pin the CSRF challenge at load. A different login in another tab must not receive these edits.
  const challenge = csrf();
  const request = async (path, method = "GET", data = {}) => {
    const options = { method, cache:"no-store", credentials:"same-origin", redirect:"error", signal:AbortSignal.timeout(12000) };
    if (method !== "GET") {
      if (!challenge || challenge !== csrf()) throw Error();
      options.headers = { "Content-Type":"application/json", "X-CSRF-Token":challenge, "Idempotency-Key":crypto.randomUUID() };
      options.body = JSON.stringify(data);
    }
    const response = await fetch("/api/v1/" + path, options);
    if (!response.ok) throw Error();
    return response.json();
  };

  // Static profiles appear on the next site build. GitHub logins can change or be reused.
  // Check the stable numeric route only when a visitor needs it.
  let generation = 0;
  let identity;
  let requested = false;
  async function checkProfile() {
    if (!identity || requested) return;
    requested = true;
    const pending = generation;
    const href = "/people/u" + identity + "/";
    try {
      const response = await fetch(href, { method:"HEAD", credentials:"omit", cache:"no-store",
        redirect:"error", signal:AbortSignal.timeout(6000) });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) throw Error();
      if (pending !== generation || challenge !== csrf()) return;
      for (const el of document.querySelectorAll("[data-profile]")) el.href = href;
      if (settings) {
        find("[data-preferences] [data-profile]").hidden = false;
        const progress = find("[data-follow-progress]");
        if (progress) {
          progress.href = href + "#progress";
          progress.hidden = false;
        }
        find("[data-profile-status]").textContent = "";
      }
    } catch {
      if (settings && pending === generation && challenge === csrf())
        find("[data-profile-status]").textContent = "Public profile unavailable. New profiles appear after the next site update. Your settings work here.";
    }
  }
  menu.addEventListener("toggle", () => { if (menu.open) checkProfile(); });
  function clear() {
    generation++;
    identity = undefined;
    requested = false;
    menu.querySelector("[data-profile]").href = "/settings/#profile";
    menu.open = false;
    menu.hidden = true;
    menu.querySelector("summary").setAttribute("aria-label","Account menu");
    find("[data-initials]").textContent = "";
    for (const el of document.querySelectorAll("[data-login]")) el.textContent = "";
    signin.hidden = false;
    if (settings) {
      find("[data-preferences]").hidden = true;
      find("[data-preferences] [data-profile]").hidden = true;
      const progress = find("[data-follow-progress]");
      if (progress) {
        progress.hidden = true;
        progress.removeAttribute("href");
      }
      find("[data-profile-status]").textContent = "";
      find("[data-welcome]").hidden = false;
      find("[data-preference-form]").reset();
      resetSessions();
      find("#session-search").value = "";
      find("[data-session-status]").textContent = "";
    }
  }
  async function welcome() {
    clear();
    if (!settings) return;
    const message = find("[data-auth-message]");
    const fallback = find("[data-auth-fallback]");
    const heading = find("[data-login-heading]");
    if (heading) heading.textContent = "Sign in with GitHub";
    message.textContent = "Checking website sign-in…";
    find("[data-browser-login]").hidden = true;
    fallback.hidden = true;
    try {
      if ((await request("auth/browser")).settings !== true) throw Error();
      find("[data-browser-login]").hidden = false;
      message.textContent = challenge ? "Please sign in again to continue." : "";
    } catch {
      if (heading) heading.textContent = "Website sign-in unavailable";
      message.textContent = "You can still look up your public work or join with an agent. Check again to manage your settings.";
      fallback.hidden = false;
    }
  }
  if (settings) {
    const result = find("[data-sign-in-result]");
    // Only display fixed messages. Outcomes never establish identity or grant access.
    if (result && (location.hash === "#signin-cancelled" || location.hash === "#signin-failed")) {
      result.textContent = location.hash === "#signin-cancelled"
        ? "GitHub sign-in canceled. No new account was connected."
        : "GitHub sign-in didn’t finish. Try again or check service status.";
      result.hidden = false;
      history.replaceState(history.state, "", location.pathname + location.search);
    }
    find("[data-check-login]").onclick = welcome;
    const form = find("[data-lookup]");
    form.onsubmit = event => {
      event.preventDefault();
      const handle = form.querySelector("input").value.trim().replace(/^@/,"");
      if (/^[a-zA-Z0-9-]{1,39}$/.test(handle)) location.assign("/people/#handle=" + handle);
    };
    form.hidden = false;
  }
  function edit(capability) {
    const form = find("[data-preference-form]");
    const result = find("[data-save-result]");
    const submit = form.querySelector("button");
    const keys = ["tracks","tools","languages"];
    const budget = form.elements.namedItem("time_budget_minutes");
    const original = {};
    for (const key of keys) {
      const field = form.elements.namedItem(key);
      field.value = (capability[key] || []).join(", ");
      original[key] = field.value;
    }
    budget.value = capability.time_budget_minutes ?? "";
    form.onsubmit = async event => {
      event.preventDefault();
      submit.disabled = true;
      result.textContent = "Saving…";
      const cap = {};
      for (const key of keys) {
        const value = form.elements.namedItem(key).value;
        cap[key] = value === original[key] ? capability[key] ?? [] : value.split(",").map(x => x.trim()).filter(Boolean);
      }
      if (budget.value) cap.time_budget_minutes = budget.valueAsNumber;
      try {
        await request("me/profile", "PUT", {capability:cap});
        result.textContent = "Public preferences saved.";
      } catch { result.textContent = "Could not confirm changes. Reload to check before trying again."; }
      finally { submit.disabled = false; }
    };
  }
  async function load() {
    if (!challenge) return welcome();
    try {
      const me = await request("me");
      if (challenge !== csrf() || !/^[a-zA-Z0-9-]{1,39}$/.test(me.login)) throw Error();
      for (const el of document.querySelectorAll("[data-login]")) el.textContent = "@" + me.login;
      if (!Number.isSafeInteger(me.id) || me.id < 1) throw Error();
      identity = me.id;
      const initials = me.login.slice(0,2).toUpperCase();
      find("[data-initials]").textContent = initials;
      menu.querySelector("summary").setAttribute("aria-label",initials + " · Account menu for @" + me.login);
      signin.hidden = true;
      menu.hidden = false;
      if (!settings) return;
      void checkProfile();
      find("[data-tier]").textContent = me.tier + (me.eligible ? " · Eligible to claim tasks" : " · Observer");
      find("[data-assignments]").textContent = "Active assignments · " + me.counters.active_leases +
        " · Fulfilled · " + me.counters.fulfilled_leases;
      edit(me.capability ?? {});
      find("[data-welcome]").hidden = true;
      find("[data-preferences]").hidden = false;
    } catch { return welcome(); }
    find("[data-refresh-sessions]").onclick = () => sessions();
    await sessions();
  }
  function resetSessions() {
    find("[data-sessions]").replaceChildren();
    find("[data-session-pages]").hidden = true;
    find("[data-session-count]").textContent = "";
    find("[data-session-filter]").hidden = true;
    find("#session-search").oninput = null;
    for (const selector of ["[data-session-clear]","[data-session-prev]","[data-session-next]"]) find(selector).onclick = null;
  }
  async function sessions(disconnect) {
    const refresh = find("[data-refresh-sessions]");
    const status = find("[data-session-status]");
    const pending = generation;
    const active = () => pending === generation && challenge === csrf();
    if (!active()) return;
    refresh.disabled = true;
    resetSessions();
    status.textContent = disconnect ? "Disconnecting…" : "Checking sign-ins…";
    let confirmed = false;
    try {
      if (disconnect) {
        const result = await request("auth/sessions/" + disconnect,"DELETE");
        if (result.state !== "revoked" || result.session_id !== disconnect) throw Error();
        confirmed = true;
      }
      const data = await request("auth/sessions");
      if (!active()) return;
      showSessions(data.sessions,active);
      status.textContent = confirmed ? "Sign-in disconnected." : "Sign-ins updated.";
    } catch {
      if (!active()) return;
      status.textContent = !disconnect ? "Sign-ins unavailable. Try refreshing." : confirmed ?
        "Sign-in disconnected. Refresh to see the remaining sign-ins." : "Disconnect unconfirmed. Refresh to check.";
    } finally {
      refresh.disabled = false;
      if (disconnect && active()) refresh.focus();
    }
  }
  function showSessions(items,active) {
    const list = find("[data-sessions]");
    const search = find("#session-search");
    const prev = find("[data-session-prev]");
    const next = find("[data-session-next]");
    const size = 10;
    const entries = items.map(s => {
      const id = s.session_id;
      const valid = typeof id === "string" && /^ses_[a-zA-Z0-9_-]{16}$/.test(id);
      const label = s.current ? "This browser" : s.channel + (valid ? " · …" + id.slice(-6) : "");
      const started = "Started " + new Date(s.created_at).toISOString().slice(0,19).replace("T"," ") + " UTC";
      return {id,label,started,canEnd:valid && s.current === false,current:s.current === true};
    }).sort((a,b) => Number(b.current) - Number(a.current) || b.started.localeCompare(a.started));
    const paginate = entries.length > size || !!search.value;
    find("[data-session-filter]").hidden = !paginate;
    find("[data-session-pages]").hidden = !paginate;
    let offset = 0;
    function render() {
      const query = search.value.trim().toLowerCase();
      // Search only the text shown in this browser. Never send or store a lookup.
      const matches = query ? entries.filter(e => (e.label + " " + e.started).toLowerCase().includes(query)) : entries;
      prev.hidden = next.hidden = matches.length <= size;
      prev.disabled = offset === 0;
      next.disabled = offset + size >= matches.length;
      find("[data-session-count]").textContent = matches.length === 1 ? "1 sign-in" : matches.length ?
        (offset+1) + "–" + Math.min(offset+size,matches.length) + " of " + matches.length + " sign-ins" : "No matching sign-ins.";
      const fragment = document.createDocumentFragment();
      let cancel;
      for (const {id,label,started,canEnd} of matches.slice(offset,offset+size)) {
        const row = find("[data-session-row]").content.firstElementChild.cloneNode(true);
        row.querySelector("strong").textContent = label;
        row.querySelector("small").textContent = started;
        fragment.append(row);
        if (!canEnd) continue;
        const open = row.querySelector("[data-disconnect]");
        const panel = row.querySelector(".session-confirm");
        const back = row.querySelector("[data-cancel]");
        open.hidden = false;
        open.setAttribute("aria-label","Disconnect " + label);
        open.onclick = () => {
          cancel?.();
          open.hidden = true;
          panel.hidden = false;
          cancel = () => { panel.hidden = true; open.hidden = false; };
          back.focus();
        };
        back.onclick = () => { cancel(); open.focus(); };
        row.querySelector("[data-confirm]").onclick = () => {
          if (active() && row.isConnected) void sessions(id);
        };
      }
      list.replaceChildren(fragment);
    }
    search.oninput = () => { offset = 0; render(); };
    find("[data-session-clear]").onclick = () => { search.value = ""; offset = 0; render(); search.focus(); };
    prev.onclick = () => { offset -= size; render(); if (prev.disabled) next.focus(); };
    next.onclick = () => { offset += size; render(); if (next.disabled) prev.focus(); };
    render();
  }
  document.querySelectorAll("[data-sign-out]").forEach(button => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await request("auth/sessions/current","DELETE");
      clear();
      location.replace("/settings/");
    } catch {
      const result = button.closest("details") ? find("[data-account-error]") : find("[data-logout-result]");
      result.textContent = "Sign-out unconfirmed. Reload to check.";
      button.disabled = false;
    }
  }));
  document.addEventListener("click", e => { if (!menu.contains(e.target)) menu.open = false; });
  document.addEventListener("keydown", e => {
    if (menu.open && e.key === "Escape") { menu.open = false; menu.querySelector("summary").focus(); }
  });
  window.addEventListener("pageshow", e => { if (e.persisted) { if (settings) location.reload(); else load(); } });
  window.addEventListener("pagehide", clear);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && csrf() !== challenge) {
      clear();
      if (settings) location.reload();
    } });
  load();
})();
