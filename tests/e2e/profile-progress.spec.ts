import { test, expect } from "@playwright/test";

const now = Date.parse("2030-01-02T00:00:00Z");
const at = (delta = 0) => new Date(now + delta).toISOString();
const profile = "/people/bob-fixture/";
const login = "BOB-fixture";
const task = "TASK-000001";

test("the public profile keeps notes without JavaScript and waits for an explicit follow", async ({page,javaScriptEnabled}) => {
  const calls:string[] = [];
  await page.route("**/api/**", r => {
    calls.push(new URL(r.request().url()).pathname);
    return r.fulfill({status:503});
  });
  await page.goto(profile);
  const progress = page.locator("#progress");
  await expect(progress.locator("article")).toBeHidden();
  expect(calls).toEqual([]);
  await progress.locator("summary").click();
  await expect(progress.locator("article:visible")).toHaveCount(1);
  await expect(progress.locator("blockquote")).toHaveText("Read the section <b>twice</b>.");
  await expect(progress.locator("blockquote b")).toHaveCount(0);
  await expect(progress.locator("a.field-task")).toHaveAttribute("href","/node/TASK-000001/");
  if (javaScriptEnabled) {
    await expect(progress.locator("[data-watch-status]")).toContainText("Board unavailable");
    expect(calls).toEqual(["/api/v1/board"]);
  } else expect(calls).toEqual([]);
});

test("stable profile links follow just one handle, keep the last good board and stop on close", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  let reads = 0, batches = 0;
  await page.route("**/api/v1/board", r => {
    const generated_at = at(60000 * reads++);
    const tasks = [
      {id:task,active:100,holders:[...Array.from({length:99},(_,i) => "helper-" + i),login]},
      {id:"TASK-000002",active:1,holders:["other"]},
    ];
    if (reads === 2) tasks.push(tasks[0]!);
    return r.fulfill({json:{schema:"sphincs-board/1",generated_at,field_notes:true,tasks}});
  });
  await page.route("**/api/v1/field-notes", r => {
    batches++;
    const note = {task,at:at(),type:"progress",login,text:"<img src=x> safe as text"};
    return r.fulfill({json:{schema:"sphincs-field-notes/1",generated_at:at(),notes:[note,{...note,login:"other",text:"different participant"}]}});
  });
  await page.goto("/people/u9000002/#progress");
  await expect(page).toHaveURL(/\/people\/bob-fixture\/#progress$/);
  const panel = page.locator("#progress");
  const status = panel.locator("[data-watch-status]");
  const assignments = panel.locator("[data-watch-list]");
  await expect(status).toContainText("1 active assignment");
  await expect(assignments.locator("a").first()).toHaveAttribute("href","/node/TASK-000001/");
  await expect(assignments).not.toContainText("TASK-000002");
  await panel.locator("#reports").scrollIntoViewIfNeeded();
  await panel.getByRole("button",{name:"Show 1 new note"}).click();
  await expect(panel.locator("article")).toHaveCount(2);
  await expect(panel.locator("blockquote").first()).toHaveText("<img src=x> safe as text");
  await expect(panel.locator("img")).toHaveCount(0);
  await expect(panel).not.toContainText("different participant");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.clock.fastForward(60000);
  await expect(status).toContainText("Board unavailable");
  await expect(assignments).toContainText(task);
  await panel.getByRole("button",{name:"Pause updates"}).click();
  await page.clock.fastForward(60000);
  expect(reads).toBe(2);
  expect(batches).toBe(1);
  await panel.getByRole("button",{name:"Resume updates"}).click();
  await expect(status).toContainText("1 active assignment");
  await panel.locator("summary").click();
  await expect(assignments).toBeHidden();
  await page.clock.fastForward(60000);
  expect(reads).toBe(3);
});

test("legacy lease updates must match the published account as well as the handle", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  await page.route("**/api/v1/board", r => r.fulfill({json:{
    schema:"sphincs-board/1",generated_at:at(),tasks:[{id:task,active:1,holders:[login]}],
  }}));
  await page.route("**/api/v1/leases", r => {
    const lease = (holder:number,content:string) => ({
      task,holder,holder_login:login,state:"active",expires_at:at(300000),hard_deadline:at(500000),
      notes:[{type:"progress",at:at(),content}],
    });
    return r.fulfill({json:{generated_at:at(),leases:[lease(9000002,"Matched"),lease(9000001,"Reused handle")]}});
  });
  await page.goto(profile + "#progress");
  const panel = page.locator("#reports");
  await panel.scrollIntoViewIfNeeded();
  await panel.getByRole("button",{name:"Show 1 new note"}).click();
  await expect(panel).toContainText("Matched");
  await expect(panel).not.toContainText("Reused handle");
});

test("many concurrent tasks stay navigable and closing an in-flight check cancels it", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  let reads = 0;
  let finish:() => void = () => {};
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const tasks = Array.from({length:100},(_,i) => ({
    id:"TASK-" + String(i+1).padStart(6,"0"),active:1,holders:[login],
  }));
  await page.route("**/api/v1/board", async r => {
    const first = ++reads === 1;
    if (first) await wait;
    await r.fulfill({ json:{schema:"sphincs-board/1",generated_at:at(),tasks:first ? tasks.slice(0,1) : tasks} });
  });
  await page.route("**/api/v1/leases",r => r.fulfill({json:{leases:[],generated_at:at()}}));
  await page.goto(profile + "#progress");
  const panel = page.locator("#progress");
  await expect.poll(()=>reads).toBe(1);
  await panel.locator("summary").click();
  await expect(panel.locator("[data-watch-status]")).toContainText("Waiting for the board");
  finish();
  await panel.locator("summary").click();
  await expect(panel.locator("[data-watch-status]")).toContainText("100 active assignments");
  const cards = panel.locator("[data-watch-list] > div:visible");
  await expect(cards).toHaveCount(6);
  const more = panel.locator("[data-watch-more]");
  for (let i=0;i<16;i++) await more.click();
  await expect(cards).toHaveCount(100);
  await expect(cards.last()).toContainText("TASK-000100");
  await expect(more).toBeHidden();
  expect(reads).toBe(2);
});
