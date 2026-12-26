import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { base } from "./browser.mjs";

const dir = "../build/browser/guidance";
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    locale: "ko-KR",
    reducedMotion: "reduce",
    viewport: { width: 1200, height: 840 },
  });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const stamp = (min) => new Date(Date.now() - min * 60000).toISOString();
  const run = (id, ms = 218) => ({
    id,
    endpoint: 1,
    at: stamp(11 - id),
    automatic: true,
    status: 200,
    ms,
    failure: null,
    complete: true,
    attempts: 1,
    bytes: 42,
  });
  const route = {
    environment: "Local",
    origin: "http://localhost:8080",
    kind: "WEB",
    path: "/",
    dailyLimit: 50,
    automatic: true,
  };
  const e = {
    id: 1,
    kind: route.kind,
    path: route.path,
    verified: true,
    used: 3,
    minutes: 15,
    due: stamp(-14),
    latest: run(10, 588),
  };
  const service = {
    id: 1,
    state: "ACTIVE",
    automatic: true,
    project: {
      projectId: 1,
      name: "Sample",
      environment: route.environment,
      origin: route.origin,
    },
    endpoints: [e],
  };
  const data = {
    services: [service],
    routes: [route],
    paused: false,
    changes: [],
  };
  let rows = [run(9), run(8), run(7), run(6)],
    posts = 0,
    reject = false,
    historyDown = false;
  const refreshCalls = [],
    diagnoses = [];
  const failure = { ...run(1), status: 503, failure: "HTTP_ERROR" };
  await page.route("**/*", async (r) => {
    const url = new URL(r.request().url());
    const path = url.pathname;
    if (!url.href.startsWith(base)) return r.abort();
    if (r.request().method() === "POST") {
      if (path.endsWith("/recheck-source")) {
        const endpoint = Number(path.split("/").at(-2));
        const target = data.services.find((x) => x.id === endpoint)
          .endpoints[0];
        assert.equal(r.request().postDataJSON().observation, target.latest.id);
        refreshCalls.push(endpoint);
        if (endpoint === 3)
          return r.fulfill({
            status: 409,
            json: {
              code: "REQUEST_REJECTED",
              message: "최신 상태가 바뀌었습니다.",
            },
          });
        const id = target.latest.id + 100;
        const failure = endpoint === 2 ? "UNHEALTHY" : null;
        target.latest = { ...target.latest, id, failure, automatic: false };
        target.awaitingAutomatic = !failure;
        return r.fulfill({
          json: {
            observation: id,
            refreshed: endpoint === 1,
            reason: failure ? "LIMIT" : "OK",
            checkedAt: stamp(0),
            failure,
          },
        });
      }
      if (path.endsWith("/diagnose")) {
        assert.equal(path, "/api/monitor/endpoints/1/diagnose");
        assert.equal(r.request().postDataJSON().observation, e.latest.id);
        diagnoses.push(e.latest.id);
        e.latest = { ...run(11), automatic: false };
        return r.fulfill({ json: 11 });
      }
      posts++;
      assert.equal(path, "/api/monitor/endpoints/1/check");
      if (reject)
        return r.fulfill({
          status: 409,
          json: { code: "REQUEST_REJECTED", message: "이미 확인 중입니다." },
        });
      e.latest = { ...run(11), automatic: false };
      return r.fulfill({ json: 11 });
    }
    if (path === "/api/monitor") return r.fulfill({ json: data });
    if (path === "/api/monitor/history/1")
      return r.fulfill({ json: { run: failure, shape: null } });
    if (path === "/api/monitor/history/10")
      return r.fulfill({ json: { run: e.latest, shape: null } });
    if (path === "/api/monitor/history") {
      if (historyDown) return r.fulfill({ status: 503, json: {} });
      return r.fulfill({
        json: [
          e.latest,
          { ...run(7, 740), endpoint: 2 },
          run(12, 741),
          ...rows,
        ],
      });
    }
    if (path === "/" || /^\/assets\/[\w.-]+$/.test(path))
      return r.fulfill({
        path: "dist" + (path === "/" ? "/index.html" : path),
      });
    return r.abort();
  });
  const guide = page.locator(".guide");
  const button = guide.getByRole("button", {
    name: /^지금 (한 번 확인|자동 진단)$/,
  });
  const modal = page.getByRole("dialog");
  async function show(message, canCheck = false) {
    await page.goto(base + "#overview");
    await page.reload();
    await page.locator("button.traffic").first().click();
    await guide.getByText(message).first().waitFor();
    assert.equal(await button.count(), Number(canCheck), String(message));
    assert.ok(await modal.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
  }
  route.kind = e.kind = "JSON";
  e.minutes = 60;
  e.due = stamp(-17);
  e.latest = { ...run(10, 2541), at: stamp(43) };
  e.latencyCheckPending = true;
  await show(/직접 누를 필요 없어요/);
  assert.equal(
    await page.getByRole("button", { name: "모두 자동 점검" }).count(),
    0,
  );
  e.latencyCheckPending = false;
  e.recheckedFromMs = 2541;
  e.latest = run(11, 111);
  await guide.getByText(/2541 ms → 111 ms/).waitFor({ timeout: 9000 });
  assert.equal(await button.count(), 0);
  assert.deepEqual(diagnoses, []);
  assert.equal(posts, 0);
  e.latest = run(11, 622);
  await show(/다시 확인해도 응답이 느려요/);
  delete e.recheckedFromMs;
  e.latest = run(10, 588);
  await show(/다음 자동 관측을 기다려/);
  e.latest = { ...run(10, 8000), failure: "TIMEOUT", status: null };
  e.failureCheckPending = true;
  await show(/곧 다시 확인할 예정/);
  // Red means that a person has to act. A booked recheck stays yellow.
  async function light(state) {
    const tile = page.locator("button.traffic").first();
    assert.equal(await tile.getAttribute("data-state"), state);
    assert.equal(
      (await tile.locator('[data-tone="bad"]').count()) > 0,
      state === "실패",
    );
    assert.equal(await guide.getAttribute("data-result"), state);
  }
  await light("주의");
  e.failureCheckPending = false;
  e.recheckedFromFailure = "TIMEOUT";
  e.latest = run(11, 111);
  await guide.getByText(/잠깐 끊겼다가 정상/).waitFor({ timeout: 9000 });
  assert.equal(await button.count(), 0);
  e.latest = { ...run(11, 8000), failure: "TIMEOUT", status: null };
  e.failureRecheckAt = stamp(3);
  await show(/다시 확인해도 실패했어요/);
  await guide.getByText(/이후 자동으로 한 번 더 확인해요/).waitFor();
  await light("주의");
  await modal.screenshot({ path: dir + "/rechecking.png" });
  delete e.failureRecheckAt;
  await show(/다시 확인해도 실패했어요/, true);
  await light("실패");
  // The Mac's own sleep is nobody's outage, until a check fails while it is awake.
  e.latest.asleep = true;
  e.failureRecheckAt = stamp(-1);
  await show(/맥이 잠들면서 점검이 끊긴/);
  await guide.getByText(/곧 다시 확인하고/).waitFor();
  await light("주의");
  delete e.failureRecheckAt;
  // Without a booked recheck the next check can be an hour away, so asking
  // sooner stays possible.
  await show(/맥이 잠들면서 점검이 끊긴/, true);
  await guide.getByText(/장애로 세지 않고 알림도 보내지 않아요/).waitFor();
  await light("주의");
  await modal.screenshot({ path: dir + "/asleep.png" });
  delete e.latest.asleep;
  await show(/다시 확인해도 실패했어요/, true);
  await light("실패");
  delete e.recheckedFromFailure;
  delete e.failureCheckPending;
  assert.deepEqual(diagnoses, []);
  assert.equal(posts, 0);
  console.log("PASS brief failure rechecked without a click");
  route.kind = e.kind = "WEB";
  e.minutes = 15;
  e.due = stamp(-14);
  e.latest = { ...run(10, 588), automatic: false };
  console.log(
    "PASS no click or POST needed for automatic latency confirmation",
  );
  await show(/목표보다 88 ms/, true);
  await guide.getByRole("button", { name: "지금 자동 진단" }).click();
  await guide.getByText(/점검 결과를 저장/).waitFor();
  assert.deepEqual(diagnoses, [10]);
  const gap = {
    ...run(10, 0),
    runState: "UNKNOWN",
    lastConfirmedAt: stamp(15),
    status: null,
    complete: false,
  };
  e.latest = gap;
  await show(/마지막 정상 응답/);
  assert.doesNotMatch(await modal.innerText(), /부분 수신|\b0 ms/);
  await page.goto(base + "#observation/10");
  await page.getByText("결과 미확인", { exact: true }).waitFor();
  await page.getByText("마지막 정상 응답", { exact: true }).waitFor();
  e.latest = { ...run(10, 588), automatic: false };
  data.services.push({
    ...service,
    id: 2,
    project: { ...service.project, name: "Gap", projectId: 2 },
    endpoints: [{ ...e, id: 2, latest: { ...gap, endpoint: 2 } }],
  });
  await page.goto(base + "#overview");
  await page.reload();
  await page.getByRole("button", { name: "모두 자동 점검" }).click();
  await modal.getByText(/재전송 보류/).waitFor();
  await modal.getByRole("button", { name: "1개 점검 시작" }).click();
  await modal.getByText(/정상 확인 1개 · 대기 또는 확인 필요 1개/).waitFor();
  await modal.screenshot({ path: dir + "/diagnosis.png" });
  assert.deepEqual(diagnoses, [10, 10]);
  data.services.pop();
  e.latest = run(10, 588);
  await show(/목표보다 88 ms/);
  await guide.getByText(/최근 5회/).waitFor();
  assert.match(await guide.innerText(), /다음 자동 관측을 기다려/);
  await modal.screenshot({ path: dir + "/wait.png" });
  rows = [run(9, 640), run(8, 730), run(7), run(6)];
  await show(/5회 중 3회/);
  await modal.screenshot({ path: dir + "/slow.png" });
  await page.goto(base + "#observation/1");
  await guide.getByText(/최신 상태 지연/).waitFor();
  await guide.getByRole("link", { name: /최신 결과/ }).click();
  await guide.getByText(/5회 중 3회/).waitFor();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => localStorage.setItem("mapiTheme", "dark"));
  route.kind = e.kind = "HEALTH";
  e.latest = { ...run(10), failure: "UNHEALTHY" };
  data.services.push({
    ...service,
    id: 2,
    project: { ...service.project, projectId: 2, name: "Other" },
    endpoints: [{ ...e, id: 2, latest: { ...e.latest, endpoint: 2 } }],
  });
  await show(/로컬 상태 경로 2개/);
  await modal.screenshot({ path: dir + "/health.png" });
  data.services.pop();
  await show(/마지막 갱신 시각/, true);
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.evaluate(() => localStorage.removeItem("mapiTheme"));
  e.latest = { ...run(10), status: 429, failure: "HTTP_ERROR" };
  service.blocked = stamp(-17);
  await show(/호출을 기다려야/);
  service.blocked = null;
  service.automatic = false;
  await show(/등록된 대기 시간이/, true);
  service.automatic = true;
  for (const [code, message] of [
    [403, /접근할 수/],
    [404, /경로를 찾지/],
    [503, /서버가 오류/],
    [301, /다른 주소/],
  ]) {
    e.latest = { ...failure, id: 10, status: code };
    await show(message, true);
  }
  e.latest = run(10, 1900);
  data.paused = true;
  await show(/자동 관측 일시중지/, true);
  data.paused = false;
  for (const [reason, message] of [
    ["INVALID_JSON", /JSON으로/],
    ["TIMEOUT", /제한 시간/],
    ["NETWORK_ERROR", /연결하지/],
  ]) {
    e.latest = { ...run(10), failure: reason, status: null };
    await show(message, true);
  }
  e.latest = { ...run(10), failure: "BODY_TOO_LARGE", complete: false };
  await show(/응답의 일부/);
  e.latest = { ...run(10), at: stamp(31) };
  await show(/오래됐습니다/, true);
  e.latest = run(10);
  e.awaitingAutomatic = true;
  await show(/수동 점검은 통과/);
  e.awaitingAutomatic = false;
  await page.goto(base + "#observation/1");
  await guide.getByText(/이후 정상/).waitFor();
  await guide.getByRole("link", { name: /최신 결과/ }).click();
  await guide.getByText(/조치가 필요 없습니다/).waitFor();
  e.latest = { ...run(10), status: 503, failure: "HTTP_ERROR" };
  e.used = 50;
  await show(/한도를 모두/);
  e.used = 4;
  service.automatic = false;
  e.latest = run(10, 3117);
  historyDown = true;
  await show(/자동 관측이 진행되지/, true);
  await guide.getByText(/이력을 불러오지/).waitFor();
  assert.equal(posts, 0);
  reject = true;
  await button.click();
  await guide.getByText(/이미 확인 중/).waitFor();
  assert.equal(await button.count(), 0);
  historyDown = false;
  reject = false;
  await show(/자동 관측이 진행되지/, true);
  await button.dblclick();
  await guide.getByText(/점검 결과를 저장/).waitFor();
  await guide.getByText(/조치가 필요 없습니다/).waitFor();
  assert.equal(posts, 2);
  assert.deepEqual(errors, []);
  historyDown = false;
  service.automatic = true;
  route.path = e.path = "/api/health";
  // The newest failure comes first on the board. One shared time keeps these in
  // project order even when the clock ticks while they are being made.
  const failed = run(10, 5);
  const sources = [1, 2, 3, 4].map((id) => {
    const origin = "http://127.0.0.1:" + (18700 + id);
    return {
      ...service,
      id,
      project: {
        ...service.project,
        origin,
        name: ["정부24", "복지로 중앙", "복지로 지역", "온통청년"][id - 1],
        projectId: id,
      },
      endpoints: [
        {
          ...e,
          id,
          used: id === 4 ? 50 : 4,
          latest: {
            ...failed,
            endpoint: id,
            id: id * 10,
            failure: "UNHEALTHY",
          },
        },
      ],
    };
  });
  data.services = sources;
  data.routes = sources.map((s) => ({ ...route, origin: s.project.origin }));
  data.sourceProbes = sources.map((s) => s.project.origin);
  await page.setViewportSize({ width: 360, height: 740 });
  data.paused = true;
  await show(/자동 관측을 재개/);
  assert.equal(await guide.getByRole("button").count(), 0);
  data.paused = false;
  const first = sources[0].endpoints[0];
  const original = first.latest;
  first.latest = { ...original, attempts: 2, firstStatus: 200 };
  await show(/자동으로 다시 확인했지만/);
  const allSources = data.services;
  data.services = [sources[0]];
  first.latest = { ...first.latest, failure: null, ms: 2010 };
  await show(/오래된 기관 정보를 자동으로/);
  await guide.getByText(/원본 확인 시간/).waitFor();
  assert.equal(await guide.getByRole("button").count(), 0);
  first.latest = original;
  data.services = allSources;
  await show(/실패 3곳 갱신/);
  await modal.screenshot({ path: dir + "/recovery.png" });
  assert.equal(refreshCalls.length, 0);
  await guide.getByRole("button", { name: /실패 3곳/ }).click();
  await guide.getByText("정상 응답 1 / 3개").waitFor();
  await guide.getByText(/기관 호출 제한 중/).waitFor();
  await guide.getByText(/최신 상태가 바뀌었습니다/).waitFor();
  assert.deepEqual(refreshCalls, [1, 2, 3]);
  assert.ok(await modal.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
  await modal.screenshot({ path: dir + "/results.png" });
  await page.goto(base + "#overview");
  await page.reload();
  await page
    .locator("button.traffic")
    .filter({ hasText: "복지로 중앙" })
    .click();
  await guide.getByRole("button", { name: "이곳만 확인" }).click();
  await guide.getByText("정상 응답 0 / 1개").waitFor();
  assert.deepEqual(refreshCalls, [1, 2, 3, 2]);

  // A missing key or file is explained on opening, with no button to press.
  for (const [i, x] of sources.entries()) {
    x.endpoints[0].used = 4;
    x.endpoints[0].awaitingAutomatic = false;
    x.endpoints[0].latest = { ...original, endpoint: i + 1, id: 500 + i };
  }
  const origins = data.sourceProbes;
  data.watches = [{ name: "stepnav", state: "OK", at: 0, events: [] }];
  data.sourceFaults = Object.fromEntries(origins.map((o) => [o, "CONFIG"]));
  await show(/점검기 설정을 확인해야 해요/);
  const told = await guide.innerText();
  for (const part of [/기관 장애가 아니에요/, /\.env/, /다시 눌러도 바뀌지/])
    assert.match(told, part);
  assert.doesNotMatch(told, /Docker/);
  assert.equal(await guide.getByRole("button").count(), 0);
  await modal.screenshot({ path: dir + "/config.png" });
  // One misconfigured source is left out when the others are checked again.
  data.sourceFaults = { [origins[1]]: "CONFIG", [origins[0]]: "NETWORK" };
  await show(/기관 서버와 연결되지 않았습니다/);
  await guide.getByRole("button", { name: /실패 3곳/ }).waitFor();
  assert.doesNotMatch(await guide.innerText(), /복지로 중앙/);
  // Without the companion contract, only a probe known to run skips Docker.
  data.sourceProbes = [];
  data.sourceFaults = {};
  await show(/점검기는 켜져 있습니다/);
  assert.doesNotMatch(await guide.innerText(), /Docker/);
  // EAAI has no schedule: explain the cause and keep the single check.
  const [eaai] = sources;
  const agency = "http://127.0.0.1:18713";
  data.services = [eaai];
  eaai.automatic = false;
  eaai.project.origin = data.routes[0].origin = agency;
  data.sourceFaults = { [agency]: "HTTP" };
  await show(/기관 장애로 보여요/, true);
  await guide.getByText(/시간을 두고 한 번 확인하세요/).waitFor();
  await light("주의");
  await modal.screenshot({ path: dir + "/agency.png" });
  data.sourceFaults = { [agency]: "CONFIG" };
  await show(/EAAI 폴더와 \.env/, true);
  await light("실패");
  eaai.automatic = true;
  eaai.project.origin = data.routes[0].origin = origins[0];
  data.services = sources;
  data.sourceFaults = {};
  data.watches[0].state = "UNKNOWN";
  await show(/Docker Desktop에서 공통 점검기가/);
  assert.deepEqual(refreshCalls, [1, 2, 3, 2]);
  assert.deepEqual(errors, []);
  console.log(
    "PASS actionable guidance, scoped trends, correlated checks, stale data, limits, recovery and explicit one-shot checks",
  );
} finally {
  await browser.close();
}
