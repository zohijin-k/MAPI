// Capture only the loopback learning site. Run after examples on a fresh demo.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
const base =
  "http://127.0.0.1:" + Number(process.env.MAPI_DEMO_PORT || 18083) + "/";
const stats = async () => (await fetch(base + "api/dashboard")).json();
assert.equal((await (await fetch(base + "api/catalog")).json()).demo, true);
const initial = await stats();
assert.equal(initial.calls, 24, "Start a fresh demo and run examples first");
const dir = "../build/browser/film";
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const viewport = { width: 1440, height: 960 };
const context = await browser.newContext({
  locale: "ko-KR",
  viewport,
  recordVideo: { dir, size: viewport },
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(6500);
await page.route("**/*", (r) =>
  r.request().url().startsWith(base) ? r.continue() : r.abort(),
);
const pause = (ms) => page.waitForTimeout(ms);
const click = async (role, name) => {
  await page.getByRole(role, { name, exact: true }).click();
  await pause(340);
};
const shot = async (name) => {
  await page.mouse.move(1400, 42);
  await page.screenshot({ path: dir + "/" + name + ".png", fullPage: true });
};
async function define(name, target) {
  await click("link", "API 라이브러리");
  await click("link", "API 등록");
  await page.getByLabel("서비스명").fill(name);
  await page.getByLabel("엔드포인트").selectOption(target);
  if (target === "stations") await page.getByLabel("pageNo").fill("1");
  await pause(950);
  await click("button", "저장");
  await page.waitForURL(/#api\/\d+$/);
  await page.getByText("요청 설정", { exact: true }).waitFor();
  return page.url().split("/").at(-1);
}
async function execute(n, repeat = false) {
  if (repeat) {
    await click("button", "다시 실행");
    assert.equal(await page.getByLabel("pageNo").inputValue(), "1");
  } else await click("link", "실행 준비");
  await page.getByLabel("pageNo").fill(String(n));
  await pause(820);
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/executions"),
  );
  await click("button", "요청 전송");
  const response = await saved;
  assert.equal(response.status(), 201);
  await page.locator(".summary").waitFor();
  return response.json();
}
try {
  await page.goto(base + "#dashboard");
  await page.locator(".metrics").waitFor();
  await shot("dashboard");
  await pause(1800);
  await click("link", "학습 가이드");
  await shot("guide");
  await pause(2800);
  await define("지역별 기온 비교", "stations");
  for (const n of [1, 2]) {
    const run = await execute(n, n === 2);
    assert.equal(run.success, true);
    await page.getByText("temperature", { exact: true }).click();
    assert.match(
      await page.locator(".inspector").innerText(),
      n === 1 ? /BigDecimal/ : /String/,
    );
    await shot("temperature-" + n);
    await pause(1650);
    if (n === 2) await click("link", "API 상세");
  }
  await page.getByRole("checkbox").nth(1).check();
  await pause(400);
  await page.getByRole("checkbox").first().check();
  await click("button", "응답 비교 (2/2)");
  for (const [kind, key] of [
    ["TYPE", "temperature"],
    ["ADDED", "humidity"],
    ["REMOVED", "windSpeed"],
  ]) {
    assert.ok(
      (
        await page
          .locator(".changes ." + kind)
          .locator("../..")
          .innerText()
      ).includes(key),
    );
  }
  await shot("comparison");
  await pause(2600);
  await define("정류소 인증 확인", "tago");
  const b = await execute(4);
  assert.deepEqual(
    [
      b.externalStatus,
      b.observation.format,
      b.observation.report.code,
      b.failure,
    ],
    [200, "XML", "30", "API_ERROR"],
  );
  await shot("authentication");
  await pause(3100);
  const id = await define("초단기실황 호출 예산", "kma");
  const c = await execute(5);
  assert.equal(c.observation.report.used, 2);
  assert.deepEqual(
    c.observation.report.attempts.map((a) => a.status),
    [503, 503],
  );
  await pause(1500);
  await click("link", "대시보드");
  await page.getByLabel("API 필터").selectOption(id);
  await page.getByText(/기관 전송 2회/).waitFor();
  assert.equal(
    await page.locator(".metrics strong").nth(1).innerText(),
    "1 건",
  );
  const dot = page.locator(".trend-plot circle").last();
  await dot.hover();
  await pause(1600);
  await dot.click();
  await page.locator(".attempts").waitFor();
  await shot("retry");
  await pause(2000);
  await click("link", "API 상세");
  const last = await execute(6);
  assert.equal(last.externalStatus, 429);
  assert.ok(last.observation.report.blockedUntil);
  await shot("cooldown");
  await pause(2400);
  await click("link", "API 상세");
  await click("link", "실행 준비");
  await click("button", "요청 전송");
  assert.match(await page.getByRole("alert").innerText(), /429.*KST/);
  await pause(2000);
  await click("link", "대시보드");
  await page.locator(".metrics").waitFor();
  await pause(1500);
  assert.equal((await stats()).calls, initial.calls + 5);
  assert.deepEqual(errors, []);
  console.log(
    "PASS A, B, C · 5 stored executions, local 429 did not add a row",
    browser.version(),
  );
} finally {
  await context.close();
  await page.video().saveAs(dir + "/MAPI.webm");
  await page.video().delete();
  await browser.close();
}
