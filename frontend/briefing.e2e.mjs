import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { base } from "./browser.mjs";

// Only the static bundle comes from MAPI. All records below are synthetic.
const dir = "../build/browser/briefing";
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    locale: "ko-KR",
    reducedMotion: "reduce",
    viewport: { width: 1240, height: 780 },
  });
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const at = (m) => new Date(Date.now() - m * 60000).toISOString();
  const data = { paused: false, changes: [], routes: [], services: [] };
  ["Atlas", "Beacon", "Harbor", "Notebook"].forEach((name, i) => {
    const id = i + 1;
    const origin = "https://" + name.toLowerCase() + ".example";
    data.routes.push({
      environment: "Production",
      origin,
      kind: "WEB",
      path: "/",
      automatic: true,
      dailyLimit: 52,
    });
    data.services.push({
      id,
      state: "ACTIVE",
      automatic: true,
      project: { projectId: id, name, origin, environment: "Production" },
      endpoints: [
        { id, kind: "WEB", path: "/", minutes: 15, verified: true, used: 2 },
      ],
    });
  });
  const endpoint = (n) => data.services[n - 1].endpoints[0];
  let run = 100;
  function settle(minutes = 1) {
    data.paused = false;
    delete data.watches;
    data.services.forEach((s, i) =>
      Object.assign(s.endpoints[0], {
        due: at(minutes - 15),
        failureCheckPending: false,
        latest: {
          id: ++run,
          endpoint: i + 1,
          at: at(minutes),
          automatic: true,
          status: 200,
          failure: null,
          ms: 120,
          complete: true,
          attempts: 1,
        },
      }),
    );
  }
  const event = (values) => ({
    paths: 1,
    kind: "WEB",
    failure: "TIMEOUT",
    status: null,
    cause: "TARGET_SLOW",
    start: at(300),
    end: at(252),
    resolution: "UNASSISTED",
    momentary: false,
    interrupted: false,
    run: 11,
    ...values,
  });
  const quiet = {
    since: at(1440),
    until: at(0),
    incidents: 0,
    unassisted: 0,
    momentary: 0,
    carried: 0,
    asleep: 0,
    repaired: 0,
    events: [],
    slow: [],
    repairs: [],
    gapMinutes: 30,
    gaps: [],
  };
  const busy = {
    ...quiet,
    incidents: 5,
    unassisted: 5,
    momentary: 1,
    asleep: 2,
    repaired: 1,
    events: [
      event({ names: ["Atlas"] }),
      event({
        names: ["Beacon"],
        momentary: true,
        start: at(400),
      }),
      event({
        names: ["Beacon", "Harbor", "Notebook"],
        paths: 3,
        cause: "SHARED_NETWORK",
        start: at(500),
      }),
    ],
    repairs: [
      {
        at: at(200),
        type: "PROBE_RESTART",
        name: "eaai",
        result: "OK",
        run: null,
      },
    ],
    slow: [
      {
        endpoint: 3,
        name: "Harbor",
        kind: "WEB",
        count: 4,
        worstMs: 2541,
        at: at(90),
        run: 12,
      },
      {
        endpoint: 1,
        name: "Atlas",
        kind: "WEB",
        count: 1,
        worstMs: 700,
        at: at(95),
        run: 13,
      },
    ],
    gaps: [
      { from: at(800), to: at(740) },
      { from: at(640), to: at(600) },
    ],
  };
  let summary = busy;
  let reads = 0;
  await page.route("**/*", (r) => {
    const url = new URL(r.request().url());
    assert.equal(r.request().method(), "GET");
    if (!url.href.startsWith(base)) return r.abort();
    const p = url.pathname;
    if (p === "/api/monitor") return r.fulfill({ json: data });
    if (p === "/api/monitor/briefing") {
      reads++;
      return summary
        ? r.fulfill({ json: summary })
        : r.fulfill({ status: 503, json: {} });
    }
    if (p === "/" || /^\/assets\/[\w.-]+$/.test(p))
      return r.fulfill({ path: "dist" + (p === "/" ? "/index.html" : p) });
    return r.abort();
  });
  const box = page.locator(".briefing");
  const rows = box.locator("li");
  const toggle = box.locator("header button");
  async function show(tone, text) {
    await page.goto(base + "#overview");
    await page.reload();
    await box.locator("h2", { hasText: text }).waitFor();
    assert.equal(await box.getAttribute("data-tone"), tone);
  }

  settle();
  await show("ok", "지금 모든 자동 점검이 정상");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 5);
  const text = await box.innerText();
  for (const part of [
    /새 장애 5건 · 스스로 정상화 5건 · MAPI가 복구 1건 · 맥 절전으로 끊긴 점검 2건 제외 · 점검 공백 1시간 40분/,
    /EAAI 점검기[\s\S]*자동 재시작 후 검증 통과/,
    /Atlas[\s\S]*48분 뒤 스스로 정상화/,
    /Beacon[\s\S]*다시 확인하니 정상/,
    /Beacon 외 2곳[\s\S]*인터넷 연결 문제로 추정/,
    /응답 지연 4회 · 최대 2,541 ms/,
    /30분 넘게 점검하지 못한 구간이 2번/,
    /직접 조치할 항목이 없어요/,
    /외 1건/,
  ])
    assert.match(text, part);
  assert.equal(
    await rows.nth(1).locator("a").getAttribute("href"),
    "#observation/11",
  );
  for (const [width, height] of [
    [1240, 780],
    [768, 600],
    [375, 740],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(80);
    const layout = await page.evaluate(() => {
      const box = document.querySelector(".briefing").getBoundingClientRect();
      const board = document
        .querySelector(".trafficBoard")
        .getBoundingClientRect();
      const card = document.querySelector(".traffic").getBoundingClientRect();
      return {
        fits:
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
        order: board.top >= box.bottom,
        card: card.height,
        inside: card.bottom <= board.bottom + 1,
      };
    });
    assert.ok(
      layout.fits && layout.order && layout.inside && layout.card >= 84,
      width + " " + JSON.stringify(layout),
    );
    await page.screenshot({
      path: dir + "/open-" + width + ".png",
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1240, height: 780 });
  await toggle.focus();
  await page.keyboard.press("Enter");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await rows.count(), 0);
  await page.screenshot({ path: dir + "/closed.png" });
  await show("ok", "정상");
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  // Yesterday's choice doesn't hide this morning's briefing.
  await page.evaluate(() =>
    localStorage.setItem("mapiBriefingClosed", "2026-01-01"),
  );
  await page.reload();
  await rows.first().waitFor();
  // The companion forgets why a source failed. The incident doesn't.
  summary = {
    ...quiet,
    events: [
      event({
        names: ["Beacon", "Harbor"],
        paths: 2,
        kind: "HEALTH",
        failure: "UNHEALTHY",
        status: 200,
        cause: "SHARED_PROBE",
        reason: "NETWORK",
        start: at(600),
      }),
      event({
        names: ["Atlas"],
        kind: "HEALTH",
        failure: "UNHEALTHY",
        status: 200,
        cause: "SOURCE_STATUS",
        reason: "LIMIT",
        start: at(700),
      }),
    ],
  };
  await page.reload();
  await rows.getByText("동시에 기관과 연결 실패").waitFor();
  await rows.getByText("기관 호출 제한", { exact: true }).waitFor();
  assert.doesNotMatch(await box.innerText(), /공통 점검기 문제로 추정/);
  summary = busy;
  console.log("PASS daily briefing, grouping, repairs, gaps, layout, collapse");

  // Waking the Mac: every reading is old and due, but nothing has failed.
  settle(600);
  Object.assign(endpoint(1).latest, { at: at(0) });
  endpoint(1).due = at(-15);
  await show("warn", "멈췄던 점검을 다시 하고 있어요 · 3개 남음");
  settle();
  Object.assign(endpoint(2).latest, { failure: "TIMEOUT", status: null });
  endpoint(2).failureCheckPending = true;
  await show("warn", "MAPI가 경로 1개를 다시 확인하고 있어요");
  endpoint(2).failureCheckPending = false;
  // The second and third rechecks are still MAPI's work.
  endpoint(2).failureRecheckAt = at(-2);
  await show("warn", "MAPI가 경로 1개를 다시 확인하고 있어요");
  endpoint(3).latest.failure = "TIMEOUT";
  await show("bad", "경로 1개 확인이 필요해요");
  endpoint(3).latest.failure = null;
  delete endpoint(2).failureRecheckAt;
  await show("bad", "경로 1개 확인이 필요해요");
  assert.doesNotMatch(await box.innerText(), /조치할 항목이 없|항목은 없/);
  settle();
  data.watches = [{ name: "stepnav", state: "FAILED", at: 0, events: [] }];
  await show("bad", "StepNav 점검기 확인이 필요해요");
  settle();
  // Failures caused only by the companion's settings are not provider outages.
  const probed = {
    environment: "Local",
    origin: "http://127.0.0.1:18701",
    kind: "HEALTH",
    path: "/api/health",
  };
  const saved = structuredClone([data.routes[0], data.services[0]]);
  Object.assign(data.routes[0], probed);
  Object.assign(data.services[0].project, probed);
  Object.assign(endpoint(1), { kind: probed.kind, path: probed.path });
  endpoint(1).latest.failure = "UNHEALTHY";
  data.sourceProbes = [probed.origin];
  data.sourceFaults = { [probed.origin]: "CONFIG" };
  await show("bad", "점검기 설정 확인이 필요해요 · 경로 1개");
  await box.getByText(/기관 장애가 아니에요/).waitFor();
  endpoint(2).latest.failure = "TIMEOUT";
  await show("bad", "경로 2개 확인이 필요해요");
  // While the companion behind a path restarts, the path is not a person's job.
  settle();
  data.sourceFaults = {};
  endpoint(1).latest.failure = "NETWORK_ERROR";
  const report = page.locator(".reportToggle");
  data.watches = [{ name: "stepnav", state: "RESTARTING", at: 0, events: [] }];
  await show("warn", "MAPI가 경로 1개를 다시 확인하고 있어요");
  assert.equal(await report.getAttribute("data-alert"), "checking");
  data.watches[0].state = "FAILED";
  await show("bad", "경로 1개와 StepNav 점검기 확인이 필요해요");
  assert.equal(await report.getAttribute("data-alert"), "true");
  // An error answered by the provider is named at the top, not left to the user.
  settle();
  endpoint(1).latest.failure = "UNHEALTHY";
  data.sourceFaults = { [probed.origin]: "HTTP" };
  await show("warn", "기관 장애 1곳 · 다른 자동 점검에는 실패가 없어요");
  await box.getByText(/직접 조치할 항목은 없어요/).waitFor();
  endpoint(2).latest.failure = "TIMEOUT";
  await show("bad", "경로 1개 확인이 필요해요");
  await box.getByText(/직접 조치할 항목은 없어요/).waitFor();
  // Same failure on a path that is only checked by hand.
  settle();
  endpoint(1).latest.failure = "UNHEALTHY";
  data.services[0].automatic = false;
  await show("ok", "자동 점검은 모두 정상이에요 · 기관 장애 1곳");
  const notice = await box.locator(".agencyNote").innerText();
  assert.match(notice, /Atlas · 기관 서버가 오류를 반환했어요/);
  await page.getByRole("button", { name: /^수동 점검 1개$/ }).click();
  const manual = page.getByRole("dialog", { name: "수동 점검" });
  await manual.getByText(/^기관 장애 · /).waitFor();
  await page.reload();
  // The name leads to the project, which gives the same reason.
  await box.locator(".agencyNote").getByRole("link", { name: "Atlas" }).click();
  await page.waitForURL(/#service\/1$/);
  await page
    .locator(".opError")
    .getByText(/기관 장애로 보여요/)
    .waitFor();
  // A lost connection may be this Mac, so the provider is not blamed.
  data.sourceFaults = { [probed.origin]: "NETWORK" };
  await show("warn", "수동 점검 1개 확인이 필요해요");
  assert.equal(await box.locator(".agencyNote").count(), 0);
  // An old manual failure says nothing about now.
  endpoint(1).latest.at = at(1500);
  await show("ok", "지금 모든 자동 점검이 정상");
  await page.getByRole("button", { name: /^수동 점검 1개$/ }).click();
  await manual.getByText(/^미확인 · /).waitFor();
  [data.routes[0], data.services[0]] = saved;
  delete data.sourceProbes;
  delete data.sourceFaults;
  settle();
  endpoint(3).latest.ms = 900;
  await show("warn", "경로 1개의 응답이 느려요");
  await box.getByText("지금도 느림").waitFor();
  data.paused = true;
  await show("off", "자동 관측이 멈춰 있어요");
  console.log("PASS wake-up, recheck, failure, probe, slow and paused states");

  settle();
  summary = quiet;
  await show("ok", "정상");
  await box.getByText("지난 24시간 · 새 장애 없음", { exact: true }).waitFor();
  assert.equal(await toggle.count(), 0);
  summary = null;
  await show("ok", "정상");
  await box.getByText("기록을 불러오지 못했어요").waitFor();
  assert.ok(reads > 0);
  assert.deepEqual(errors, []);
  console.log("PASS quiet day, unavailable history, no requests but reads");
} finally {
  await browser.close();
}
