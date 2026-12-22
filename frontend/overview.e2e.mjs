import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { base } from "./browser.mjs";

// Only the static bundle comes from MAPI. All observations below are synthetic.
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
  let unavailable = true;
  await p.route("**/*", (r) => {
    const { href, pathname } = new URL(r.request().url());
    if (!href.startsWith(base) || r.request().method() !== "GET")
      return r.abort();
    if (pathname === "/api/monitor")
      return unavailable
        ? r.fulfill({ status: 503, json: {} })
        : r.fulfill({ json: data });
    if (pathname === "/api/monitor/history") {
      const params = new URL(href).searchParams;
      const size = Number(params.get("size"));
      const start = Number(params.get("page")) * size;
      return r.fulfill({
        json: {
          items: [
            endpoint(3).latest,
            { ...endpoint(3).latest, id: 81 },
            endpoint(2).latest,
          ].slice(start, start + size),
          total: 3,
        },
      });
    }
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
  await p.clock.install({ time: now });
  await p.goto(base + "#overview");
  await p
    .getByRole("alert")
    .getByText(/모니터 정보를/)
    .waitFor();
  unavailable = false;
  await p.getByRole("button", { name: "다시 불러오기" }).click();
  await p.locator(".traffic").first().waitFor();
  assert.equal(await p.getByRole("alert").count(), 0);

  const legend = p.getByRole("button", { name: "신호등 안내" });
  const guide = p.getByRole("dialog", { name: "신호등 읽는 법" });
  await legend.press("Enter");
  await guide.getByText(/웹 접근 목표는 500 ms/).waitFor();
  assert.deepEqual(await guide.locator(".lightKey span").allTextContents(), [
    "정상",
    "주의",
    "실패",
    "미확인",
  ]);
  await guide.getByText(/최근 5회 중/).waitFor();
  await p.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  assert.ok(
    await legend.evaluate((button) => document.activeElement === button),
  );

  // Keep the same dialog open across a failed refresh and a recovery.
  const card = p.locator(".traffic").filter({ hasText: "MAPI" });
  const lamps = (card) =>
    card
      .locator(".housing span")
      .evaluateAll((nodes) =>
        nodes.map((node) => [node.dataset.tone, node.textContent]),
      );
  const noReading = ["off", "—"];
  const ok = ["ok", "200"];
  const valid = ["ok", "정상"];
  assert.deepEqual(await lamps(card), [ok, ["ok", "500"], valid]);
  assert.deepEqual(
    await lamps(p.locator(".traffic").filter({ hasText: "Aquadex" })),
    [ok, ["warn", "501"], valid],
  );
  assert.deepEqual(
    await lamps(p.locator(".traffic").filter({ hasText: "Cloudlet" })),
    Array(3).fill(noReading),
  );
  await card.press("Enter");
  const dialog = p.getByRole("dialog");
  await dialog.getByText("정상", { exact: true }).waitFor();
  const close = dialog.getByRole("button", { name: "닫기" });
  assert.equal(
    await close.evaluate((el) => getComputedStyle(el).borderTopWidth),
    "0px",
  );
  await close.hover();
  assert.equal(
    await close.evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  await p.keyboard.press("Tab");
  assert.ok(await close.evaluate((el) => el.matches(":focus-visible")));
  unavailable = true;
  await p.clock.fastForward(30000);
  await dialog
    .getByRole("alert")
    .getByText(/이전 정보/)
    .waitFor();
  unavailable = false;
  fail(1, 1);
  endpoint(1).latest.id = 101;
  await p.clock.fastForward(30000);
  await dialog.getByText("실패", { exact: true }).waitFor();
  assert.equal(await card.getAttribute("data-state"), "실패");
  assert.deepEqual(await lamps(card), [
    ["bad", "503"],
    ["ok", "500"],
    noReading,
  ]);
  assert.equal(await dialog.getByRole("alert").count(), 0);
  assert.equal(
    await dialog.getByText("관측 기록").getAttribute("href"),
    "#observation/101",
  );
  endpoint(1).failureSince = null;
  Object.assign(endpoint(1).latest, { id: 102, failure: null, status: 200 });
  await p.clock.fastForward(30000);
  await dialog.getByText("정상", { exact: true }).waitFor();
  assert.equal(
    await dialog.getByText("관측 기록").getAttribute("href"),
    "#observation/102",
  );
  await p.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await p.getByRole("alert").count(), 0);
  console.log("PASS retry, automatic refresh, open dialog and history link");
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
  await legend.click();
  await guide.getByText(/상태 API 목표는 1000 ms/).waitFor();
  await guide.getByRole("button", { name: "닫기" }).click();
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
  const health = p.locator(".traffic");
  const run = services[8].endpoints[1].latest;
  const savedRun = { ...run };
  assert.deepEqual(await lamps(health), [ok, ["ok", "1000"], valid]);
  for (const [failure, status, ms, expected] of [
    ["UNHEALTHY", 200, 1001, [ok, ["warn", "1001"], ["bad", "오류"]]],
    ["INVALID_JSON", 200, 50, [ok, ["ok", "50"], ["bad", "오류"]]],
    ["BODY_TOO_LARGE", 200, 38, [ok, ["ok", "38"], ["warn", "부분"]]],
    ["TIMEOUT", null, 3000, [noReading, ["bad", "초과"], noReading]],
    ["NETWORK_ERROR", null, 12, [["bad", "오류"], noReading, noReading]],
    ["NETWORK_ERROR", 200, 15, [ok, noReading, ["bad", "중단"]]],
  ]) {
    Object.assign(run, {
      failure,
      status,
      ms,
      complete: !["TIMEOUT", "NETWORK_ERROR", "BODY_TOO_LARGE"].includes(
        failure,
      ),
    });
    await reload();
    assert.deepEqual(await lamps(health), expected, failure);
  }
  Object.assign(run, savedRun);
  await reload();
  console.log("PASS separate HTTP, elapsed time and body verdicts");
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
  assert.equal(await nav.locator("span").innerText(), "2 / 2");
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
  const details = p.getByRole("dialog", { name: "Signals" });
  await details.waitFor();
  assert.match(await details.innerText(), /실패 시작/);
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
    const navFits = await p.locator(".rail").evaluate((bar) => {
      const [logo, menu, theme] = [...bar.children].map((el) =>
        el.getBoundingClientRect(),
      );
      const frame = document
        .querySelector(".boardPage")
        .getBoundingClientRect();
      const underline = getComputedStyle(bar.querySelector("nav"), "::before");
      const active = [...bar.querySelectorAll("nav a[aria-current] span")]
        .find((el) => el.getClientRects().length)
        .getBoundingClientRect();
      const left =
        menu.left +
        bar.querySelector("nav").clientLeft +
        new DOMMatrix(underline.transform).m41;
      return (
        parseFloat(underline.height) === 2 &&
        Math.abs(left - active.left) < 1 &&
        Math.abs(parseFloat(underline.width) - active.width) < 1 &&
        (innerWidth < 1280 ||
          (Math.abs(logo.left - frame.left) < 1 &&
            Math.abs(theme.right - frame.right) < 1)) &&
        logo.right <= menu.left &&
        menu.right <= theme.left &&
        theme.right <= innerWidth &&
        (innerWidth <= 740
          ? Math.abs((menu.left + menu.right) / 2 - innerWidth / 2) < 1
          : Math.abs(
              theme.left -
                menu.right -
                parseFloat(getComputedStyle(bar).columnGap),
            ) < 1) &&
        bar.getBoundingClientRect().bottom <=
          document.querySelector(".boardPage").getBoundingClientRect().top + 1
      );
    });
    assert.ok(
      navFits,
      "Navigation and underline must align without covering content at " +
        width,
    );
    console.log(width, height, (await titles()).length, visible);
    assert.ok(
      visible.x <= 0 &&
        visible.y <= 0 &&
        visible.bottom >= 0 &&
        !visible.clip.length,
    );
    await legend.click();
    assert.ok(await guide.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
    const positions = await guide
      .locator("dt")
      .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().top));
    assert.ok(positions[0] < positions[1] && positions[1] < positions[2]);
    assert.ok(
      await legend.evaluate(
        (b) =>
          b.scrollWidth <= b.clientWidth + 1 &&
          b.getBoundingClientRect().right <= innerWidth,
      ),
    );
    await guide.getByRole("button", { name: "닫기" }).click();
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
  // The stale-data warning must leave room for the mobile landscape board.
  await p.setViewportSize({ width: 568, height: 320 });
  unavailable = true;
  await reload();
  await p.getByRole("alert").waitFor();
  await p.screenshot({ path: dir + "/landscape-alert.png" });
  assert.ok(
    await p
      .locator(".traffic")
      .first()
      .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
  );
  unavailable = false;
  await reload();
  await p.getByRole("alert").waitFor({ state: "hidden" });
  // Removing a project clears stale filters without losing historical records.
  await p.setViewportSize({ width: 1440, height: 900 });
  services[2].project.name = "TRIPICK";
  await p.goto(base + "#observations/3/3");
  await p.reload();
  const project = p.locator(".projectChoice select");
  const path = p.locator(".endpointFilter");
  await p.locator(".runIdentity b").first().waitFor();
  assert.equal(await project.inputValue(), "3");
  assert.equal(await path.inputValue(), "3");
  services[2].state = "DELETED";
  const reset = p.waitForRequest((req) => {
    const url = new URL(req.url());
    return (
      url.pathname === "/api/monitor/history" &&
      !url.searchParams.has("project") &&
      !url.searchParams.has("endpoint")
    );
  });
  await p.clock.fastForward(30000);
  await reset;
  await p
    .locator(".runIdentity")
    .getByText("TRIPICK (삭제됨)")
    .first()
    .waitFor();
  for (const select of [project, path]) {
    assert.equal(await select.inputValue(), "");
    assert.equal(await select.locator('option[value="3"]').count(), 0);
    assert.equal(await select.locator('option[value="10"]').count(), 1);
    assert.doesNotMatch(await select.textContent(), /삭제됨|TRIPICK/);
  }
  assert.equal(await p.locator('a[href="#observation/3"]').count(), 1);
  console.log("PASS deleted project hidden in filters, record link retained");
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
    [320, 568],
    [568, 320],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(120);
    const boxes = p.locator(".runRow input");
    assert.equal(await boxes.count(), 0);
    const capacity = await p.locator(".runRow").count();
    await p.getByRole("button", { name: "기록 비교" }).press("Enter");
    await p.waitForTimeout(220);
    assert.equal(await boxes.count(), capacity);
    await boxes.first().press("Space");
    await p.getByText(/1 \/ 2 · 같은 경로/).waitFor();
    if ((await boxes.count()) === 3)
      assert.equal(await boxes.last().isDisabled(), true);
    if ((await boxes.count()) === 1)
      await p
        .locator(".historyPages")
        .getByRole("button", { name: "다음 페이지" })
        .click();
    await p.locator('.runRow input[aria-label="실행 81 선택"]').check();
    assert.equal(
      await p.getByRole("link", { name: "두 실행 비교" }).getAttribute("href"),
      "#difference/3/81",
    );
    await p.waitForTimeout(160);
    await p.screenshot({ path: dir + "/compare-" + width + ".png" });
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      0,
    );
    const pagerBefore = await p.locator(".historyPages").textContent();
    await p.keyboard.press("Escape");
    assert.equal(await p.locator(".historyPages").textContent(), pagerBefore);
    await p.getByRole("button", { name: "기록 비교" }).waitFor();
    assert.equal(await boxes.count(), 0);
    await p.goto(base + "#observations");
    await p.reload();
    await p.locator(".runIdentity").first().waitFor();
  }
  console.log("PASS explicit comparison, same endpoint, cancel and keyboard");
  const group = services[8];
  group.automatic = true;
  data.originLimit = 160;
  for (const e of group.endpoints) {
    e.minutes = e.kind === "WEB" ? 30 : 15;
    e.verified = true;
    data.routes.push({
      ...group.project,
      path: e.path,
      kind: e.kind,
      automatic: true,
      dailyLimit: e.kind === "WEB" ? 52 : 100,
      timeoutMs: 3000,
    });
  }
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.goto(base + "#service/9");
  await p.reload();
  const web = p.locator(".opEndpoint").first();
  await web.getByText(/경로 48\/52회 · 주소 합계 144\/160회/).waitFor();
  assert.equal(await p.getByText(/한도 초과/).count(), 0);
  await web.getByLabel("자동 주기").selectOption("5");
  await web
    .getByText(/경로 288\/52회 · 주소 합계 384\/160회 · 한도 초과/)
    .waitFor();
  await p.screenshot({ path: dir + "/budget.png" });
  await web.getByRole("button", { name: "취소" }).click();
  assert.equal(await web.getByLabel("자동 주기").inputValue(), "30");
  await web.getByRole("button", { name: "수정" }).click();
  await web.locator('input[name="minutes"]').fill("28");
  await web.getByText(/경로 52\/52회 · 주소 합계 148\/160회/).waitFor();
  data.originLimit = 145;
  await p.clock.fastForward(30000);
  await web.getByText(/148\/145회 · 한도 초과/).waitFor();
  console.log("PASS editable schedule and origin/path limits");
  group.endpoints[0].awaitingAutomatic = true;
  Object.assign(group.endpoints[0].latest, {
    automatic: false,
    failure: null,
    status: 200,
    ms: 140,
  });
  await p.clock.fastForward(30000);
  await web.getByText("수동 정상 · 자동 재확인 대기").waitFor();
  await p.goto(base + "#overview");
  const pending = p.locator(".traffic").filter({ hasText: "Signals" });
  await pending.getByText("재확인 대기").waitFor();
  assert.equal(await pending.getAttribute("data-state"), "주의");
  group.endpoints[0].awaitingAutomatic = false;
  group.endpoints[0].latest.automatic = true;
  await p.clock.fastForward(30000);
  await p
    .locator('.traffic[data-state="정상"]')
    .filter({ hasText: "Signals" })
    .waitFor();
  console.log("PASS manual success stays yellow until automatic recovery");
  assert.deepEqual(errors, []);
  console.log(
    "PASS priority, stable incidents, recovery, cross-tab alert, duplicate project, pagination",
  );
} finally {
  await browser.close();
}
