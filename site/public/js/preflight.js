(() => {
  const form = document.querySelector("[data-preflight]");
  if (!form) return;
  const message = document.querySelector("[data-result]");
  const details = document.querySelector("[data-details]");
  const submit = form.querySelector('[type="submit"]');
  let attempt = 0;
  let controller;
  let retryAt = 0;
  const retryMessage = () => "Checks on hold. Retry after " + new Date(retryAt).toUTCString() + ".";
  function reset() {
    attempt++;
    controller?.abort();
    details.replaceChildren();
    message.textContent = "";
    submit.disabled = false;
  }
  async function call(id, name, args, signal) {
    const response = await fetch("/api/v1/mcp", {
      method: "POST", credentials: "omit", redirect: "error", cache: "no-store", signal,
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
    });
    if (!response.ok) {
      const until = globalThis.sphincsRetryAfter?.(response) ?? (response.status === 429 ? Date.now()+60000 : 0);
      retryAt = Math.max(retryAt,until);
      throw Error();
    }
    const rpc = await response.json();
    if (rpc.id !== id || rpc.error || rpc.result?.isError) throw Error();
    return JSON.parse(rpc.result.content[0].text);
  }
  // Compare the entire set, including reference implementations. Several
  // pins can legitimately share one repository and commit.
  function sameRevisions(baseline) {
    const expected = JSON.parse(form.dataset.pins);
    if (!Array.isArray(expected) || !expected.length ||
        baseline?.current !== form.dataset.baseline || baseline.baseline !== form.dataset.baseline ||
        !Array.isArray(baseline.pins) || baseline.pins.length !== expected.length) return false;
    const remaining = new Map(expected.map(pin => [pin.id,pin]));
    for (const pin of baseline.pins) {
      const match = remaining.get(pin?.id);
      if (!match || pin.repo !== match.repo || pin.lane !== match.lane ||
          pin.object_format !== match.object_format || pin.commit !== match.commit) return false;
      remaining.delete(pin.id);
    }
    return remaining.size === 0;
  }
  function card(title, lines) {
    const box = document.createElement("section");
    box.className = "review-box";
    const heading = document.createElement("h2");
    heading.textContent = title;
    box.append(heading);
    for (const text of lines) {
      const row = document.createElement("p");
      row.textContent = text;
      box.append(row);
    }
    details.append(box);
    return box;
  }
  async function linkRecords(items, current, parent) {
    const signal = AbortSignal.any ? AbortSignal.any([parent,AbortSignal.timeout(6000)]) : parent;
    const routes = new Map(JSON.parse(form.dataset.records ?? "[]"));
    const ranges = JSON.parse(form.dataset.ranges ?? "[]");
    const pages = new Map();
    for (const {id} of items) {
      const hash = ranges.find(([lo,hi]) => lo <= id && id <= hi)?.[2];
      if (!hash || pages.has(hash) || !/^[0-9a-f]{64}$/.test(hash)) continue;
      pages.set(hash, (async () => {
        const response = await fetch("/join/preflight/"+hash+".json",{credentials:"omit",redirect:"error",signal});
        if (!response.ok) return;
        const bytes = await response.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-256",bytes);
        if (Array.from(new Uint8Array(digest),n => n.toString(16).padStart(2,"0")).join("") !== hash) return;
        for (const [id,route] of JSON.parse(new TextDecoder().decode(bytes))) routes.set(id,route);
      })());
    }
    await Promise.allSettled(pages.values());
    if (attempt !== current || signal.aborted) return;
    for (const {id,label} of items) {
      const route = routes.get(id);
      if (!["findings","leads","node"].includes(route) || !/^[\w-]+$/.test(id)) continue;
      const link = document.createElement("a");
      link.href = "/" + route + "/" + id + "/";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = id + " ↗";
      link.setAttribute("aria-label",id + " (opens in a new tab)");
      label.replaceWith(link);
    }
  }
  function recordList(box, rows, links, title) {
    if (!rows.length) return;
    if (title) {
      const heading = document.createElement("h3");
      heading.textContent = title;
      box.append(heading);
    }
    const list = document.createElement("ul");
    for (const row of rows) {
      if (typeof row?.id !== "string" || !row.id) continue;
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = row.id;
      item.append(label);
      links.push({id:row.id,label});
      if (Number.isFinite(row.similarity)) item.append(" · " + Math.round(100 * row.similarity) + "% similarity");
      if (row.baseline && row.baseline !== form.dataset.baseline) item.append(" · Different baseline (" + row.baseline + ")");
      list.append(item);
    }
    box.append(list);
  }
  form.addEventListener("reset", reset);
  form.addEventListener("input", reset);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    reset();
    if (Date.now() < retryAt) {
      message.textContent = retryMessage() + " No new requests were sent.";
      return;
    }
    const current = attempt;
    const target = form.querySelector("#subject").value.trim();
    const title = form.querySelector("#title").value.trim();
    const path = form.querySelector("#record").value.trim();
    const content = form.querySelector("#draft").value;
    if (!/^[A-Za-z0-9._/:-]+$/.test(target) || !title || !/^[A-Za-z0-9._/-]+\.md$/.test(path) || path.includes("..") || path.startsWith("/") || !content.trim()) {
      message.textContent = "Enter a task ID or path, title, relative Markdown path and draft."; return;
    }
    if (new TextEncoder().encode(content).length > 60000) {
      message.textContent = "Shorten the draft to 60,000 bytes or less."; return;
    }
    controller = new AbortController();
    const active = controller;
    const timer = setTimeout(() => active.abort(), 20000);
    submit.disabled = true;
    let sentDraft = false;
    message.textContent = "Checking the target and review baseline…";
    try {
      const [context, baseline] = await Promise.all([
        call(1, "context_pack", { target, per_section: 5 }, active.signal),
        call(4, "baseline", {}, active.signal),
      ]);
      if (current !== attempt) return;
      if (active.signal.aborted) throw Error();
      if (!form.dataset.baseline || context.current_baseline !== form.dataset.baseline || context.target !== target) {
        message.textContent = "The service did not confirm the requested target and review baseline. Your title and draft stayed in this browser. Check the pinned sources and reload the page before trying again.";
        return;
      }
      if (!sameRevisions(baseline)) {
        message.textContent = "The service could not confirm all pinned source revisions. Your title and draft stayed in this browser. Check the pinned sources and reload before trying again.";
        return;
      }
      if (!Array.isArray(context.prior_findings?.items)) throw Error();
      message.textContent = "Checking the draft…";
      sentDraft = true;
      const [duplicate, validation] = await Promise.all([
        call(2, "duplicate_check", { title }, active.signal),
        call(3, "validate_draft", { path, content }, active.signal),
      ]);
      if (current !== attempt) return;
      if (typeof validation.ok !== "boolean" || typeof duplicate.duplicate !== "boolean") throw Error();
      const issues = validation.issues.map(i => i.level + " · " + i.rule + " · " + i.message);
      card("Record validation", issues.length ? issues : ["No single-record issues reported."]);
      const links = [];
      const matches = card(duplicate.duplicate ? "Possible duplicate" : "Closest matches",
        duplicate.nearest.length ? [] : ["No matching titles returned."]);
      recordList(matches,duplicate.nearest,links);
      const evidence = card("Related evidence", ["Baseline " + context.current_baseline + " · " + baseline.pins.length + " pinned revisions matched.",
        (context.coverage_gaps?.length ?? 0) + " coverage gaps returned."]);
      const seen = new Set();
      for (const [heading,group] of [
        ["Findings",context.prior_findings],["Reviews and decisions",context.prior_reviews],
        ["Coverage notes",context.coverage_notes],["Null results",context.null_results],["Specification and code",context.spec_and_code],
      ]) {
        const rows = (group?.items ?? []).filter(row => {
          if (!row?.id || seen.has(row.id)) return false;
          seen.add(row.id);
          return true;
        });
        recordList(evidence,rows,links,heading);
      }
      if (!seen.size) {
        const empty = document.createElement("p");
        empty.textContent = "No related records returned. Check the target and document new evidence.";
        evidence.append(empty);
      }
      if (links.length) {
        const note = document.createElement("p");
        note.textContent = "Published records open in a new tab. IDs without a link could not be matched to a page here.";
        evidence.append(note);
        // Link enrichment is optional. Do not delay the validation result.
        linkRecords(links,current,active.signal).catch(() => {});
      }
      message.textContent = !validation.ok || duplicate.duplicate || issues.length ? "Review the flagged items before submission." : "Checks complete. Review evidence and conflicts before submission.";
    } catch {
      if (current === attempt) {
        details.replaceChildren();
        if (Date.now() < retryAt) {
          message.textContent = retryMessage() + (sentDraft
            ? " The draft was sent for checking. Nothing was published."
            : " Your title and draft stayed in this browser.");
          return;
        }
        message.textContent = sentDraft
          ? "Checks incomplete. Verify the inputs or try again later. Nothing was published."
          : "Could not check the target and baseline. Your title and draft stayed in this browser. Verify the target or try again later.";
      }
    } finally {
      clearTimeout(timer);
      if (current === attempt) submit.disabled = false;
    }
  });
  form.hidden = false;
})();
