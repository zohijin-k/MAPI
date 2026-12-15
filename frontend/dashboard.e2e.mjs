import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base =
  "http://127.0.0.1:" + Number(process.env.MAPI_DEMO_PORT || 18083) + "/";
const output = "../build/browser/dashboard/";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    locale: "ko-KR",
    timezoneId: "America/New_York",
  });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const label = (name) => page.getByLabel(name, { exact: true });
  const ready = () => page.getByText("최근 호출", { exact: true }).waitFor();
  const metric = (i) => page.locator(".metrics strong").nth(i).innerText();
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  let rows = null;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (!url.href.startsWith(base) || route.request().method() !== "GET")
      return route.abort();
    if (rows && url.pathname === "/api/dashboard")
      return route.fulfill({ json: { calls: rows.length, registered: 2 } });
    if (rows && url.pathname === "/api/executions") {
      const offset = 100 * Number(url.searchParams.get("page"));
      return route.fulfill({ json: rows.slice(offset, offset + 100) });
    }
    return route.continue();
  });
  async function shot(file) {
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.documentElement.scrollHeight <= innerHeight &&
          [...document.querySelectorAll(".slot,.charts")].every(
            (el) => el.scrollHeight <= el.clientHeight + 1,
          ),
      ),
      file,
    );
    await page.screenshot({ path: output + file + ".png", fullPage: true });
  }
  await page.goto(base + "#dashboard");
  await ready();
  const before = await (await fetch(base + "api/dashboard")).json();
  assert.equal(await metric(1), before.calls + " 건");
  await shot("desktop");
  await click("응답 목표");
  await click("기간 비교");
  await shot("controls");
  await click("기간 비교");
  assert.equal(await label("조회 기간").inputValue(), "all");
  await click("기간 비교");
  for (const width of [1024, 390, 375, 320]) {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 844 });
    await page.reload();
    await ready();
    await shot("width" + width);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await click("초기화");
  // A deterministic multi-page fixture exists only inside the browser.
  rows = Array.from({ length: 106 }, (_, i) => ({
    id: i + 1,
    apiId: (i % 2) + 1,
    method: "GET",
    externalStatus: i % 2 ? 429 : 200,
    success: i % 2 === 0,
    requestedAt:
      i === 0
        ? "2026-01-01T14:59:59.999Z"
        : i < 101
          ? "2026-01-01T15:00:00Z"
          : "2026-01-02T15:00:00Z",
    durationMs: (i + 1) * 10,
    observation: {
      apiName: i % 2 ? "대기" : "정류소",
      bytesRead: 1,
      bodyComplete: true,
    },
  }));
  await page.reload();
  await ready();
  assert.equal(await metric(1), "106 건");
  await label("조회 기간").selectOption("custom");
  await label("시작일").fill("2026-01-02");
  await label("종료일").fill("2026-01-02");
  await click("기간 비교");
  assert.equal(await metric(1), "100 건");
  assert.equal(await metric(2), "50.0 %");
  assert.equal(await metric(3), "515.0 ms");
  assert.match(await page.locator(".metrics").innerText(), /이전 1건.*\+99건/);
  await page.locator(".donut circle").last().dispatchEvent("click");
  assert.equal(await metric(1), "50 건");
  assert.equal(await page.locator(".runs .good").count(), 0);
  await label("API 필터").selectOption("1");
  assert.equal(await metric(1), "0 건");
  await click("실패만 보기");
  assert.equal(await metric(1), "50 건");
  await label("API 필터").selectOption("0");
  await click("응답 목표");
  await label("목표 응답 시간").press("Home");
  assert.match(await page.locator(".projection").innerText(), /초과 100건/);
  await label("목표 응답 시간").press("End");
  assert.match(await page.locator(".projection").innerText(), /초과 0건/);
  await page.locator(".trend-plot").press("ArrowRight");
  await page.locator(".trend-readout").waitFor();
  const box = await page.locator(".trend-plot").boundingBox();
  await page.mouse.move(box.x + 100, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 120, { steps: 8 });
  await page.mouse.up();
  assert.ok((await page.locator(".trend-plot circle").count()) < 20);
  await shot("fixture");
  await click("구간 확대 해제");
  assert.equal(await page.locator(".trend-plot circle").count(), 20);
  await click("최근 구간 확대");
  assert.equal(await page.locator(".trend-plot circle").count(), 10);
  await click("초기화");
  assert.equal(await page.locator(".trend-plot circle").count(), 20);
  await label("최근 호출 범위").selectOption("50");
  assert.equal(await page.locator(".trend-plot circle").count(), 50);
  await click("다음");
  assert.match(await page.locator(".pager").innerText(), /2 페이지/);
  rows = [];
  await page.reload();
  await ready();
  assert.equal(await metric(1), "0 건");
  rows = null;
  await page.goto(base + "#dashboard");
  await page.reload();
  await ready();
  if (before.calls > 0) {
    await label("API 필터").selectOption({ index: 1 });
    const selected = await label("API 필터").inputValue();
    const last = page.locator(".trend-plot circle").last();
    await last.hover();
    await page.locator(".trend-readout").waitFor();
    await shot("crosshair");
    await last.click();
    await page.waitForURL("**/#result/*");
    await page.getByText("응답 탐색기", { exact: true }).first().waitFor();
    await page.goBack();
    await ready();
    assert.equal(await label("API 필터").inputValue(), selected);
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    browser.version(),
    before.calls,
    "saved runs, 106 fixture runs, KST boundaries, filters, comparison, slider, chart zoom, drilldown and mobile layout",
  );
} finally {
  await browser.close();
}
