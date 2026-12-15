(() => {
  const panel = document.querySelector("[data-live-task]");
  if (!panel) return;
  const get = key => panel.querySelector("[data-" + key + "]");
  const heading = panel.querySelector("h1");
  const status = panel.querySelector('[role="status"]');
  const details = panel.querySelector("section");
  const links = get("resources");
  const evidence = new Map(JSON.parse(panel.dataset.evidence));
  const claimPages = JSON.parse(panel.dataset.claimPages || "[]");
  const questions = new Set(JSON.parse(panel.dataset.questions || "[]"));
  const questionPages = JSON.parse(panel.dataset.questionPages || "[]");
  const taskPages = JSON.parse(panel.dataset.taskPages || "[]");
  const error = get("record-error");
  const button = panel.querySelector("button");
  const {published, kinds, states, tracks} = panel.dataset;
  const definitions = new Set(JSON.parse(published));
  const options = [kinds, states, tracks].map(value => new Set(JSON.parse(value)));
  const label = value => value.charAt(0).toUpperCase() + value.slice(1).replaceAll("-", " ");
  const utc = ms => new Date(ms).toISOString().slice(0,19).replace("T"," ") + " UTC";
  const count = n => Number.isSafeInteger(n) && n >= 0;
  let generation = 0, expiry, pending;
  // Respect the service delay across fragment changes. Never request a task
  // automatically on expiry or restore a previous task's occupancy.
  let retryAt = 0;
  function waitForRetry(current) {
    if (current !== generation) return;
    const remaining = retryAt - Date.now();
    if (remaining <= 0) {
      button.removeAttribute("aria-disabled");
      status.textContent = "Refresh the task to check current occupancy.";
      return;
    }
    status.textContent = "Task details unavailable. Retry after " + new Date(retryAt).toUTCString() + ".";
    expiry = setTimeout(() => waitForRetry(current), Math.min(remaining,2147483647));
  }

  // A slow publication lookup must never overwrite a later task or hide
  // a successful API response. The page URL contains only a content hash.
  async function loadPage(ranges,id,apply) {
    const range = ranges.find(([first,last]) => first <= id && id <= last);
    if (!range) return;
    const current = generation;
    try {
      const hash = range[2];
      if (!/^[a-f0-9]{64}$/.test(hash)) throw Error();
      const response = await fetch("/board/records/" + hash + ".json", {
        credentials:"omit",redirect:"error",signal:AbortSignal.any([pending.signal,AbortSignal.timeout(6000)])});
      if (!response.ok) throw Error();
      const rows = await response.json();
      if (current !== generation) return;
      if (!Array.isArray(rows) || !rows.length) throw Error();
      apply(rows);
    } catch {
      if (current === generation && error) error.hidden = false;
    }
  }

  function showDefinition(id) {
    get("definition").href = "/node/" + id + "/";
    get("definition").hidden = false;
  }

  function showQuestion(task) {
    const id = task.subject;
    if (task.review_withheld || task.kind !== "lead-research" || task.synthetic !== true || task.flagged !== false ||
        typeof id !== "string" || !/^LEAD-auto-[A-Z]+-[A-Za-z0-9-]+-\d+$/.test(id)) return;
    function show() {
      const link = get("follow-up-link");
      link.href = "/leads/" + id + "/";
      link.hidden = false;
    }
    if (questions.has(id)) show();
    else void loadPage(questionPages,id,rows => { if (rows.includes(id)) show(); });
  }

  function showReview(task) {
    if (task.review_withheld || task.kind !== "finding-review" || task.synthetic !== true || task.flagged !== false ||
        typeof task.subject !== "string" || !Array.isArray(task.targets) || task.targets.length !== 1) return;
    const match = /^(FND-\d+)(#escalation)?$/.exec(task.subject);
    if (!match || task.targets[0] !== match[1]) return;
    const id = match[1], escalation = !!match[2];
    const record = evidence.get(id);
    if (record && record.baseline !== task.baseline) return;
    const review = task.finding_review;
    if (review !== undefined && (review?.finding !== id || review.escalation !== escalation ||
        !Number.isSafeInteger(review.round) || review.round < 1)) return;

    const progress = task.escalation_progress;
    const panel = get("escalation");
    if (panel && escalation && review && progress && count(progress.required) && progress.required > 0 &&
        progress.required <= task.slots && count(progress.merged) && progress.merged <= task.fulfilled) {
      get("escalation-summary").textContent = "Task API · Round " + review.round + " · " +
        progress.merged + " merged · " + progress.required + " required · " + task.fulfilled + " submitted";
      const meter = get("escalation-meter");
      meter.max = progress.required;
      meter.value = Math.min(progress.merged,progress.required);
      panel.hidden = false;
    }
    if (record) showEvidence(id,review,escalation,record);
    else void loadPage(claimPages,id,rows => {
      if (!rows.every(row => Array.isArray(row) && row.length === 2 && /^FND-\d+$/.test(row[0]))) throw Error();
      const matches = rows.filter(row => row[0] === id);
      if (!matches.length) return;
      const item = matches[0][1];
      if (matches.length !== 1 || typeof item?.baseline !== "string" ||
          (item.gap ? typeof item.gap !== "string" : !count(item.reviewers) || !count(item.round) ||
            !item.round || typeof item.state !== "string" || !item.state) ||
          (item.decision && (!Array.isArray(item.decision) || typeof item.decision[1] !== "string" ||
            !(/^DEC-\d+$/.test(item.decision[0]) || item.decision[0] === "auto-h-" + id)))) throw Error();
      if (item.baseline === task.baseline) showEvidence(id,review,escalation,item);
    });
  }

  function showEvidence(id,review,escalation,record) {
    const url = "/findings/" + id + "/";
    get("claim").href = url;
    get("claim").textContent = "Claim " + id + " →";
    get("votes").href = url + "#quorum-h";
    get("reviews").href = url + "#reviews-h";
    get("round").textContent = (escalation ? "Escalation" : "Initial review") +
      (review ? " · Assignment round " + review.round : " · Assignment round unreported");
    const sameRound = review && record.round === review.round;
    get("outcome").textContent = record.gap ? "Published record · " + record.gap :
      "Published round " + record.round + " · " + label(record.state) + " · " + record.reviewers +
      (record.reviewers === 1 ? " counted reviewer" : " counted reviewers") +
      (review && !sameRound ? ". This published result covers a different round." : "");
    const decision = get("decision");
    decision.hidden = !sameRound || !record.decision;
    if (!decision.hidden) {
      decision.href = url + "#" + record.decision[0];
      decision.textContent = record.decision[1] + " →";
    }
    get("review").hidden = false;
  }

  function display(task, id) {
    // Read only display fields. Assignment identities and lease IDs stay out of this view.
    if (task?.id !== id || !options[0].has(task.kind) || !options[1].has(task.state) ||
        !options[2].has(task.skill_track) || !["T0","T1","T2","T3","E","M"].includes(task.min_tier) ||
        typeof task.title !== "string" || !task.title.trim() || task.title.length > 512 ||
        ![task.active,task.fulfilled,task.slots].every(count) ||
        !Array.isArray(task.tools_needed) || task.tools_needed.some(t => typeof t !== "string" || !t.trim()) ||
        typeof task.available_at !== "string" || !Number.isFinite(Date.parse(task.available_at)) ||
        (task.baseline !== undefined && task.baseline !== null && typeof task.baseline !== "string")) throw Error();
    heading.textContent = task.title;
    get("kind").textContent = label(task.kind);
    get("state").textContent = label(task.state);
    get("baseline").textContent = task.baseline ? "Baseline " + task.baseline : "Baseline unreported";
    get("active").textContent = String(task.active);
    get("fulfilled").textContent = String(task.fulfilled);
    get("slots").textContent = task.slots ? String(task.slots) : "None";
    get("track").textContent = label(task.skill_track);
    get("tier").textContent = task.min_tier;
    get("tools").textContent = task.tools_needed.join(", ") || "None listed";
    get("start").textContent = utc(task.available_at);
    showReview(task);
    showQuestion(task);
    details.hidden = false;
  }

  async function check() {
    const current = ++generation;
    pending?.abort();
    clearTimeout(expiry);
    const id = /^#task=(TASK-\d+|unsolicited-finding)$/.exec(location.hash)?.[1];
    if (error) error.hidden = true;
    heading.textContent = "Live task details";
    details.hidden = true;
    get("review").hidden = true;
    get("follow-up-link").hidden = true;
    if (get("escalation")) get("escalation").hidden = true;
    button.hidden = links.hidden = !id;
    get("id").textContent = id || "Public task";
    if (!id) {
      status.textContent = "Choose a task on the board to view its details.";
      return;
    }
    const path = "/api/v1/tasks/" + id;
    get("source").href = path;
    get("roster").href = "/fleet/#task=" + id;
    get("definition").hidden = true;
    if (definitions.has(id)) showDefinition(id);
    button.setAttribute("aria-disabled","true");
    status.textContent = "Checking the public task record…";
    pending = new AbortController();
    if (!definitions.has(id)) void loadPage(taskPages,id,rows => {
      if (!rows.every(row => typeof row === "string" && /^TASK-\d+$/.test(row))) throw Error();
      if (rows.includes(id)) showDefinition(id);
    });
    if (Date.now() < retryAt) return waitForRetry(current);
    try {
      const response = await fetch(path,{credentials:"omit",redirect:"error",cache:"no-store",
        signal:AbortSignal.any([pending.signal,AbortSignal.timeout(8000)])});
      if (current !== generation) return;
      if (response.status === 404) {
        status.textContent = "The Task API has no public record for this task.";
        return;
      }
      if (!response.ok) {
        retryAt = globalThis.sphincsRetryAfter?.(response) ?? (response.status === 429 ? Date.now()+60000 : 0);
        if (Date.now() < retryAt) return waitForRetry(current);
        throw Error();
      }
      const task = await response.json();
      if (current !== generation) return;
      display(task,id);
      const stamp = utc(Date.now());
      status.textContent = "Task API checked " + stamp + ".";
      expiry = setTimeout(() => {
        status.textContent = "Last checked " + stamp + ". Refresh for current occupancy.";
      },120000);
    } catch {
      if (current === generation) status.textContent = "Task details unavailable. Try refreshing or check service status.";
    } finally {
      if (current === generation && Date.now() >= retryAt) button.removeAttribute("aria-disabled");
    }
  }
  button.addEventListener("click", () => {
    if (button.getAttribute("aria-disabled") !== "true") void check();
  });
  window.addEventListener("hashchange",check);
  void check();
})();
