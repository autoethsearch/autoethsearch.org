import { test, expect, type Page } from "@playwright/test";

const now = Date.parse("2030-01-02T00:00:00Z");
const at = (delta = 0) => new Date(now + delta).toISOString();
async function setup(page: Page, compact: boolean, active = 1) {
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  await page.route("**/api/v1/board", route => route.fulfill({ json:{
    schema:"sphincs-board/1", generated_at:at(), field_notes:compact,
    tasks:[{id:"TASK-000001",active,holders:["Bob-fixture"]}],
  }}));
}

test("published field notes link to tasks without scripts and combine filters with scripts", async ({page,javaScriptEnabled}) => {
  await page.goto("/fleet/#reports");
  const panel = page.locator("#reports");
  const rows = panel.locator("article:visible");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator("a.field-task")).toHaveAttribute("href","/node/TASK-000001/");
  await expect(rows.first().locator("header a")).toHaveText("bob-fixture");
  const input = panel.locator("input");
  if (!javaScriptEnabled) return expect(input).toBeHidden();
  await input.fill("@BOB-fixture task-000001");
  await expect(rows).toHaveCount(1);
  await panel.locator("select").selectOption("outcome");
  await expect(panel.locator("[data-note-empty]")).toContainText("No matches");
  await panel.getByRole("button",{name:"Clear filters"}).click();
  await expect(rows).toHaveCount(2);
  await expect(input).toBeFocused();
});

test("only visible notes refresh and new public text waits for the reader", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await setup(page,true);
  let reads = 0;
  await page.route("**/api/v1/field-notes", route => {
    reads++;
    const notes = Array.from({length:8},(_,i) => ({
      task:"TASK-000001",login:"bob-fixture",type:"progress",at:at(-i*1000),text:"<img src=x> " + i + "a".repeat(600),
    }));
    return route.fulfill({json:{schema:"sphincs-field-notes/1",generated_at:at(),notes}});
  });
  await page.goto("/fleet/");
  await expect(page.locator("[data-fleet-time]")).toContainText("Board checked");
  expect(reads).toBe(0);
  const panel = page.locator("#reports");
  await panel.evaluate(el => el.scrollIntoView());
  const show = panel.locator("[data-new-notes]");
  await expect(show).toHaveText("Show 8 new notes");
  await expect(panel.locator("article")).toHaveCount(2);
  await show.click();
  const rows = panel.locator("article:visible");
  await expect(rows).toHaveCount(5);
  await expect(rows.first().locator("blockquote")).toHaveText("<img src=x> 0"+"a".repeat(487));
  await expect(panel.locator("img")).toHaveCount(0);
  await expect(rows.first().locator("header a")).toHaveAttribute("href","/people/bob-fixture/");
  await panel.locator("[data-more-notes]").click();
  await expect(rows).toHaveCount(10);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.clock.fastForward(60000);
  await expect.poll(()=>reads).toBe(2);
  await expect(show).toBeHidden();
  await page.locator("[data-pause-fleet]").click();
  await panel.evaluate(el => el.scrollIntoView());
  await page.clock.fastForward(60000);
  await expect(panel.locator("[data-note-check]")).toHaveText("Updates paused");
  expect(reads).toBe(2);
});

test("active notes on older hosts respect names, expiry, snapshot time and stale responses", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await setup(page,false);
  const lease = {
    task:"TASK-000001",state:"active",holder_login:"Bob-fixture",expires_at:at(300000),hard_deadline:at(500000),
    notes:[{type:"obstacle",at:at(),content:"One new update"},{type:"private",at:at(),content:"unlisted"},
      {type:"approach",at:"2026-12-10T09:00:00Z",content:"already published"}],
  };
  let stale = false;
  await page.route("**/api/v1/leases", route => route.fulfill({ json:{
    generated_at:stale ? at(-800000) : at(), leases:[lease,{...lease,holder_login:"not-listed"},{...lease,expires_at:at()}],
  }}));
  await page.goto("/fleet/#reports");
  const panel = page.locator("#reports");
  await panel.getByRole("button",{name:"Show 1 new note"}).click();
  await expect(panel.locator("article")).toHaveCount(3);
  await expect(panel.locator("blockquote").first()).toHaveText("One new update");
  stale = true;
  await page.clock.fastForward(60000);
  await expect(panel.locator("[data-note-check]")).toContainText("unavailable");
  await expect(panel.locator("article")).toHaveCount(3);
});

test("large legacy rosters never request full leases for the notes panel", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await setup(page,false,5000);
  let reads = 0;
  await page.route("**/api/v1/leases", route => { reads++; return route.abort(); });
  await page.goto("/fleet/#reports");
  await expect(page.locator("[data-note-check]")).toContainText("roster is busy");
  expect(reads).toBe(0);
});

