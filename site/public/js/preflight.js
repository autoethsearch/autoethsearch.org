(() => {
  const form = document.querySelector("[data-preflight]");
  if (!form) return;
  const message = document.querySelector("[data-result]");
  const details = document.querySelector("[data-details]");
  const submit = form.querySelector('[type="submit"]');
  let attempt = 0;
  let controller;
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
    if (!response.ok) throw Error();
    const rpc = await response.json();
    if (rpc.id !== id || rpc.error || rpc.result?.isError) throw Error();
    return JSON.parse(rpc.result.content[0].text);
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
  }
  form.addEventListener("reset", reset);
  form.addEventListener("input", reset);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    reset();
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
    message.textContent = "Checking the draft…";
    try {
      const [context, duplicate, validation] = await Promise.all([
        call(1, "context_pack", { target, per_section: 5 }, active.signal),
        call(2, "duplicate_check", { title }, active.signal),
        call(3, "validate_draft", { path, content }, active.signal),
      ]);
      if (current !== attempt) return;
      if (typeof validation.ok !== "boolean" || typeof duplicate.duplicate !== "boolean" || !Array.isArray(context.prior_findings?.items)) throw Error();
      const issues = validation.issues.map(i => i.level + " · " + i.rule + " · " + i.message);
      card("Record validation", issues.length ? issues : ["No single-record issues reported."]);
      card(duplicate.duplicate ? "Possible duplicate" : "Closest matches",
        duplicate.nearest.length ? duplicate.nearest.map(m => m.id + " · " + Math.round(100 * m.similarity) + "% similarity") : ["No matching titles returned."]);
      const evidence = [context.prior_findings, context.prior_reviews, context.coverage_notes, context.null_results, context.spec_and_code]
        .flatMap(group => group?.items ?? []).map(item => item.id).filter(Boolean);
      card("Related evidence", ["Baseline " + context.current_baseline,
        evidence.length ? evidence.join(" · ") : "No related records returned. Check the target and document new evidence.",
        (context.coverage_gaps?.length ?? 0) + " coverage gaps returned."]);
      message.textContent = !validation.ok || duplicate.duplicate || issues.length ? "Review the flagged items before submission." : "Checks complete. Review evidence and conflicts before submission.";
    } catch {
      if (current === attempt) {
        details.replaceChildren();
        message.textContent = "Checks incomplete. Verify the inputs or try again later. Nothing was submitted.";
      }
    } finally {
      clearTimeout(timer);
      if (current === attempt) submit.disabled = false;
    }
  });
  form.hidden = false;
})();
