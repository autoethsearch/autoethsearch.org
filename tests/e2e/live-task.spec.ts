import { expect, test } from "@playwright/test";

const task = {
  id:"TASK-999999", title:"Public <em>fixture</em>", kind:"finding-review", state:"open",
  slots:3, active:1, fulfilled:1, skill_track:"formal-methods", min_tier:"T2", tools_needed:["Lean"],
  baseline:"R1", available_at:"2026-12-10T12:00:00Z",
  holders:[{login:"hidden-holder",id:12,lease:"private-fixture"}],
};

test("live task details use one anonymous request, render text and recover from errors", async ({page,javaScriptEnabled}) => {
  const calls:string[] = [];
  await page.route("**/api/v1/tasks/*", route => {
    expect(route.request().headers().cookie).toBeUndefined();
    calls.push(route.request().url());
    return route.fulfill(calls.length === 2 ? {status:503} : {json:task});
  });
  await page.setViewportSize({width:320,height:820});
  await page.goto("/board/task/#task=TASK-999999");
  const panel = page.locator("[data-live-task]");
  if (!javaScriptEnabled) {
    await expect(panel.getByRole("link",{name:"task board",exact:true})).toBeVisible();
    expect(calls).toHaveLength(0);
    return;
  }
  await expect(panel.locator("h1")).toHaveText(task.title);
  await expect(panel.locator("em")).toHaveCount(0);
  await expect(panel).not.toContainText(/hidden-holder|private-fixture/);
  await expect(panel.locator("[data-track]")).toHaveText("Formal methods");
  await expect(panel.locator("[data-roster]")).toHaveAttribute("href","/fleet/#task=TASK-999999");
  await expect(panel.locator("[data-definition]")).toBeHidden();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  expect(calls).toHaveLength(1);
  const refresh = panel.getByRole("button",{name:"Refresh task"});
  await refresh.click();
  await expect(panel.getByRole("status")).toContainText("unavailable");
  await expect(panel.locator("section")).toBeHidden();
  await refresh.click();
  await expect(panel.locator("[data-active]")).toHaveText("1");
  await expect(refresh).toBeFocused();
  await page.evaluate(()=>{location.hash="task=../other";});
  await expect(panel.getByRole("status")).toContainText("Choose a task");
  await expect(panel.locator("[data-roster]")).toBeHidden();
  expect(calls).toHaveLength(3);
});

test("review links require one matching published claim and keep different rounds separate", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const finding = "FND-000005";
  const review = {...task,synthetic:true,flagged:false,baseline:"R0",subject:finding+"#escalation",targets:[finding],
    finding_review:{finding,round:1,escalation:true}};
  let reply:unknown = review;
  await page.route("**/api/v1/tasks/*", route => route.fulfill({json:reply}));
  await page.goto("/board/task/#task="+task.id);
  const panel = page.locator("[data-live-task]");
  const evidence = panel.locator("[data-review]");
  await expect(evidence).toContainText("Escalation · Assignment round 1");
  await expect(evidence).toContainText("Published round 1 · Accepted · 2 counted reviewers");
  await expect(evidence.locator("[data-decision]")).toHaveAttribute("href","/findings/FND-000005/#DEC-000001");
  await expect(evidence.locator("[data-votes]")).toHaveAttribute("href","/findings/FND-000005/#quorum-h");
  const refresh = async (data:unknown) => {
    reply = data;
    const finished = page.waitForResponse(r=>r.url().endsWith("/api/v1/tasks/"+task.id));
    await panel.getByRole("button",{name:"Refresh task"}).click();
    await finished;
    await expect(panel.getByRole("status")).toContainText("Task API checked");
  };
  const progress = panel.locator("[data-escalation]");
  await expect(progress).toBeHidden();
  const newer = {...review,finding_review:{...review.finding_review,round:2},
    slots:100,fulfilled:2,escalation_progress:{merged:1,required:2}};
  await refresh(newer);
  await expect(progress).toContainText("Round 2 · 1 merged · 2 required · 2 submitted");
  await expect(progress.locator("meter")).toHaveJSProperty("value",1);
  await expect(evidence).toContainText("different round");
  await expect(evidence.locator("[data-decision]")).toBeHidden();
  await refresh({...newer,review_withheld:true});
  await expect(progress).toBeHidden();
  await expect(evidence).toBeHidden();
  const fresh = "FND-999999";
  await refresh({...newer,subject:fresh+"#escalation",targets:[fresh],finding_review:{...newer.finding_review,finding:fresh}});
  await expect(progress).toBeVisible();
  await expect(evidence).toBeHidden();
  await refresh({...newer,escalation_progress:{merged:3,required:2}});
  await expect(progress).toBeHidden();
  await refresh({...review,finding_review:undefined});
  await expect(evidence).toContainText("Assignment round unreported");
  await expect(evidence.locator("[data-decision]")).toBeHidden();
  for (const change of [{targets:[finding,"FND-000002"]},{baseline:"R1"},{flagged:true},
    {subject:finding},{finding_review:null},{subject:"FND-000090",targets:["FND-000090"],finding_review:undefined}]) {
    await refresh({...review,...change});
    await expect(evidence).toBeHidden();
  }
  await refresh(review);
  await evidence.locator("[data-decision]").click();
  await expect(page.locator(":target")).toHaveAttribute("id","DEC-000001");
});

