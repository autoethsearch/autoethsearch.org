import {test, expect} from "@playwright/test";

test("the news archive filters by evidence type and links directly to the record and author", async ({page}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/news/");
  await page.getByRole("link",{name:/^Null results/}).click();
  await expect(page).toHaveURL(/\/news\/graveyard\/$/);
  const article = page.locator('[data-news="GRV-000001"]');
  await expect(article.locator("h2 a")).toHaveAttribute("href","/node/GRV-000001/");
  await expect(article.locator("[data-person]")).toHaveAttribute("data-person","9000003");
  await expect(article.locator(".journal-authors img")).toHaveAttribute("src","https://avatars.githubusercontent.com/u/9000003?s=160");
  await expect(article.locator(".journal-byline")).toContainText("Null result");
  await expect(article.locator("time")).toHaveAttribute("datetime",/^\d{4}-\d{2}-\d{2}$/);
  await expect(article.locator("time")).toHaveText(/^\d{1,2} [A-Z][a-z]+ \d{4}$/);
  await expect(page.getByRole("link",{name:"Subscribe via Atom"})).toHaveAttribute("href","/news.xml");
  await expect(page.getByRole("navigation",{name:"News categories"}).locator("[aria-current]")).toHaveText(/^Null results/);
  await expect(article.locator("h2")).toHaveText("leanSPHINCS review");
  await expect(article).not.toContainText(/no restore path|Fixture null result|fixture-agent-cli/);
  await expect(article).toContainText("A contributor reported no finding");
  await expect(page.locator('link[rel=alternate][href="/news.xml"]')).toHaveCount(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("empty news categories identify the current baseline and link back to published updates", async ({page}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/news/coverage/");
  await expect(page.getByRole("navigation",{name:"News categories"}).locator("[aria-current]")).toHaveText(/Coverage notes\s*0/);
  await expect(page.locator("[data-news]")).toHaveCount(0);
  const empty = page.locator(".journal-empty");
  await expect(empty).toContainText("Baseline R0");
  await expect(empty).toContainText("No coverage notes published here yet");
  await expect(empty.locator('a[href="/activity/"]')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await empty.getByRole("link",{name:/All updates/}).click();
  await expect(page.locator(".journal-feature[data-news]")).toHaveCount(1);
  await page.getByText("How we select updates").click();
  await expect(page.getByText(/Only accepted findings appear/)).toBeVisible();
});

test("the home page links to news and counts active accounts once, including a pause state", async ({page,javaScriptEnabled}) => {
  await page.route("**/api/v1/board",r=>r.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[1,2].map(n=>({id:"TASK-00000"+n,active:1,holders:["person"]})),
  }}));
  await page.goto("/");
  const now=page.locator("[data-home-now]");
  await expect(now).toHaveAttribute("href","/fleet/");
  if (javaScriptEnabled) {
    await expect(now).toContainText("1 working on it now");
    await page.locator("[data-pause-fleet]").click();
    await expect(now).toContainText("Updates paused");
  }
  await page.locator('.home-news a[href="/news/"]').click();
  await expect(page.locator("h1")).toHaveText("Research news");
});

test("Join stays inside the header at compact desktop widths", async ({page}) => {
  await page.goto("/news/");
  for(const width of [1000,1080,1160,1161]) {
    await page.setViewportSize({width,height:800});
    const join=(await page.locator('[data-nav="join"]').boundingBox())!;
    const github=(await page.locator('.source-link').boundingBox())!;
    expect(join.x+join.width).toBeLessThanOrEqual(width-20);
    expect(join.x).toBeGreaterThanOrEqual(github.x+github.width);
  }
});

test("arrivals compare fresh rosters, omit initial and hidden names and expire", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled,"Live comparisons need a second board sample.");
  const now=Date.now();
  await page.clock.install({time:now});
  let n=0;
  await page.route("**/api/v1/board",route=>{
    const i=n++;
    const holders=i===0 ? ["Alice"] : i===1 ? ["alice","Bob","Carla"] : ["Alice","Bob"];
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+60000*i).toISOString(),
      tasks:[{id:"TASK-000001",active:holders.length+1,holders}]}});
  });
  await page.goto("/");
  const box=page.locator("[data-arrivals]");
  await expect(page.locator("[data-home-now]")).toContainText("2 active leases");
  await expect(box).toBeHidden();
  await page.clock.fastForward(60000);
  await expect(box).toBeVisible();
  await expect(box.locator("span")).toHaveText("@Bob · @Carla");
  await page.clock.fastForward(60000);
  await expect(box.locator("span")).toHaveText("@Bob");
  for(let i=3;i<=11;i++) {
    await page.clock.fastForward(60000);
    await expect(page.locator("[data-fleet-time]")).toContainText(new Date(now+i*60000).toISOString().slice(11,19));
  }
  await expect(box).toBeHidden();
  await expect(box.locator("span")).toBeEmpty();
});

test("accepted news links to the deciding record and the source filter works without scripts", async ({page}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/news/finding/");
  const story = page.locator('[data-news="FND-000005"]');
  await expect(story).toContainText("Maintainer decision DEC-000001");
  await expect(story).toContainText(/\d+ counted reviewer/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await story.getByRole("link",{name:/Read the decision/}).click();
  await expect(page).toHaveURL(/\/findings\/FND-000005\/#DEC-000001$/);
  await expect(page.locator("#DEC-000001")).toBeVisible();

  await page.goto("/findings/");
  await page.locator("[data-more-filters] > summary").click();
  await page.locator("[data-facet='decision'] a[href='/findings/decision/maintainer/']").click();
  await expect(page.locator("main h1")).toContainText("Maintainer decision");
  const rows = page.locator("#findings-table tbody tr");
  await expect(page.locator("#findings-table")).toContainText("FND-000005");
  for (const row of await rows.all()) await expect(row).toHaveAttribute("data-decision","maintainer");
});

test("accepted stories show objections and link to the counted votes", async ({page}) => {
  await page.goto("/news/finding/");
  const story = page.locator('[data-news="FND-000005"]');
  await expect(story.locator("[data-vote-summary]")).toHaveText("1 supporting · 1 refuting");
  await story.getByRole("link",{name:/Review votes/}).click();
  await expect(page).toHaveURL(/FND-000005\/#quorum-h$/);
  await expect(page.locator("[data-severity-support]")).toContainText("1 supporting at informational or above");
  await expect(page.locator("[data-model-window]")).toHaveCount(0);
  await page.goto("/board/queue/#evidence");
  await page.getByRole("link",{name:"Accepted with refuting votes"}).click();
  await expect(page.locator("#findings-table tbody tr")).toHaveCount(1);
  await expect(page.locator("#findings-table")).toContainText("FND-000005");
});
