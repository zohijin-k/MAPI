import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

// Only the static bundle comes from MAPI. All observations below are synthetic.
const base = "http://127.0.0.1:8083/";
const dir = "../build/browser/v2.1";
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage({
    locale: "ko-KR",
    viewport: { width: 1440, height: 900 },
  });
  p.setDefaultTimeout(3500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const now = Date.now(),
    stamp = (minutes) => new Date(now - minutes * 60000).toISOString();
  const names = [
    "MAPI",
    "StepNav",
    "Simbly",
    "Aquadex",
    "EAAI",
    "Notebook",
    "Cloudlet",
    "Memoir",
    "Signals",
    "Homebase",
    "Pulse",
    "Inbox",
    "Atlas",
    "Bookmark",
    "Ledger",
    "Fieldnotes",
    "Studio",
    "Postbox",
  ];
  const services = names.map((name, i) => {
    const id = i + 1;
    const latest = {
      id,
      endpoint: id,
      at: stamp(1),
      automatic: true,
      status: 200,
      failure: null,
      ms: 100 + i,
      complete: true,
      attempts: 1,
    };
    return {
      id,
      project: {
        projectId: id,
        name,
        environment: "Mock",
        origin: "http://127.0.0.1:18086",
      },
      state: "ACTIVE",
      automatic: false,
      endpoints: [
        {
          id,
          path: "/",
          observationType: "Deployment",
          kind: "WEB",
          minutes: 0,
          latest,
        },
      ],
    };
  });
  const endpoint = (n) => services[n - 1].endpoints[0];
  const fail = (n, minutes) => {
    const e = endpoint(n);
    e.failureSince = stamp(minutes);
    Object.assign(e.latest, {
      status: 503,
      failure: "HTTP_ERROR",
      at: stamp(0),
    });
  };
  endpoint(1).latest.ms = 500;
  endpoint(4).latest.ms = 501;
  endpoint(5).latest = null;
  endpoint(7).latest.at = stamp(1441);
  services[9].state = "PAUSED";
  services[8].endpoints.push({
    ...endpoint(9),
    id: 19,
    kind: "HEALTH",
    observationType: "API",
    path: "/api/health",
    latest: { ...endpoint(9).latest, endpoint: 19, ms: 1000 },
  });
  const data = { services, routes: [], paused: false, changes: [] };
  await p.route("**/*", (r) => {
    const { href, pathname } = new URL(r.request().url());
    if (!href.startsWith(base) || r.request().method() !== "GET")
      return r.abort();
    if (pathname === "/api/monitor") return r.fulfill({ json: data });
    if (pathname.startsWith("/api/")) return r.abort();
    return r.continue();
  });
  const titles = () => p.locator(".traffic strong").allTextContents();
  const cardSizes = () =>
    p.locator(".traffic").evaluateAll((cards) =>
      cards.map((card) => {
        const box = card.getBoundingClientRect();
        const lamp = card.querySelector(".housing").getBoundingClientRect();
        return [box.width, box.height, lamp.height, lamp.top - box.top];
      }),
    );
  const tab = (name) =>
    p.locator(".trafficTabs button").filter({ hasText: name });
  const reload = async () => {
    const loaded = p.waitForResponse(base + "api/monitor");
    await p.getByRole("button", { name: "목록 새로고침" }).click();
    await loaded;
    await p.waitForTimeout(120);
  };
  const nav = p.locator(".trafficBoard .pager");
  const next = () => nav.getByRole("button", { name: "다음 페이지" }).click();
  const prev = () => nav.getByRole("button", { name: "이전 페이지" }).click();
  await p.goto(base + "#overview");
  await p.locator(".traffic").first().waitFor();
  assert.deepEqual((await titles()).slice(0, 4), [
    "Aquadex",
    "EAAI",
    "Cloudlet",
    "MAPI",
  ]);
  assert.equal((await titles()).length, 12);
  assert.equal(await p.locator(".traffic svg").count(), 0);
  await next();
  assert.ok((await titles()).includes("Postbox"));
  assert.equal((await titles()).at(-1), "Homebase");
  fail(9, 12);
  await reload();
  assert.equal((await titles())[0], "Signals");
  await next();
  fail(18, 3);
  await reload();
  assert.deepEqual((await titles()).slice(0, 3), [
    "Postbox",
    "Signals",
    "Aquadex",
  ]);
  endpoint(9).latest.at = stamp(-1);
  await reload();
  assert.deepEqual((await titles()).slice(0, 2), ["Postbox", "Signals"]);
  await p.mouse.move(0, 0);
  await p.screenshot({ path: dir + "/overview-priority-fixture.png" });
  const full = await cardSizes();
  for (const size of full) assert.deepEqual(size, full[0]);
  await tab("상태 API").click();
  assert.deepEqual(await titles(), ["Signals"]);
  assert.deepEqual(await cardSizes(), [full[0]]);
  const margins = await p.locator(".traffic").evaluate((card) => {
    const grid = card.parentElement.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    return { left: box.left - grid.left, right: grid.right - box.right };
  });
  assert.equal(margins.left, 0);
  assert.ok(margins.right >= full[0][0] * 5);
  services[8].project.name = "길이가 긴 프로젝트 이름 Long Service Name";
  await reload();
  assert.deepEqual(await cardSizes(), [full[0]]);
  assert.ok(
    await p
      .locator(".traffic strong")
      .evaluate(
        (label) =>
          label.scrollWidth > label.clientWidth &&
          getComputedStyle(label).textOverflow === "ellipsis",
      ),
  );
  services[8].project.name = "Signals";
  await reload();
  assert.equal(await p.locator(".traffic[data-state=정상]").count(), 1);
  assert.ok(
    await tab("웹 접근").evaluate((b) => b.classList.contains("hasFailure")),
  );
  await tab("웹 접근").click();
  await next();
  assert.deepEqual(await cardSizes(), full.slice(0, 6));
  assert.equal(
    await p.locator(".trafficGrid").evaluate((grid) => grid.clientHeight),
    full[0][1],
  );
  await reload();
  assert.equal(await nav.locator("b").innerText(), "2/2");
  await p.locator(".jumpFailure").click();
  assert.equal((await titles())[0], "Postbox");
  endpoint(18).failureSince = null;
  Object.assign(endpoint(18).latest, { failure: null, status: 200 });
  await reload();
  assert.equal((await titles())[0], "Signals");
  await next();
  assert.equal((await titles()).at(-2), "Postbox");
  await prev();
  await p.locator(".traffic").first().click();
  await p.locator("dialog").waitFor();
  assert.match(await p.locator("dialog").innerText(), /실패 시작/);
  await p.keyboard.press("Escape");
  services.push({
    ...services[1],
    id: 44,
    project: { ...services[1].project, environment: "Local" },
    endpoints: [{ ...endpoint(9), id: 44, failureSince: stamp(2) }],
  });
  await reload();
  assert.equal((await titles())[0], "StepNav");
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [320, 568],
    [568, 320],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(130);
    const visible = await p.evaluate(() => {
      const b = document.querySelector(".trafficBoard");
      return {
        x: document.documentElement.scrollWidth - innerWidth,
        y: document.documentElement.scrollHeight - innerHeight,
        bottom: Math.round(innerHeight - b.getBoundingClientRect().bottom),
        clip: [...b.querySelectorAll(".traffic, .traffic strong,footer")]
          .filter(
            (el) =>
              el.scrollHeight > el.clientHeight + 1 ||
              el.scrollWidth > el.clientWidth + 1,
          )
          .map((el) => el.innerText),
      };
    });
    console.log(width, height, (await titles()).length, visible);
    assert.ok(
      visible.x <= 0 &&
        visible.y <= 0 &&
        visible.bottom >= 0 &&
        !visible.clip.length,
    );
    const seen = [];
    while (true) {
      seen.push(...(await titles()));
      if (await nav.locator("button").last().isDisabled()) break;
      await next();
      assert.ok(seen.length < 18);
    }
    assert.equal(seen.length, 18);
    assert.equal(new Set(seen).size, 18);
    await p.locator(".jumpFailure").click();
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS priority, stable incidents, recovery, cross-tab alert, duplicate project, pagination",
  );
} finally {
  await browser.close();
}