test("a service delay spans task changes and expires without another request", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.parse("2030-01-02T00:00:00Z");
  await page.clock.install({time:now});
  const ids:string[] = [];
  await page.route("**/api/v1/tasks/*", route => {
    const id = route.request().url().split("/").pop()!;
    ids.push(id);
    return route.fulfill(ids.length === 2 ?
      {status:503,headers:{"Retry-After":new Date(now+90000).toUTCString()}} : {json:{...task,id}});
  });
  await page.goto("/board/task/#task="+task.id);
  const panel = page.locator("[data-live-task]");
  const button = panel.getByRole("button",{name:"Refresh task"});
  await expect(panel.locator("section")).toBeVisible();
  await button.click();
  await expect(panel.getByRole("status")).toContainText("Retry after");
  await page.evaluate(()=>{ location.hash = "task=TASK-000001"; });
  await expect(panel.locator("[data-roster]")).toHaveAttribute("href","/fleet/#task=TASK-000001");
  await expect(panel.locator("section")).toBeHidden();
  await button.evaluate(el => (el as HTMLButtonElement).click());
  await page.clock.fastForward(60000);
  await expect(button).toHaveAttribute("aria-disabled","true");
  await page.clock.fastForward(31000);
  await expect(button).toBeEnabled();
  expect(ids).toEqual([task.id,task.id]);
  await button.click();
  await expect(panel.locator("section")).toBeVisible();
  expect(ids).toEqual([task.id,task.id,"TASK-000001"]);
});

test("successive research tasks link to one published follow-up question", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const subject = "LEAD-auto-FND-000001-1";
  const research = {...task,synthetic:true,flagged:false,kind:"lead-research",subject};
  const rows = [
    {...research,state:"stale-baseline"},
    {...research,baseline:"R2"},
    {...research,subject:"LEAD-auto-FND-999999-1"},
    {...research,flagged:true},
  ];
  await page.route("**/api/v1/tasks/*", route => {
    const id = route.request().url().split("/").pop()!;
    const index = Number(id.slice(5)) - 990000;
    return route.fulfill({ json:{...rows[index],id} });
  });
  const panel = page.locator("[data-live-task]");
  const link = panel.locator("[data-follow-up-link]");
  for (let i=0; i<rows.length; i++) {
    await page.goto("/board/task/#task=TASK-" + (990000+i));
    await expect(panel.locator("[data-id]")).toHaveText("TASK-" + (990000+i));
    await expect(panel.locator("section")).toBeVisible();
    if (i<2) {
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href","/leads/" + subject + "/");
    } else await expect(link).toBeHidden();
  }
});