test("oversized responses preserve the saved list and resume fetches again", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await setup(page,true);
  let large = true;
  await page.route("**/api/v1/field-notes", route => route.fulfill({ json:{
    schema:"sphincs-field-notes/1", generated_at:at(), notes:[{
      type:"progress",login:"alice-fixture",task:"TASK-000001",text:large ? "a".repeat(524289) : "recovered",at:at(),
    }],
  }}));
  await page.goto("/fleet/#reports");
  const panel = page.locator("#reports");
  await expect(panel.locator("[data-note-check]")).toContainText("unavailable");
  await expect(panel.locator("article")).toHaveCount(2);
  await expect(panel.locator("[data-new-notes]")).toBeHidden();
  await page.getByRole("button",{name:"Pause updates"}).click();
  large = false;
  await page.getByRole("button",{name:"Resume updates"}).click();
  await panel.evaluate(el => el.scrollIntoView());
  await panel.getByRole("button",{name:"Show 1 new note"}).click();
  await expect(panel.locator("blockquote").first()).toHaveText("recovered");
});

test("roster layout changes do not discard an in-flight batch or poll while out of view", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await setup(page,true);
  let deliver!: () => void;
  const delayed = new Promise<void>(resolve => { deliver = resolve; });
  let reads = 0;
  await page.route("**/api/v1/field-notes", async route => {
    reads++;
    await delayed;
    await route.fulfill({ json:{
      schema:"sphincs-field-notes/1", generated_at:at(), notes:[{
        type:"progress",login:"alice-fixture",task:"TASK-000001",text:"first batch",at:at(),
      }],
    }});
  });
  await page.goto("/fleet/#reports");
  const panel = page.locator("#reports");
  await panel.evaluate(el => el.scrollIntoView());
  await expect.poll(()=>reads).toBe(1);
  // A roster arriving above the notes can push them out of view before the response.
  await page.evaluate(() => window.scrollTo({top:0,behavior:"instant"}));
  await expect(panel).not.toBeInViewport();
  await page.clock.fastForward(500);
  deliver();
  await expect(panel.locator("[data-new-notes]")).toHaveText("Show 1 new note");
  await page.clock.fastForward(60000);
  expect(reads).toBe(1);
  await panel.evaluate(el => el.scrollIntoView());
  await panel.getByRole("button",{name:"Show 1 new note"}).click();
  await expect(panel.locator("blockquote").first()).toHaveText("first batch");
});

test("missing published notes stay unknown until a live reading arrives", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await setup(page,true);
  await page.route("**/fleet/", async route => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/(<section id="reports"[^>]*data-published=)"[^"]*"/,'$1""')
      .replace(/<article class="field-entry"[\s\S]*?<\/article>/g,"")
      .replace(/<p class="note" data-note-empty[^>]*>/,'<p class="note" data-note-empty>');
    await route.fulfill({response,body});
  });
  let available = false;
  await page.route("**/api/v1/field-notes",route => available ? route.fulfill({json:{
    schema:"sphincs-field-notes/1", generated_at:at(60000),
    notes:[{type:"progress",login:"alice-fixture",task:"TASK-000001",text:"Recovered note",at:at()}],
  }}) : route.fulfill({status:503}));
  await page.goto("/fleet/#reports");
  const panel = page.locator("#reports");
  await panel.evaluate(el => el.scrollIntoView());
  await expect(panel.locator("[data-note-check]")).toHaveText("Notes unavailable");
  await expect(panel.locator("[data-note-count]")).toBeEmpty();
  await expect(panel.locator("[data-note-empty]")).not.toContainText("No public notes yet");
  available = true;
  await page.clock.fastForward(60000);
  await panel.evaluate(el => el.scrollIntoView());
  const offer = panel.getByRole("button",{name:"Show 1 new note"});
  await expect(offer).toBeVisible();
  await expect(panel.locator("[data-note-count]")).toBeEmpty();
  await expect(panel.locator("[data-note-empty]")).toBeHidden();
  await offer.click();
  await expect(panel.locator("blockquote")).toHaveText("Recovered note");
  await expect(panel.locator("[data-note-count]")).toHaveText("1 of 1 note");
});

test("notes follow the latest visibility in a batch of intersection changes", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await setup(page,true);
  await page.addInitScript(() => {
    window.IntersectionObserver = class extends IntersectionObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, observer) => {
          const last = entries[entries.length-1]!;
          if (last.target.id !== "reports") return callback(entries,observer);
          const earlier = {target:last.target, isIntersecting:!last.isIntersecting} as IntersectionObserverEntry;
          callback([earlier,last],observer);
          last.target.setAttribute("data-observed",String(last.isIntersecting));
        },options);
      }
    };
  });
  let reads = 0;
  await page.route("**/api/v1/field-notes",route => {
    reads++;
    return route.fulfill({json:{schema:"sphincs-field-notes/1",generated_at:at(),notes:[]}});
  });
  await page.goto("/fleet/");
  const panel = page.locator("#reports");
  await expect(panel).toHaveAttribute("data-observed","false");
  await expect(page.locator("[data-fleet-time]")).toContainText("Board checked");
  expect(reads).toBe(0);
  await panel.evaluate(el => el.scrollIntoView());
  await expect(panel).toHaveAttribute("data-observed","true");
  await expect.poll(() => reads).toBe(1);
});
