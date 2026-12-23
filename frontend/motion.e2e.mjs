import { chromium } from "playwright";
import assert from "node:assert/strict";

// Serve only the local bundle and synthetic observations. No live API calls.
const base = "http://127.0.0.1:18083/";
const browser = await chromium.launch({ channel: "chrome" });
const now = Date.now();
const services = [
  "Atlas",
  "Harbor",
  "Breeze",
  "Studio",
  "Orbit",
  "Fieldnotes",
].map((name, i) => {
  const id = i + 1;
  const latest = {
    id,
    endpoint: id,
    at: new Date(now - 60000).toISOString(),
    automatic: true,
    ms: [138, 742, 94, 162, 85, 223][i],
    status: i ? 200 : 503,
    failure: i ? null : "HTTP_ERROR",
    complete: !!i,
    attempts: 1,
  };
  return {
    id,
    project: {
      projectId: id,
      name,
      origin: "https://" + name.toLowerCase() + ".example.org",
      environment: "Production",
    },
    state: "ACTIVE",
    automatic: true,
    endpoints: [
      {
        id,
        path: "/",
        kind: "WEB",
        observationType: "Deployment",
        minutes: 30,
        used: 2,
        verified: true,
        latest,
        due: new Date(now + 600000).toISOString(),
      },
    ],
  };
});
const data = {
  services,
  paused: false,
  originLimit: 160,
  changes: [],
  routes: services.map(({ project }) => ({
    origin: project.origin,
    environment: project.environment,
    kind: "WEB",
    path: "/",
    automatic: true,
    dailyLimit: 96,
  })),
};
try {
  const page = await browser.newPage({
    locale: "ko-KR",
    viewport: { width: 1060, height: 730 },
  });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let reads = 0,
    writes = 0,
    holdRead,
    holdWrite;
  await page.route("**/*", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (!req.url().startsWith(base)) return route.abort();
    if (req.method() === "GET") {
      if (path === "/" || /^\/assets\/[\w.-]+$/.test(path))
        return route.fulfill({
          path: "dist" + (path === "/" ? "/index.html" : path),
        });
      if (path === "/api/monitor") {
        reads++;
        if (holdRead) await holdRead;
        return route.fulfill({ json: data });
      }
      if (path === "/api/monitor/history") return route.fulfill({ json: [] });
    }
    if (path === "/api/monitor/endpoints/1" && req.method() === "PUT") {
      writes++;
      if (holdWrite) await holdWrite;
      if (writes === 1) return route.fulfill({ status: 409, json: {} });
      services[0].endpoints[0].minutes = 0;
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await page.goto(base + "#overview");
  const card = page.locator('.traffic[data-endpoint="1"]');
  await card.waitFor();
  const refresh = page.locator(".refreshButton");
  let release;
  holdRead = new Promise((resolve) => (release = resolve));
  const twice = (el) => {
    el.click();
    el.click();
  };
  await refresh.evaluate(twice);
  assert.equal(await refresh.getAttribute("data-phase"), "loading");
  release();
  await page.locator('.refreshButton[data-phase="done"]').waitFor();
  assert.equal(reads, 2);
  await card.press("Enter");
  const panel = page.locator(".readingDetail");
  await panel.waitFor();
  const duration = await panel.evaluate((el) =>
    el.getAnimations().map((a) => a.effect.getTiming().duration),
  );
  assert.ok(duration.includes(260));
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.ok(await card.evaluate((el) => el === document.activeElement));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await card.press("Enter");
  await panel.waitFor();
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 620 });
    const aligned = await panel.evaluate((el) => {
      const cells = [...el.querySelectorAll(".checkFacts > div")].map((row) =>
        row.getBoundingClientRect(),
      );
      return (
        cells.length === 3 &&
        cells.every((cell, i) => !i || cell.top >= cells[i - 1].bottom - 1) &&
        el.scrollWidth <= el.clientWidth + 1
      );
    });
    assert.ok(aligned, "metric layout " + width);
  }
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page.locator('.rail a[href="#services"]').click();
  await page.locator('.serviceCard[href="#service/1"]').click();
  const toggle = page.getByRole("switch", { name: "자동 관측" });
  await toggle.waitFor();
  holdWrite = new Promise((resolve) => (release = resolve));
  await toggle.evaluate(twice);
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  assert.equal(await toggle.getAttribute("aria-busy"), "true");
  release();
  await page.getByRole("alert").waitFor();
  assert.equal(writes, 1);
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  await toggle.click();
  await page.locator('.autoSwitch[aria-checked="false"]').waitFor();
  assert.equal(writes, 2);
  assert.deepEqual(errors, []);
  console.log(
    "PASS pending refresh, interrupted dialog, focus, reduced motion, narrow facts, failed and confirmed switch",
  );
} finally {
  await browser.close();
}
