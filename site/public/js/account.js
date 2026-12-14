(() => {
  const find = selector => document.querySelector(selector);
  const menu = find("[data-user-menu]");
  const settings = find("[data-settings]");
  const signin = find("[data-sign-in]");
  const csrf = () => document.cookie.match(/(?:^|;\s*)__Host-sphincs_csrf=([a-zA-Z0-9_-]+)/)?.[1];
  // Pin the CSRF challenge at load. A different login in another tab must not receive these edits.
  const challenge = csrf();
  class Unauthorized extends Error {}
  const request = async (path, method = "GET", data = {}) => {
    const options = { method, cache:"no-store", credentials:"same-origin", redirect:"error", signal:AbortSignal.timeout(12000) };
    if (method !== "GET") {
      if (!challenge || challenge !== csrf()) throw Error();
      options.headers = { "Content-Type":"application/json", "X-CSRF-Token":challenge, "Idempotency-Key":crypto.randomUUID() };
      options.body = JSON.stringify(data);
    }
    const response = await fetch("/api/v1/" + path, options);
    if (response.status === 401) throw new Unauthorized();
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
      if (pending !== generation || challenge !== csrf()) return;
      requested = false;
      if (settings) {
        find("[data-profile-status]").textContent = "Public profile unavailable. New profiles appear after the next site update. Refresh access to check again.";
        const progress = find("[data-follow-progress]");
        if (progress) {
          progress.href = "/fleet/progress/#account=" + identity;
          progress.hidden = false;
        }
      }
    }
  }
  menu.addEventListener("toggle", () => { if (menu.open) checkProfile(); });
  // These public routes work even before the next profile build.
  function accountLinks(id) {
    for (const [selector, path] of [
      ["[data-menu-progress]", "/fleet/progress/#account="],
      ["[data-menu-rank]", "/leaderboards/#account="],
      ["[data-account-rank]", "/leaderboards/#account="],
    ]) {
      const link = find(selector);
      if (!link) continue;
      link.hidden = !id;
      if (id) link.href = path + id;
      else link.removeAttribute("href");
    }
  }
  function clear() {
    generation++;
    identity = undefined;
    accountLinks();
    requested = false;
    menu.querySelector("[data-profile]").href = "/settings/#profile";
    menu.open = false;
    menu.hidden = true;
    menu.querySelector("summary").setAttribute("aria-label","Account menu");
    for (const badge of document.querySelectorAll("[data-initials], [data-settings-avatar]")) badge.replaceChildren();
    for (const el of document.querySelectorAll("[data-login]")) el.textContent = "";
    signin.hidden = false;
    if (settings) {
      find("[data-preferences]").hidden = true;
      for (const el of document.querySelectorAll("[data-tier], [data-assignments], [data-access-reasons], [data-access-next], [data-recheck], [data-access-status], [data-task-preview]")) el.replaceChildren();
      resetPreview();
      const refresh = find("[data-refresh-access]");
      if (refresh) refresh.onclick = null;
      find("[data-preferences] [data-profile]").hidden = true;
      for (const work of document.querySelectorAll("[data-account-work]")) {
        work.hidden = true;
        work.removeAttribute("href");
      }
      const progress = find("[data-follow-progress]");
      if (progress) {
        progress.hidden = true;
        progress.removeAttribute("href");
      }
      find("[data-profile-status]").textContent = "";
      find("[data-welcome]").hidden = false;
      find("[data-preference-form]").reset();
      resetAssignments();
      resetPulls();
      resetAttention();
      resetSessions();
      find("#session-search").value = "";
      find("[data-session-status]").textContent = "";
    }
  }
  async function welcome(unconfirmed = false) {
    clear();
    if (!settings) return;
    const message = find("[data-auth-message]");
    const fallback = find("[data-auth-fallback]");
    const heading = find("[data-login-heading]");
    const retry = find("[data-check-login]");
    retry.onclick = unconfirmed ? load : () => welcome();
    retry.textContent = unconfirmed ? "Retry session check" : "Check again";
    if (unconfirmed) {
      heading.textContent = "Couldn’t check your session";
      message.textContent = "Your browser may still be signed in. Check your connection and try again.";
      fallback.hidden = false;
      return;
    }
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
  // Keep the actual forms mounted so Back, Forward and navigation between
  // sections preserve edits. Only known internal anchors select a panel.
  function showSection(navigating = false) {
    const preferences = find("[data-preferences]");
    if (!preferences || preferences.hidden) return;
    const target = document.getElementById(location.hash.slice(1));
    const section = target?.closest(".settings-body > section") ?? find("#profile");
    for (const panel of preferences.querySelectorAll(".settings-body > section")) panel.hidden = panel !== section;
    for (const link of preferences.querySelectorAll("nav a")) {
      if (link.hash === "#" + section.id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    const detail = target?.matches("#outstanding, #preferences") && target;
    if (detail) {
      detail.focus();
      detail.scrollIntoView({block:"start"});
    } else if (navigating) {
      section.querySelector("h2").focus({preventScroll:true});
      if (preferences.getBoundingClientRect().top < 0) preferences.scrollIntoView({block:"start"});
    }
  }
  if (settings) {
    window.addEventListener("hashchange", () => showSection(true));
    const result = find("[data-sign-in-result]");
    // Only display fixed messages. Outcomes never establish identity or grant access.
    if (result && (location.hash === "#signin-cancelled" || location.hash === "#signin-failed")) {
      result.textContent = location.hash === "#signin-cancelled"
        ? "GitHub sign-in canceled. No new account was connected."
        : "GitHub sign-in didn’t finish. Try again or check service status.";
      result.hidden = false;
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  }
  // Ignore a read that began before a successful preference change.
  let preferenceVersion = 0;
  let profileDependent = false;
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
      const started = generation;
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
        if (started !== generation) return;
        preferenceVersion++;
        result.textContent = "Public preferences saved.";
        if (!profileDependent) return;
        result.textContent += " Refresh access to check for a new task match.";
        resetPreview();
        const next = find("[data-access-next]");
        if (next) next.textContent = "Preferences changed. Refresh access for a current task preview.";
      } catch {
        if (started === generation) result.textContent = "Could not confirm changes. Reload to check before trying again.";
      }
      finally { submit.disabled = false; }
    };
  }
  // Only an explicit check reads the private list. Optional advisory queues
  // are shared suggestions and cannot explain why this account is waiting.
  const attention = find("[data-attention]");
  const attentionLabels = new Map([
    ["failing-pr","Failing pull request checks"],
    ["overdue-lease","Assignment past deadline"],
    ["stale-lease","Missed agent check-ins"],
    ["stuck-lease","Progress needs attention"],
  ]);
  function resetAttention() {
    if (!attention) return;
    attention.hidden = true;
    find("[data-check-attention]").onclick = null;
    find("[data-attention-items]").replaceChildren();
    find("[data-attention-status]").textContent = "";
  }
  function enableAttention() {
    if (!attention) return;
    const button = find("[data-check-attention]");
    const status = find("[data-attention-status]");
    const list = find("[data-attention-items]");
    attention.hidden = false;
    button.onclick = async () => {
      const pending = generation;
      const active = () => generation === pending && challenge === csrf();
      if (!active()) return;
      button.disabled = true;
      status.textContent = "Checking outstanding work…";
      list.hidden = true;
      list.replaceChildren();
      try {
        const {blocking_obligations:items} = await request("me/attention");
        if (!active()) return;
        if (!Array.isArray(items) || items.some(item => typeof item?.blocks_leasing !== "boolean")) throw Error();
        const blocked = items.filter(item => item.blocks_leasing).length;
        items.sort((a,b) => Number(b.blocks_leasing) - Number(a.blocks_leasing));
        const rows = document.createDocumentFragment();
        for (const item of items) {
          const row = document.createElement("li");
          const title = document.createElement("strong");
          title.textContent = attentionLabels.get(item.kind) ?? "Check your agent chat for details";
          row.append(title);
          const pr = item.kind === "failing-pr" && typeof item.object === "string" && /^PR#([1-9][0-9]*)$/.exec(item.object);
          if (pr) {
            const link = document.createElement("a");
            link.href = attention.dataset.repo + "/pull/" + pr[1] + "/checks";
            link.textContent = "View checks for " + item.object + " ↗";
            row.append(link);
          } else if (typeof item.object === "string" && /^LSE-\d+$/.test(item.object)) {
            row.append(item.object);
          }
          const detail = document.createElement("small");
          const since = typeof item.since === "string" ? Date.parse(item.since) : NaN;
          detail.textContent = (item.blocks_leasing ? "Blocks new assignments" : "Needs attention · No block yet") +
            (Number.isFinite(since) ? " · Since " + utc(since) : "");
          row.append(detail);
          rows.append(row);
        }
        list.replaceChildren(rows);
        list.hidden = !items.length;
        status.textContent = (items.length ? items.length + (items.length === 1 ? " item needs attention" : " items need attention") +
          " · " + blocked + (blocked === 1 ? " blocks" : " block") + " new assignments" :
          "No outstanding items reported. Task availability still depends on eligibility, limits and matching work.") + " · Checked " + utc(Date.now());
      } catch {
        if (active()) status.textContent = "Outstanding work unavailable. Check your agent chat or try again.";
      } finally {
        button.disabled = false;
      }
    };
  }
  // Account details come from /me, never the public roster or a task title.
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  const utc = ms => new Date(ms).toISOString().slice(0,19).replace("T"," ") + " UTC";
  const requirementLabels = new Map([
    ["account_age_days","GitHub account age in days"],
    ["min_contributions","Public contributions"],
    ["min_distinct_months","Months with public contributions"],
  ]);
  const previewMessages = new Map([
    ["repository-busy", "The repository has reached its open pull request threshold. New research is paused. No review matched this preview."],
    ["account-busy", "Your account has reached its open pull request limit. No review matched this preview. Check your open requests under Task access."],
    ["paused", "The service has paused new assignments. Check service status before trying again."],
    ["attention-required", "Outstanding work blocks new assignments."],
    ["restricted", "This account cannot request a new assignment right now. Check the latest message in your agent chat."],
    ["limit-reached", "An account limit is blocking new assignments. Refresh access later."],
    ["preferences", "No task matched this preview. At least one required a different research track or a tool missing from your saved preferences. Your agent can request different tracks or tools."],
    ["no-match", "No task matched this account at the last check. Your agent may use different preferences. If an automatic run is already waiting, leave that session open."],
    ["board-only", "The preview found a possible match without a separate task page. Your agent still needs an assignment."],
  ]);
  const previewLinks = new Map([
    ["repository-busy", ["/status/#budget-h", "See repository limits →"]],
    ["attention-required", ["#outstanding", "See outstanding work →"]],
    ["preferences", ["#preferences", "Review task preferences →"]],
    ["board-only", ["/board/", "Browse the board →"]],
  ]);
  function resetPreview() {
    const preview = find("[data-task-preview]");
    if (preview) {
      preview.hidden = true;
      preview.removeAttribute("href");
    }
    const guidance = find("[data-preview-guidance]");
    if (guidance) {
      guidance.hidden = true;
      guidance.textContent = "";
    }
  }
  // Only settings requests lease details. Use the published catalog for task
  // links because generated assignments may have no static task page.
  const assignmentPanel = find("[data-assignment-summary]");
  let assignmentTitles;
  function assignmentCatalog() {
    return assignmentTitles ??= new Map(JSON.parse(assignmentPanel?.dataset?.catalog || "[]"));
  }
  function assignmentLink(task) {
    return assignmentCatalog().has(task) ? "/node/" + task + "/" : "/board/task/#task=" + task;
  }
  const accountPath = assignmentPanel ? "me?assignments=1" : "me";
  const pullsPanel = find("[data-open-pulls]");
  function resetPulls() {
    if (!pullsPanel) return;
    pullsPanel.hidden = true;
    pullsPanel.open = false;
    find("[data-pull-summary]").textContent = "";
    find("[data-pull-time]").textContent = "";
    find("[data-pull-list]").replaceChildren();
  }
  function showPulls(data) {
    const expanded = pullsPanel?.open;
    resetPulls();
    if (!pullsPanel || !data) return;
    const {total,items,checked_at} = data;
    const time = value => typeof value === "string" ? Date.parse(value) : NaN;
    const checked = time(checked_at);
    if (!Number.isFinite(checked) || count(total) === null || !Array.isArray(items) || items.length !== Math.min(total,100)) return;
    const seen = new Set();
    const rows = [];
    let failures = 0;
    for (const item of items) {
      if (!item || !Number.isSafeInteger(item.pr) || item.pr < 1 || seen.has(item.pr)) return;
      seen.add(item.pr);
      const updated = time(item.updated_at);
      const failing = item.failing_since !== null;
      if (!(updated <= checked) || (failing && !(time(item.failing_since) <= updated))) return;
      const row = document.createElement("li");
      const url = pullsPanel.dataset.repo + "/pull/" + item.pr;
      const pull = document.createElement("a");
      pull.href = url;
      pull.textContent = "PR #" + item.pr;
      const checks = document.createElement("a");
      checks.href = url + "/checks";
      checks.textContent = "Checks";
      checks.setAttribute("aria-label","Checks for PR #" + item.pr);
      const note = document.createElement("small");
      note.textContent = failing ? "Failure recorded since " + utc(time(item.failing_since)) : "Last update recorded " + utc(updated);
      if (failing) failures++;
      row.append(pull,checks,note);
      rows.push(row);
    }
    find("[data-pull-summary]").textContent = "Open pull requests · " + total +
      (failures ? " · " + (failures === items.length && total > failures ? "At least " : "") + failures + " with recorded failures" : "");
    find("[data-pull-time]").textContent = (total > items.length ? "Showing " + items.length + " of " + total + " · " : "") + "Checked " + utc(checked);
    find("[data-pull-list]").replaceChildren(...rows);
    pullsPanel.open = expanded;
    pullsPanel.hidden = false;
  }
  function resetAssignments() {
    if (!assignmentPanel) return;
    assignmentPanel.hidden = true;
    find("[data-assignment-time]").textContent = "";
    find("[data-assignment-first]").replaceChildren();
    find("[data-assignment-rest]").replaceChildren();
    const more = find("[data-assignment-more]");
    more.hidden = true;
    more.open = false;
    more.querySelector("summary").textContent = "";
  }
  function showAssignments(data,active) {
    resetAssignments();
    if (!assignmentPanel || !data || active === null) return;
    const {items,latest_ended:ended} = data;
    const stamp = value => typeof value === "string" ? Date.parse(value) : NaN;
    const checked = stamp(data.checked_at);
    if (!Number.isFinite(checked) || !Array.isArray(items) || items.length !== Math.min(active,100) ||
        (active && ended)) return;
    if (!active && ended === null) {
      find("[data-assignment-time]").textContent = "No assignments are active. None ended in the past seven days. Checked " + utc(checked);
      assignmentPanel.hidden = false;
      return;
    }
    if (!active && !ended) return;
    const seen = new Set();
    function entry(lease) {
      if (!lease || typeof lease.id !== "string" || !/^LSE-\d+$/.test(lease.id) || seen.has(lease.id) ||
          typeof lease.task !== "string" || !/^(?:TASK-\d+|unsolicited-finding)$/.test(lease.task)) return null;
      seen.add(lease.id);
      const item = document.createElement("li");
      const title = assignmentCatalog().get(lease.task);
      const label = document.createElement("a");
      label.href = assignmentLink(lease.task);
      label.textContent = lease.task + (title ? " · " + title : "");
      item.append(label);
      function line(text) {
        const part = document.createElement("small");
        part.textContent = text;
        item.append(part);
      }
      if (ended) {
        const at = stamp(lease.ended_at);
        const state = new Map([["released","Released"],["expired","Expired"],["fulfilled","Fulfilled"]]).get(lease.state);
        if (!state || !(at <= checked && at > checked - 7*86400000)) return null;
        line(lease.id + " · " + state + " " + utc(at));
      } else {
        const issued = stamp(lease.issued_at);
        const last = stamp(lease.last_heartbeat_at);
        const due = Math.min(stamp(lease.expires_at),stamp(lease.hard_deadline));
        if (!(issued <= last && last <= checked && due >= issued)) return null;
        line(lease.id + " · Started " + utc(issued));
        line(last === issued ? "No later check-in recorded." : "Last check-in " + utc(last));
        line((due <= checked ? "Deadline passed · " : "Due ") + utc(due));
        if (due <= checked) line("Still counted toward your limit. Check outstanding work.");
      }
      return item;
    }
    const rows = (ended ? [ended] : items).map(entry);
    if (rows.some(row => !row)) return;
    const heading = ended ? "Last assignment to end in the past seven days" :
      active === 1 ? "Assignment at last check" : (active > rows.length ? "First " + rows.length + " of " + active + " · " : "") + "Earliest deadline first";
    find("[data-assignment-time]").textContent = heading + " · Checked " + utc(checked);
    find("[data-assignment-first]").replaceChildren(...rows.slice(0,3));
    if (rows.length > 3) {
      const more = find("[data-assignment-more]");
      more.querySelector("summary").textContent = "Show " + (rows.length-3) + " more";
      find("[data-assignment-rest]").replaceChildren(...rows.slice(3));
      more.hidden = false;
    }
    assignmentPanel.hidden = false;
  }
  function showAccess(me) {
    const eligible = me.eligible === true;
    profileDependent = eligible && me.counters?.active_leases === 0 &&
      [undefined, "suggested", "no-match", "preferences", "board-only", "account-busy", "repository-busy"].includes(me.preview_status);
    const observer = me.eligible === false;
    const tier = me.effective_tier ?? me.tier;
    const active = count(me.counters?.active_leases);
    const fulfilled = count(me.counters?.fulfilled_leases);
    const limit = count(me.limits?.leases);
    find("[data-tier]").textContent = (typeof tier === "string" ? tier : "Tier unavailable") +
      (eligible ? " · Meets the task tier requirement" : observer ? " · Observer" : " · Eligibility unavailable");
    find("[data-assignments]").textContent = (me.assignments ? "Counted toward your limit · " : "Active assignments · ") + (active ?? "Unavailable") +
      (limit === null ? "" : " of " + limit) + " · Fulfilled · " + (fulfilled ?? "Unavailable");
    showAssignments(me.assignments,active);
    showPulls(me.open_pulls);
    const detail = find("[data-access-detail]");
    if (!detail) return;
    const checked = Date.parse(me.assignments?.checked_at);
    const now = Number.isFinite(checked) ? checked : Date.now();
    const reasons = find("[data-access-reasons]");
    reasons.replaceChildren();
    function reason(message) {
      const row = document.createElement("li");
      row.textContent = message;
      reasons.append(row);
    }
    const next = find("[data-access-next]");
    const preview = find("[data-task-preview]");
    resetPreview();
    find("[data-observer-help]").hidden = !observer;
    find("[data-agent-invitation]").hidden = !eligible;
    find("[data-wait-link]").hidden = !eligible;
    const recheck = find("[data-recheck]");
    recheck.textContent = "";
    if (observer) {
      next.textContent = "Task access is unavailable. Stop before setup. You can still browse and ask questions.";
      const age = me.account_age;
      const target = Date.parse(age?.reaches_at);
      const ageKnown = Number.isFinite(checked) && Number.isFinite(target) &&
        count(age?.days) !== null && count(age?.required) > 0 &&
        Math.floor((checked-target)/86400000) === age.days-age.required;
      let waitingForAge = false;
      for (const item of Array.isArray(me.missing_requirements) ? me.missing_requirements : []) {
        const label = requirementLabels.get(item?.requirement);
        if (item?.requirement === "account_age_days" && ageKnown && age.required === Math.ceil(item.required)) {
          waitingForAge = target > now;
          reason(waitingForAge
            ? "GitHub account age · " + age.days + " of " + age.required + " days. The account reaches this age on " + utc(target) + "."
            : "The account reached " + age.required + " days on " + utc(target) + ". The last tier check still lists age as missing.");
          continue;
        }
        if (label && count(item.current) !== null && count(item.required) !== null && item.current < item.required)
          reason(label + " · " + item.current + " of " + item.required + " required at the last eligibility check.");
      }
      const after = Date.parse(me.recheck_after);
      recheck.textContent = waitingForAge && (me.recheck_after === null || after < target)
        ? "A tier recheck before that time won’t satisfy the age requirement." +
          (after > now ? " The daily recheck quota resets earlier, on " + utc(after) + "." : "")
        : Number.isFinite(after) && after > now
        ? "Next tier recheck available from " + utc(after) + ". This is the quota reset, not a promise of eligibility."
        : me.recheck_after === null || Number.isFinite(after)
          ? "You can ask your agent for a tier recheck if your GitHub account now meets the requirements."
          : "Recheck time unavailable. Check the eligibility message in your agent chat.";
    } else if (eligible) {
      const cooldown = Date.parse(me.cooldown_until);
      const full = active !== null && limit !== null && active >= limit;
      if (full) reason(limit === 0 ? "Your assignment limit is currently zero." :
        "You’ve reached your assignment limit. Check existing assignments before starting more work.");
      if (cooldown > now) reason("Next-task requests are on cooldown until " + utc(cooldown) + ".");
      if (me.probation === true) reason("Probation limits assignments that can produce findings.");
      const task = me.next_action?.task;
      const status = me.preview_status;
      const guidance = find("[data-preview-guidance]");
      const message = previewMessages.get(status);
      if (guidance && message && !(status === "limit-reached" && (full || cooldown > now)) &&
          (!active || !["board-only","preferences","no-match"].includes(status))) {
        guidance.textContent = message;
        const destination = previewLinks.get(status);
        if (destination) {
          const link = document.createElement("a");
          [link.href,link.textContent] = destination;
          guidance.append(" ",link);
        }
        guidance.hidden = false;
      }
      if (!full && !(cooldown > now) && active === 0 && (status === undefined || status === "suggested") &&
          me.next_action?.code === "first-task" &&
          typeof task === "string" && /^TASK-\d+$/.test(task)) {
        preview.href = assignmentLink(task);
        preview.textContent = "Preview " + task + " →";
        preview.hidden = false;
      }
      next.textContent = active && assignmentPanel && !assignmentPanel.hidden ? "For missed check-ins or overdue tasks, check outstanding work under Your agents." :
        active ? "Follow your assignments under Your agents. An assignment alone doesn’t show whether your agent is running." :
        !preview.hidden ? "The API suggests a first task. It can change before your agent finishes setup." :
        guidance && !guidance.hidden ? "This preview uses your saved preferences and reserves no work." :
        "Check the latest message in your agent chat. Eligibility alone doesn’t guarantee a matching assignment.";
    } else next.textContent = "Check your agent chat for the eligibility result before setup.";
    reasons.hidden = !reasons.childElementCount;
    detail.hidden = false;
    find("[data-access-status]").textContent = "Account checked " + utc(now);
  }
  function enableAccessRefresh(login) {
    const button = find("[data-refresh-access]");
    if (!button) return;
    button.hidden = false;
    button.onclick = async () => {
      const pending = generation;
      const version = preferenceVersion;
      const status = find("[data-access-status]");
      const previous = status.textContent;
      button.disabled = true;
      status.textContent = "Refreshing account details…";
      try {
        const me = await request(accountPath);
        if (pending !== generation) return;
        if (challenge !== csrf() || me.id !== identity || me.login !== login) {
          clear();
          location.reload();
          return;
        }
        if (version !== preferenceVersion) {
          status.textContent = "Preferences changed during the check. Refresh access again.";
          return;
        }
        showAccess(me);
        void checkProfile();
      } catch (error) {
        if (pending === generation) {
          if (error instanceof Unauthorized) return welcome();
          resetAssignments();
          resetPulls();
          status.textContent = "Refresh unavailable. " + (previous.startsWith("Account checked") ? previous : "Showing the previous account details.");
          resetPreview();
          find("[data-access-next]").textContent = "These details may be out of date. Check your agent chat before continuing.";
        }
      } finally {
        button.disabled = false;
      }
    };
  }
  async function load() {
    if (!challenge) return welcome();
    if (settings) {
      find("[data-login-heading]").textContent = "Checking your session…";
      find("[data-auth-message]").textContent = "";
      find("[data-browser-login]").hidden = true;
      find("[data-auth-fallback]").hidden = true;
    }
    const pending = generation;
    try {
      const me = await request(accountPath);
      if (pending !== generation) return;
      if (challenge !== csrf() || !/^[a-zA-Z0-9-]{1,39}$/.test(me.login)) throw Error();
      for (const el of document.querySelectorAll("[data-login]")) el.textContent = "@" + me.login;
      if (!Number.isSafeInteger(me.id) || me.id < 1) throw Error();
      identity = me.id;
      accountLinks(identity);
      const initials = me.login.slice(0,2).toUpperCase();
      for (const badge of document.querySelectorAll("[data-initials], [data-settings-avatar]")) {
        badge.textContent = initials;
        const avatar = new Image(96, 96);
        avatar.className = "contributor-mark";
        avatar.alt = "";
        avatar.referrerPolicy = "no-referrer";
        avatar.onerror = () => avatar.remove();
        avatar.src = "https://avatars.githubusercontent.com/u/" + identity + "?s=96";
        badge.append(avatar);
      }
      menu.querySelector("summary").setAttribute("aria-label","Account menu for @" + me.login);
      signin.hidden = true;
      menu.hidden = false;
      if (!settings) return;
      void checkProfile();
      const work = find("[data-account-work]");
      if (work) {
        work.href = "/fleet/#participant=" + me.login;
        work.hidden = false;
      }
      showAccess(me);
      enableAccessRefresh(me.login);
      enableAttention();
      edit(me.capability ?? {});
      find("[data-welcome]").hidden = true;
      find("[data-preferences]").hidden = false;
      showSection();
    } catch (error) {
      if (pending !== generation) return;
      if (challenge !== csrf()) {
        clear();
        if (settings) location.reload();
        return;
      }
      // A missed response cannot establish that the current session expired.
      return welcome(!(error instanceof Unauthorized));
    }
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
  document.addEventListener("click", e => { if (!menu.contains(e.target) || e.target.closest("a[href]")) menu.open = false; });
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
