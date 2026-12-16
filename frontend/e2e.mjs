import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base =
  "http://127.0.0.1:" + Number(process.env.MAPI_DEMO_PORT || 18083) + "/";
async function get(path) {
  const r = await fetch(base + "api/" + path);
  assert.equal(r.status, 200);
  return r.json();
}
assert.equal((await get("catalog")).demo, true);
const before = await get("dashboard");
const directory = process.env.SCREEN_DIR || "../build/browser";
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
  headless: true,
});
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    locale: "ko-KR",
  });
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.route("**/*", (route) =>
    route.request().url().startsWith(base) ? route.continue() : route.abort(),
  );
  const by = (role, name) => page.getByRole(role, { name, exact: true });
  const click = async (role, name) => by(role, name).click();
  const wait = async (text) =>
    page.getByText(text, { exact: true }).first().waitFor();
  async function shot(file) {
    await page.evaluate(() => document.fonts.ready);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      file + " overflow",
    );
    await page.screenshot({
      path: directory + "/" + file + ".png",
      fullPage: true,
    });
  }
  await page.goto(base + "#dashboard");
  await wait("최근 호출");
  assert.equal(
    await page.locator(".metrics strong").nth(1).innerText(),
    before.calls + " 건",
  );
  await shot("dashboard");
  await click("link", "API 라이브러리");
  await page.locator("table,.empty:not([role=status])").first().waitFor();
  await shot("library");
  await click("link", "API 등록");
  await page.getByLabel("서비스명").fill("기상 관측 실습");
  await page.getByLabel("엔드포인트").selectOption("stations");
  await page.getByLabel("pageNo").fill("1");
  await page.getByLabel("numOfRows").fill("10");
  await page.getByLabel("_type").selectOption("json");
  await shot("register");
  await click("button", "저장");
  await page.waitForURL(/#api\/\d+$/);
  await wait("요청 설정");
  const id = Number(page.url().split("/").at(-1));
  await click("link", "수정");
  await page.waitForURL(/#edit\/\d+$/);
  await page.getByLabel("설명").fill("페이지에 따른 필드와 타입 비교");
  await click("button", "저장");
  await page.waitForURL(/#api\/\d+$/);
  await wait("페이지에 따른 필드와 타입 비교");
  for (const number of [1, 2]) {
    await click("link", "실행 준비");
    await page.getByLabel("pageNo").fill(String(number));
    if (number === 2) await shot("execution");
    await click("button", "요청 전송");
    await wait("노드 상세");
    await page.getByText("temperature", { exact: true }).click();
    await wait('$["response"]["body"]["items"][0]["temperature"]');
    await wait(number === 1 ? "BigDecimal · 범위 확인" : "String");
    if (number === 2) {
      await shot("explorer");
      await click("button", "요청·응답 헤더");
      await wait("Content-Length");
      await shot("headers");
    }
    await click("link", "API 상세");
    await wait("요청 설정");
  }
  await page.getByRole("checkbox").nth(1).waitFor();
  await shot("detail");
  await click("link", "테스트 기록");
  const boxes = page.getByRole("checkbox");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await shot("history");
  await click("button", "응답 비교 (2/2)");
  await wait("타입 변경");
  await wait("미관찰");
  await wait("추가");
  await shot("comparison");
  await click("button", "최근 등록 API");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await wait("타입 변경");
  await shot("mobile-comparison");
  await page.goto(base + "#api/" + id);
  await click("link", "실행 준비");
  await click("button", "요청 전송");
  await wait("노드 상세");
  await page.getByText("temperature", { exact: true }).click();
  await shot("mobile-explorer");
  await click("link", "API 상세");
  await click("link", "수정");
  await page.waitForURL(/#edit\/\d+$/);
  await page.getByLabel("엔드포인트").selectOption("slow");
  await click("button", "저장");
  await page.waitForURL(/#api\/\d+$/);
  await click("link", "실행 준비");
  await click("button", "요청 전송");
  await wait("응답 대기 중…");
  assert.equal(await page.locator("form button").isDisabled(), true);
  await wait("TIMEOUT");
  await click("link", "API 상세");
  await click("link", "수정");
  await page.waitForURL(/#edit\/\d+$/);
  await page.getByLabel("엔드포인트").selectOption("quota");
  await click("button", "저장");
  await page.waitForURL(/#api\/\d+$/);
  await click("link", "실행 준비");
  await click("button", "요청 전송");
  await wait("HTTP_ERROR");
  await shot("mobile-error");
  await click("link", "API 상세");
  page.once("dialog", (d) => d.accept());
  await click("button", "삭제");
  await page.waitForURL("**/#library");
  const after = await get("dashboard");
  assert.equal(after.registered, before.registered);
  assert.equal(after.calls, before.calls + 5);
  assert.equal(after.succeeded, before.succeeded + 3);
  const archived = (await get("executions?size=1"))[0];
  assert.equal(archived.apiId, id);
  await page.goto(base + "#result/" + archived.id);
  await wait("삭제된 API");
  await click("link", "테스트 기록");
  await page.getByRole("checkbox").first().waitFor();
  await shot("mobile-history");
  await page.goto(base + "#dashboard");
  await wait("최근 호출");
  await shot("mobile-dashboard");
  assert.equal(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
    0,
  );
  assert.deepEqual(errors, []);
  console.log("PASS", browser.version(), { before, after, errors });
} catch (e) {
  console.log(errors);
  throw e;
} finally {
  await browser.close();
}
