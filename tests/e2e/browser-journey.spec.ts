import { test, expect } from "@playwright/test";
import { once } from "node:events";
import { createServer } from "node:http";
import { makeEnv } from "../../api/test/helpers.ts";

// Keep the browser on loopback. The app and fake provider have different sites
// so Chromium actually applies its cookie rules on the return from sign-in.
test("settings and the Task API share a browser session without signing out devices", async ({page,baseURL,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled, "Account editing needs JavaScript.");
  const fixture = new URL(baseURL!);
  expect(fixture.hostname).toBe("127.0.0.1");
  const server = createServer().listen(0,"127.0.0.1");
  await once(server,"listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No local port");
  const origin = "http://127.0.0.1:" + address.port;
  const provider = "http://localhost:" + address.port;
  const env = makeEnv({config:{siteOrigin:origin, apiBase:origin + "/api/v1",adminHttpControls:false}});
  const user = "alice-fixture";
  const id = 9000001;
  const code = env.gh.addUser(id,user);
  env.gh.webAuthorizeUrl = state => provider + "/authorize?state=" + encodeURIComponent(state);
  const callbacks:number[] = [];
  let providerState = "";
  server.on("request",async (req,res) => {
    try {
      const url = new URL(req.url!,origin);
      const path = url.pathname;
      if (req.headers.host === new URL(provider).host) {
        if (path === "/authorize") {
          providerState = url.searchParams.get("state") ?? "";
          res.writeHead(200,{"content-type":"text/html"});
          res.end('<a href="/cancel">Cancel</a><a href="/fail">Fail</a><a href="/continue">Continue</a>');
        } else if (providerState && ["/cancel","/fail","/continue"].includes(path)) {
          const callback = new URL("/auth/github/callback",origin);
          callback.searchParams.set("state",providerState);
          providerState = "";
          if (path === "/cancel") callback.searchParams.set("error","access_denied");
          else callback.searchParams.set("code",path === "/continue" ? code : "invalid-fixture-code");
          res.writeHead(302,{location:callback.href}).end();
        } else res.writeHead(404).end();
        return;
      }
      if (req.headers.host !== new URL(origin).host) { res.writeHead(404).end(); return; }
      if (path.startsWith("/api/") || path.startsWith("/auth/")) {
        const headers = new Headers({"x-forwarded-for":"203.0.113.7"});
        for (const key of ["cookie","origin","x-csrf-token","idempotency-key","content-type"]) {
          const value = req.headers[key];
          if (typeof value === "string") headers.set(key,value);
        }
        const body:Buffer[] = [];
        for await (const chunk of req) body.push(chunk);
        const response = await env.app.request(origin + path + url.search,{
          method:req.method,headers,body:body.length ? Buffer.concat(body) : undefined,
        });
        const location = response.headers.get("location");
        if (location && ![origin,provider].includes(new URL(location,origin).origin)) throw Error("Non-local redirect");
        if (path === "/auth/github/callback") callbacks.push(response.status);
        response.headers.forEach((v,k) => { if (k !== "set-cookie") res.setHeader(k,v); });
        res.setHeader("set-cookie",response.headers.getSetCookie());
        res.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      // Only the built public files are proxied. Never send test cookies to the file server.
      const file = new URL(path,fixture);
      if (file.origin !== fixture.origin || file.username || file.password) { res.writeHead(404).end(); return; }
      const response = await fetch(file,{redirect:"error"});
      res.writeHead(response.status,{"content-type":response.headers.get("content-type") ?? "application/octet-stream"});
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch { res.writeHead(500).end(); }
  });

  try {
    await page.route("**/*",route => [origin,provider].includes(new URL(route.request().url()).origin)
      ? route.continue() : route.abort());
    await page.setViewportSize({width:390,height:844});
    const device = await env.signIn(id,user);
    const deviceStatus = async () => (await env.req("GET","/api/v1/me",{token:device})).status;
    const start = page.locator("[data-browser-login]");
    const settings = origin + "/settings/";
    await page.goto(settings);
    await start.click();
    await page.getByRole("link",{name:"Cancel"}).click();
    await expect(page.locator("[data-sign-in-result]")).toContainText("canceled");
    await expect(page.locator("[data-preferences]")).toBeHidden();
    await start.click();
    await page.getByRole("link",{name:"Fail"}).click();
    await expect(page.locator("[data-sign-in-result]")).toContainText("Try again");
    await expect(page).toHaveURL(settings);
    await expect(page.locator("[data-preferences]")).toBeHidden();
    const login = async () => {
      await start.click();
      await page.getByRole("link",{name:"Continue"}).click();
      await expect(page).toHaveURL(settings);
      await expect(page.locator("[data-preferences] [data-login]")).toHaveText("@" + user);
      await expect(page.locator("[data-preferences] [data-profile]")).toHaveAttribute("href","/people/u9000001/");
      await expect(page.locator("[data-follow-progress]")).toHaveAttribute("href","/people/u9000001/#progress");
      await expect(page.locator("[data-sessions]")).toContainText("This browser");
      await expect(page.locator("[data-sessions]")).toContainText("device");
    };
    await login();
    const form = page.locator("[data-preference-form]");
    const languages = form.locator('[name="languages"]');
    await languages.fill("Swedish, English");
    await form.getByRole("button").click();
    await expect(page.locator("[data-save-result]")).toContainText("saved");
    await page.reload();
    await expect(languages).toHaveValue("Swedish, English");
    await page.locator("[data-user-menu] summary").click();
    await page.locator("[data-user-menu] [data-sign-out]").click();
    await expect(start).toBeVisible();
    expect(await page.evaluate(async () => (await fetch("/api/v1/me")).status)).toBe(401);
    expect(await deviceStatus()).toBe(200);

    await login();
    await expect(languages).toHaveValue("Swedish, English");
    await page.getByRole("navigation",{name:"Settings"}).getByRole("link",{name:"Sign-ins"}).click();
    await page.getByRole("button",{name:/^Disconnect device/}).click();
    await page.getByRole("button",{name:"Confirm disconnect"}).click();
    await expect(page.locator("[data-session-status]")).toContainText("disconnected");
    expect(await deviceStatus()).toBe(401);
    await expect(page.locator("[data-sessions]")).toContainText("This browser");
    await expect(page.locator("[data-sessions]")).not.toContainText("device");
    expect(callbacks).toEqual([303,303,303,303]);
  } finally {
    server.close();
    server.closeAllConnections();
    env.ctx.db.close();
  }
});
